using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Data.Audit;
using Axis.Processes.Work;
using Microsoft.Extensions.Logging;

namespace Axis.Processes.Instances;

/// <summary>
/// Runs a <c>process.timer</c> work item: it resumes an instance that waits on a <c>timer</c> step once
/// the item is due, or on a <c>waitEvent</c> step once its timeout is due. The item names the revision the
/// step left, and the instance goes on only while it still waits at that revision on such a step: to the
/// timer's <c>next</c>, or to the <c>waitEvent</c> step's <c>timeout.next</c>. An item that names a path resumes that path instead,
/// guarded by the path's revision, while the instance stays <c>waiting</c> on the block, see <c>docs/reference/process-execution.md#paths</c>. The resume writes the
/// step's history row with <c>{ "next" }</c>, or <c>{ "next", "timeout": true }</c> for a timeout, the <c>process.stepCompleted</c> audit record and the
/// instance's next <c>process.step</c> item in one transaction. An item whose instance moved on, was
/// cancelled or is gone is deleted with no other write. A handler that throws is rolled back, and the
/// failure callback then marks the waiting instance <c>failed</c> with a history error, so the deleted
/// item does not leave the instance waiting for ever. For a path it fails the path, and through it the block and the instance.
/// </summary>
internal sealed partial class ProcessTimerHandler(ReleaseModelCache models, ILogger<ProcessTimerHandler> logger) : IWorkItemHandler
{
    public string Kind => ProcessStarts.TimerWorkItemKind;

    public async Task HandleAsync(WorkItemContext context, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(context);
        if (context.Item.ProcessInstanceId is not { } instanceId || context.Item.Revision is not { } revision)
        {
            LogNoInstance(context.Item.Id);
            return;
        }

        var instance = await ProcessSteps.LoadAsync(context.Transaction, instanceId, cancellationToken);
        LoadedPath? path = null;
        if (context.Item.PathId is { } pathId)
        {
            // The root path waits on the block while a path of it waits, so the path moves only while the instance waits on that block.
            path = await ProcessPaths.LoadAsync(context.Transaction, pathId, cancellationToken);
            if (instance is not { State: ProcessStarts.Waiting }
                || path is not { State: ProcessStarts.Waiting, Step: not null }
                || path.InstanceId != instanceId
                || path.Revision != revision
                || !string.Equals(path.Block, instance.Step, StringComparison.OrdinalIgnoreCase))
            {
                LogStale(instanceId, revision, path?.State, path?.Revision);
                return;
            }
        }
        else if (instance is not { State: ProcessStarts.Waiting } || instance.Revision != revision)
        {
            LogStale(instanceId, revision, instance?.State, instance?.Revision);
            return;
        }

        var model = await models.GetAsync(context, instance.ReleaseId, cancellationToken);
        var process = model.Processes.Single(candidate => candidate.Id == instance.ProcessId);
        var stepName = path?.Step ?? instance.Step;
        if (!process.TryFindStep(stepName, out var step))
        {
            LogNotTimer(instanceId, stepName);
            return;
        }

        var (next, output) = step switch
        {
            TimerStepModel timer => (timer.Next, new JsonObject { ["next"] = timer.Next }),
            WaitEventStepModel { Timeout: { } timeout } => (timeout.Next, new JsonObject { ["next"] = timeout.Next, ["timeout"] = true }),
            _ => (null, null),
        };
        if (next is null || output is null)
        {
            LogNotTimer(instanceId, stepName);
            return;
        }

        // The path's revision guards the resume, so a timeout and an event that race on one path move it once.
        var resumed = path is null
            ? await ProcessSteps.TryResumeCallAsync(context.Transaction, instanceId, instance.Step, revision, next, cancellationToken)
            : await ProcessPaths.TryResumeAsync(context.Transaction, instanceId, path.Id, stepName, next, null, revision, cancellationToken) is not null;
        if (!resumed)
        {
            LogStale(instanceId, revision, instance.State, instance.Revision);
            return;
        }

        var input = new JsonObject { ["subjectId"] = instance.SubjectId, ["subjectVersion"] = null };
        await ProcessSteps.InsertHistoryAsync(
            context.Transaction,
            new StepOccurrence(instanceId, stepName, revision, input, output, null, null, instance.Now, PathId: path?.Id),
            cancellationToken);
        await AuditRecords.AppendAsync(
            context.Transaction,
            new AuditEntry(
                AuditActors.System,
                AuditActions.ProcessStepCompleted,
                instance.ApplicationId,
                instance.SubjectEntityId,
                instance.SubjectId,
                instanceId,
                new JsonObject { ["step"] = stepName, ["next"] = next }),
            cancellationToken);
        await WorkItemQueue.EnqueueAsync(
            context.Connection,
            context.Transaction,
            context.Item.TenantId,
            ProcessStarts.StepWorkItemKind,
            DateTimeOffset.UtcNow,
            cancellationToken,
            processInstanceId: instanceId,
            pathId: path?.Id);
    }

    public async Task OnFailedAsync(WorkItemContext context, Exception exception, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(exception);
        if (context.Item.PathId is not null)
        {
            await OnPathFailedAsync(context, exception, cancellationToken);
            return;
        }

        if (context.Item.ProcessInstanceId is not { } instanceId
            || context.Item.Revision is not { } revision
            || await ProcessSteps.LoadAsync(context.Transaction, instanceId, cancellationToken) is not { State: ProcessStarts.Waiting } instance
            || instance.Revision != revision)
        {
            return;
        }

        // The item is deleted, so an instance that stayed waiting would never be resumed.
        if (!await ProcessSteps.TryFailWaitingAsync(context.Transaction, instanceId, instance.Step, revision, cancellationToken))
        {
            return;
        }

        await InstanceMetrics.RecordEndedAsync(models, context, instance, ProcessStarts.Failed, cancellationToken);
        var error = exception.GetType().FullName ?? exception.GetType().Name;
        await ProcessSteps.InsertHistoryAsync(
            context.Transaction,
            new StepOccurrence(
                instanceId,
                instance.Step,
                revision,
                new JsonObject { ["subjectId"] = instance.SubjectId, ["subjectVersion"] = null },
                null,
                null,
                error,
                instance.Now),
            cancellationToken);

        // The same fixed text the history row stores. It holds names and the error kind, never a value.
        LogFailed(instanceId, instance.Step, error);
        await AuditRecords.AppendAsync(
            context.Transaction,
            new AuditEntry(
                AuditActors.System,
                AuditActions.ProcessFailed,
                instance.ApplicationId,
                instance.SubjectEntityId,
                instance.SubjectId,
                instanceId,
                new JsonObject { ["step"] = instance.Step }),
            cancellationToken);
    }

    /// <summary>
    /// Fails the path a timer item names when its resume threw, as a failed step of a path does, see
    /// <see cref="ProcessPathFailures.FailAsync"/>: the block's other live paths are cancelled and the instance fails. The item is
    /// deleted, so a path that stayed waiting would never be resumed.
    /// </summary>
    private async Task OnPathFailedAsync(WorkItemContext context, Exception exception, CancellationToken cancellationToken)
    {
        if (context.Item.ProcessInstanceId is not { } instanceId
            || context.Item.PathId is not { } pathId
            || context.Item.Revision is not { } revision
            || await ProcessPaths.LoadAsync(context.Transaction, pathId, cancellationToken) is not { State: ProcessStarts.Waiting, Step: { } step } path
            || path.InstanceId != instanceId
            || path.Revision != revision
            || await ProcessSteps.LoadAsync(context.Transaction, instanceId, cancellationToken) is not { } instance)
        {
            return;
        }

        var error = exception.GetType().FullName ?? exception.GetType().Name;
        var outcome = await ProcessPathFailures.FailAsync(
            models,
            context,
            instance,
            path,
            ProcessStarts.Waiting,
            revision,
            step,
            new JsonObject { ["subjectId"] = instance.SubjectId, ["subjectVersion"] = null },
            error,
            null,
            instance.Now,
            default,
            cancellationToken);
        if (outcome == PathFailureOutcome.Failed)
        {
            // The same fixed text the history row stores. It holds names and the error kind, never a value.
            LogFailed(instanceId, step, error);
        }
        else
        {
            LogStale(instanceId, revision, path.State, path.Revision);
        }
    }

    [LoggerMessage(LogLevel.Warning, "Timer work item {ItemId} names no process instance or no revision, so it was discarded.")]
    private partial void LogNoInstance(Guid itemId);

    [LoggerMessage(LogLevel.Information, "Timer of process instance {InstanceId} was set at revision {Revision}, but the instance is {State} at revision {CurrentRevision}, so the item was discarded.")]
    private partial void LogStale(Guid instanceId, long revision, string? state, long? currentRevision);

    [LoggerMessage(LogLevel.Warning, "Process instance {InstanceId} waits on step {Step}, which is not a timer step or a waitEvent step with a timeout, so its timer work item was discarded.")]
    private partial void LogNotTimer(Guid instanceId, string step);

    [LoggerMessage(LogLevel.Warning, "Timer step {Step} of process instance {InstanceId} failed: {Error}")]
    private partial void LogFailed(Guid instanceId, string step, string error);
}
