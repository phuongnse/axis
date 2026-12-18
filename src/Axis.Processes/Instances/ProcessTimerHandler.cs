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
/// guarded by the path's revision, while the instance stays <c>waiting</c> on the block, see <c>docs/reference/process-execution.md#paths</c>. An item that names no
/// path and whose instance waits on a <c>repeat</c> step with <c>waitBetween</c> starts the repeat's waiting pass with the lowest number and queues its
/// <c>process.step</c> item, with no history row and no audit record, because the started pass's own steps show in history. The resume writes the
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

        if (path is null && step is RepeatStepModel repeat)
        {
            await StartNextPassAsync(context, instanceId, repeat, revision, cancellationToken);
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

    /// <summary>
    /// Resumes an instance that waits between two passes of a <c>repeat</c> with <c>waitBetween</c>: it starts the waiting pass with the lowest
    /// number at the repeat's <c>start</c> step and queues that pass's <c>process.step</c> item. It writes no history row and no audit record. An item
    /// whose instance no longer waits on the repeat at <paramref name="revision"/>, or that finds no pass waiting for its turn, is discarded with no
    /// other write. See <c>docs/reference/process-execution.md#paths</c>.
    /// </summary>
    private async Task StartNextPassAsync(WorkItemContext context, Guid instanceId, RepeatStepModel repeat, long revision, CancellationToken cancellationToken)
    {
        var root = await ProcessPaths.LockInstanceAsync(context.Transaction, instanceId, cancellationToken);
        if (root is not { State: ProcessStarts.Waiting } locked
            || locked.Revision != revision
            || !string.Equals(locked.Step, repeat.Name, StringComparison.OrdinalIgnoreCase))
        {
            LogStale(instanceId, revision, root?.State, root?.Revision);
            return;
        }

        await ProcessPaths.LockBlockAsync(context.Transaction, instanceId, null, repeat.Name, cancellationToken);
        if (await ProcessPaths.TryStartNextPassAsync(context.Transaction, instanceId, null, repeat.Name, repeat.Start, cancellationToken) is not { } started)
        {
            LogNoPassWaiting(instanceId, repeat.Name);
            return;
        }

        await WorkItemQueue.EnqueueAsync(
            context.Connection,
            context.Transaction,
            context.Item.TenantId,
            ProcessStarts.StepWorkItemKind,
            DateTimeOffset.UtcNow,
            cancellationToken,
            processInstanceId: instanceId,
            pathId: started);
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

        // A repeat that waits between two passes: the due pass starts at its start step, so a retry runs it again, and the live passes are cancelled.
        // When the release cannot be read, which may be why the resume threw, the instance fails with no passes to cancel.
        RepeatStepModel? repeat = null;
        try
        {
            var model = await models.GetAsync(context, instance.ReleaseId, cancellationToken);
            var process = model.Processes.Single(candidate => candidate.Id == instance.ProcessId);
            repeat = process.TryFindStep(instance.Step, out var failing) ? failing as RepeatStepModel : null;
        }
        catch (InvalidOperationException)
        {
            // The release is gone or does not compile, so no repeat is known and the instance fails below.
        }

        if (repeat is not null)
        {
            var input = new JsonObject { ["subjectId"] = instance.SubjectId, ["subjectVersion"] = null };
            if (!await CancelRepeatPassesAsync(context, instanceId, repeat, revision, input, instance.Now, cancellationToken))
            {
                return;
            }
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
    /// Cancels the live passes of a <c>repeat</c> whose timer resume threw, in the lock order of <see cref="ProcessPaths"/>: the open tasks, the instance, then
    /// the block's paths. The pass that was due first starts at the repeat's <c>start</c> step, so it is cancelled there, and an operator's retry reopens it as
    /// <c>running</c>. Returns <see langword="false"/> when the instance no longer waits on the repeat at <paramref name="revision"/>. See
    /// <c>docs/reference/process-execution.md#paths</c>.
    /// </summary>
    private static async Task<bool> CancelRepeatPassesAsync(
        WorkItemContext context,
        Guid instanceId,
        RepeatStepModel repeat,
        long revision,
        JsonObject input,
        DateTimeOffset startedAt,
        CancellationToken cancellationToken)
    {
        await ProcessTasks.LockOpenAsync(context.Transaction, instanceId, cancellationToken);
        if (await ProcessPaths.LockInstanceAsync(context.Transaction, instanceId, cancellationToken) is not { State: ProcessStarts.Waiting } root
            || root.Revision != revision
            || !string.Equals(root.Step, repeat.Name, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        await ProcessPaths.LockBlockAsync(context.Transaction, instanceId, null, repeat.Name, cancellationToken);
        await ProcessPaths.TryStartNextPassAsync(context.Transaction, instanceId, null, repeat.Name, repeat.Start, cancellationToken);
        var siblings = await ProcessPaths.LockBlockAsync(context.Transaction, instanceId, null, repeat.Name, cancellationToken);
        var live = siblings.Where(sibling => sibling.State is ProcessStarts.Running or ProcessStarts.Waiting).Select(sibling => sibling.Id).ToList();
        await ProcessPaths.CancelAsync(context.Transaction, instanceId, live, ProcessTasks.Closed, input, startedAt, cancellationToken);
        return true;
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

    [LoggerMessage(LogLevel.Information, "Timer of process instance {InstanceId} found no pass of the repeat {Step} waiting for its turn, so the item was discarded.")]
    private partial void LogNoPassWaiting(Guid instanceId, string step);

    [LoggerMessage(LogLevel.Warning, "Process instance {InstanceId} waits on step {Step}, which is not a timer step or a waitEvent step with a timeout, so its timer work item was discarded.")]
    private partial void LogNotTimer(Guid instanceId, string step);

    [LoggerMessage(LogLevel.Warning, "Timer step {Step} of process instance {InstanceId} failed: {Error}")]
    private partial void LogFailed(Guid instanceId, string step, string error);
}
