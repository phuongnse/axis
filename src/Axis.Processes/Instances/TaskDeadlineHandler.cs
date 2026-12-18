using System.Text.Json.Nodes;
using Axis.Configuration.Releases;
using Axis.Data.Audit;
using Axis.Data.Records;
using Axis.Processes.Work;
using Microsoft.Extensions.Logging;

namespace Axis.Processes.Instances;

/// <summary>
/// Expires the open tasks a <c>task.deadline</c> work item reaches, see
/// <c>docs/reference/task-deadlines.md#escalations-and-deadline</c>. The handler locks the task and
/// the rest of its group first, as a completion does, so a task that ends one way cannot also end the
/// other. Every task of the group that is still <c>open</c> becomes <c>expired</c>, even when the task
/// the item names was answered, and a task for one person is a group of one. The instance resumes once
/// on the <c>next</c> step of the deadline in the tasks' pinned release. For tasks on a path, that path resumes instead and the instance keeps waiting on the block, see <see cref="ProcessTasks.TryResumeTaskAsync"/>. The step gets one history row
/// whose decision is <c>deadline</c>, the audit record <c>task.expired</c> is appended as
/// <c>system</c> for each expired task, and the work item of the next step is queued. A group with no
/// open task left, or no task, is left alone and the item is deleted. A failure is logged and the
/// instance is not failed, since the handler can fail only when the stored data is inconsistent.
/// </summary>
internal sealed partial class TaskDeadlineHandler(ReleaseModelCache models, ILogger<TaskDeadlineHandler> logger) : IWorkItemHandler
{
    /// <summary>The decision recorded in the history of the task step when the deadline expired the task.</summary>
    internal const string Decision = "deadline";

    public string Kind => ProcessStarts.TaskDeadlineWorkItemKind;

    public async Task HandleAsync(WorkItemContext context, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(context);
        if (context.Item.TaskId is not { } taskId)
        {
            LogNoTask(context.Item.Id);
            return;
        }

        // The lock comes first. A completion that holds it commits before this reads the group.
        var rows = await TaskQueries.LockWithGroupAsync(context.Transaction, taskId, cancellationToken);
        var task = rows.FirstOrDefault(row => row.Id == taskId);
        if (task is null)
        {
            LogNotOpen(taskId, null);
            return;
        }

        var open = rows.Where(row => row.State == ProcessTasks.Open).ToList();
        if (open.Count == 0)
        {
            LogNotOpen(taskId, task.State);
            return;
        }

        // Every task of a group shares its release and step.
        var release = await models.GetAsync(context, task.ReleaseId, cancellationToken);
        var (_, step) = TaskCompletionCommand.StepOf(release, task);
        if (step.Deadline is not { } deadline)
        {
            LogNoDeadline(taskId, task.Step);
            return;
        }

        foreach (var row in open)
        {
            if (!await ProcessTasks.TryExpireAsync(context.Transaction, row.Id, cancellationToken))
            {
                throw new InvalidOperationException($"The locked task '{row.Id}' is not open.");
            }
        }

        // The escalations that have not run are moot. This item stays: the worker deletes it last.
        foreach (var row in rows)
        {
            await ProcessTasks.DeletePendingEscalationsAsync(context.Transaction, row.Id, cancellationToken);
        }

        var revision = await ProcessTasks.TryResumeTaskAsync(context.Transaction, task, deadline.Next, null, cancellationToken)
            ?? throw new InvalidOperationException($"The instance of task '{taskId}' is not waiting on the task's step.");
        var output = task.GroupId is { } groupId
            ? new JsonObject
            {
                ["groupId"] = groupId,
                ["taskIds"] = new JsonArray(open.Select(row => (JsonNode?)JsonValue.Create(row.Id)).ToArray()),
                ["next"] = deadline.Next,
            }
            : new JsonObject { ["taskId"] = task.Id, ["next"] = deadline.Next };
        await ProcessSteps.InsertHistoryAsync(
            context.Transaction,
            new StepOccurrence(
                task.ProcessInstanceId,
                task.Step,
                revision,
                new JsonObject { ["subjectId"] = task.SubjectId, ["subjectVersion"] = null },
                output,
                Decision,
                null,
                await RecordQueries.TransactionTimeAsync(context.Connection, cancellationToken),
                PathId: task.PathId),
            cancellationToken);
        foreach (var row in open)
        {
            await AuditRecords.AppendAsync(
                context.Transaction,
                new AuditEntry(
                    AuditActors.System,
                    AuditActions.TaskExpired,
                    row.ApplicationId,
                    row.SubjectEntityId,
                    row.SubjectId,
                    row.ProcessInstanceId,
                    new JsonObject { ["taskId"] = row.Id, ["step"] = row.Step, ["next"] = deadline.Next }),
                cancellationToken);
        }

        await WorkItemQueue.EnqueueAsync(
            context.Connection,
            context.Transaction,
            context.Item.TenantId,
            ProcessStarts.StepWorkItemKind,
            DateTimeOffset.UtcNow,
            cancellationToken,
            processInstanceId: task.ProcessInstanceId,
            pathId: task.PathId);
    }

    public Task OnFailedAsync(WorkItemContext context, Exception exception, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(exception);

        // The exception type only: its message can quote stored values.
        LogFailed(context.Item.Id, context.Item.TaskId, exception.GetType().Name);
        return Task.CompletedTask;
    }

    [LoggerMessage(LogLevel.Warning, "Deadline work item {ItemId} names no task, so it was discarded.")]
    private partial void LogNoTask(Guid itemId);

    [LoggerMessage(LogLevel.Debug, "Task {TaskId} has no open task left (state {State}), so its deadline item was discarded.")]
    private partial void LogNotOpen(Guid taskId, string? state);

    [LoggerMessage(LogLevel.Warning, "The step {Step} of task {TaskId} has no deadline in its release, so its deadline item was discarded.")]
    private partial void LogNoDeadline(Guid taskId, string step);

    [LoggerMessage(LogLevel.Error, "Deadline work item {ItemId} of task {TaskId} failed with {ErrorType}, so the task stays open.")]
    private partial void LogFailed(Guid itemId, Guid? taskId, string errorType);
}
