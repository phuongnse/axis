using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Data.Audit;
using Axis.Data.Records;
using Axis.Policy;
using Axis.Processes.Records;
using Axis.Processes.Storage;
using Axis.Processes.Work;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace Axis.Processes.Instances;

/// <summary>How the cancel of one task ended.</summary>
public enum TaskCancelOutcome
{
    /// <summary>The task is cancelled, and the instance moved on when the cancel decided the group. The caller commits.</summary>
    Cancelled,

    /// <summary>
    /// The instance does not exist for the process, or its subject record is not readable by the user. An instance without a
    /// subject has no record to read.
    /// </summary>
    NotFound,

    /// <summary>The task does not exist, or belongs to another instance.</summary>
    TaskNotFound,

    /// <summary>
    /// A <c>read</c> filter of the user reads a computed field that is being recomputed, so no instance can be checked
    /// against it. Nothing was written.
    /// </summary>
    PendingFilter,

    /// <summary>The task is not <c>open</c>.</summary>
    NotOpen,

    /// <summary>The task has no group.</summary>
    NoGroup,

    /// <summary>No other task of the group is <c>open</c> or <c>completed</c>.</summary>
    LastTask,
}

/// <summary>
/// The result of the cancel of one task. <see cref="ReleaseId"/>, <see cref="SubjectId"/> and <see cref="State"/>, the
/// instance's state after the cancel, are set for <see cref="TaskCancelOutcome.Cancelled"/>.
/// </summary>
public sealed record TaskCancelResult(
    TaskCancelOutcome Outcome,
    Guid? ReleaseId = null,
    Guid? SubjectId = null,
    string? State = null);

/// <summary>
/// Cancels one <c>open</c> task of a task for several people in the caller's transaction, see
/// <c>docs/reference/process-operator-commands.md#cancel-one-path-or-one-task</c>. The user's <c>cancel</c> grant is the
/// caller's check, and the instance's subject record must be readable by the user, or the instance does not exist for them.
/// The statements run in one order. The cancel is refused first when a <c>read</c> filter of the user reads a computed field
/// that is being recomputed. Then it locks every task of the group in id order, then the instance, as
/// <c>docs/reference/task-api.md#a-task-for-several-people</c> says. It answers <see cref="TaskCancelOutcome.TaskNotFound"/>
/// for a task that is not of the instance, <see cref="TaskCancelOutcome.NotOpen"/> for a task that is not open,
/// <see cref="TaskCancelOutcome.NoGroup"/> for a task of one person and <see cref="TaskCancelOutcome.LastTask"/> when no other
/// task of the group is open or completed. Then it sets the task <c>cancelled</c>, deletes its pending escalation items and
/// counts only the group's tasks that are not cancelled for the rule of completion. When no answer still to come can change the
/// outcome, the cancel decides the task: the instance resumes on the decided outcome's next step, the group's pending items
/// are deleted and its other open tasks are <c>closed</c> with the audit record <c>task.closed</c>. The deciding task and the
/// accountable user become the group's latest completed task and its person, and stay as they were when no task of the group is
/// completed, see <c>docs/reference/module-contracts.md#the-deciding-task</c>. Either way one history row and the audit record
/// <c>task.cancelled</c> are written. The command never commits or rolls back. A result other than
/// <see cref="TaskCancelOutcome.Cancelled"/> may have locked rows, so the caller rolls back.
/// </summary>
public static class TaskCancelCommand
{
    /// <param name="active">The active release's model, which the user's read filters are evaluated in.</param>
    /// <param name="process">The process of the route. The instance must belong to it.</param>
    /// <param name="entity">The subject entity of <paramref name="process"/> in <paramref name="active"/>, or null for a process without a subject.</param>
    /// <param name="read">The user's <c>read</c> access to <paramref name="entity"/>, or null for a process without a subject.</param>
    /// <param name="releaseOf">Gives the model of the release a task is pinned to.</param>
    public static async Task<TaskCancelResult> CancelAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        string tenantId,
        ApplicationModel active,
        ProcessModel process,
        EntityModel? entity,
        Guid instanceId,
        Guid taskId,
        RecordAccess? read,
        string userId,
        string reason,
        Func<Guid, CancellationToken, Task<ApplicationModel>> releaseOf,
        RecordCipher? cipher,
        ILoggerFactory loggerFactory,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(connection);
        ArgumentNullException.ThrowIfNull(transaction);
        ArgumentNullException.ThrowIfNull(tenantId);
        ArgumentNullException.ThrowIfNull(active);
        ArgumentNullException.ThrowIfNull(process);
        ArgumentNullException.ThrowIfNull(userId);
        ArgumentNullException.ThrowIfNull(reason);
        ArgumentNullException.ThrowIfNull(releaseOf);
        ArgumentNullException.ThrowIfNull(loggerFactory);

        // A read filter on a field that is being recomputed decides nothing. It is checked before any row is locked.
        if (await ProcessCancelCommand.ReadsPendingAsync(connection, transaction, active, entity, read, loggerFactory, cancellationToken))
        {
            return new TaskCancelResult(TaskCancelOutcome.PendingFilter);
        }

        // The group comes first, because a task completion locks its group and then the instance.
        var locked = await TaskQueries.LockWithGroupAsync(transaction, taskId, cancellationToken);
        var instance = await ProcessCancelCommand.LockInstanceAsync(transaction, instanceId, cancellationToken);
        if (instance is null
            || instance.ApplicationId != active.Manifest.Id
            || instance.ProcessId != process.Id
            || !await ProcessCancelCommand.ReadsSubjectAsync(connection, transaction, active, entity, read, instance, userId, cipher, loggerFactory, cancellationToken))
        {
            return new TaskCancelResult(TaskCancelOutcome.NotFound);
        }

        var task = locked.FirstOrDefault(member => member.Id == taskId);
        if (task is null || task.ProcessInstanceId != instanceId)
        {
            return new TaskCancelResult(TaskCancelOutcome.TaskNotFound);
        }

        if (task.State != ProcessTasks.Open)
        {
            return new TaskCancelResult(TaskCancelOutcome.NotOpen);
        }

        if (task.GroupId is not { } groupId)
        {
            return new TaskCancelResult(TaskCancelOutcome.NoGroup);
        }

        if (!locked.Any(member => member.Id != taskId && member.State is ProcessTasks.Open or ProcessTasks.Completed))
        {
            return new TaskCancelResult(TaskCancelOutcome.LastTask);
        }

        if (!await ProcessTasks.TryCancelAsync(transaction, taskId, cancellationToken))
        {
            throw new InvalidOperationException($"The locked task '{taskId}' could not be cancelled.");
        }

        // Only the task's own escalations go. The group's single deadline item may hang on this task, and the others still need it.
        await ProcessTasks.DeletePendingEscalationsAsync(transaction, taskId, cancellationToken);

        var release = await releaseOf(task.ReleaseId, cancellationToken);
        var step = TaskCompletionCommand.StepOf(release, task).Step;
        var rule = step.Completion
            ?? throw new InvalidOperationException($"The task step of task '{taskId}' is for several people and has no completion.");

        // The group is locked, so this is every answer so far. A cancelled task counts for neither side.
        var group = await TaskQueries.ListGroupAsync(transaction, groupId, cancellationToken);
        var answers = group
            .Where(member => member.State == ProcessTasks.Completed)
            .Select(member => member.Outcome!)
            .ToList();
        var open = group.Count(member => member.State == ProcessTasks.Open);

        var details = new JsonObject { ["taskId"] = taskId, ["step"] = task.Step, ["reason"] = reason };
        var startedAt = await RecordQueries.TransactionTimeAsync(connection, cancellationToken);
        var input = new JsonObject { ["subjectId"] = task.SubjectId, ["subjectVersion"] = null };
        string state;
        if (TaskGroupRule.Decide(rule, answers, open) is not { } decided)
        {
            var waiting = await ProcessPaths.LockInstanceAsync(transaction, instanceId, cancellationToken);
            if (waiting is not { State: ProcessStarts.Waiting } current || current.Step != task.Step)
            {
                throw new InvalidOperationException($"The instance of task '{taskId}' is not waiting on the task's step.");
            }

            await ProcessSteps.InsertHistoryAsync(
                transaction,
                new StepOccurrence(
                    instanceId,
                    task.Step,
                    current.Revision,
                    input,
                    new JsonObject { ["command"] = "cancel", ["taskId"] = taskId },
                    Decision: null,
                    Error: null,
                    startedAt),
                cancellationToken);
            state = ProcessStarts.Waiting;
        }
        else
        {
            var next = step.Outcomes.FirstOrDefault(candidate => string.Equals(candidate.Name, decided, StringComparison.Ordinal))?.Next
                ?? throw new InvalidOperationException($"The outcome '{decided}' of task '{taskId}' is not in its step.");
            await ProcessTasks.DeleteGroupPendingItemsAsync(transaction, groupId, cancellationToken);

            // The latest completed task is the deciding task, and none of them leaves both as they were.
            // See docs/reference/module-contracts.md#the-deciding-task.
            var latest = group.LastOrDefault(member => member.State == ProcessTasks.Completed);
            var revision = await ProcessSteps.TryResumeAsync(
                transaction,
                instanceId,
                task.Step,
                next,
                latest is null ? null : (latest.CompletedBy!, latest.Id),
                cancellationToken)
                ?? throw new InvalidOperationException($"The instance of task '{taskId}' is not waiting on the task's step.");
            await ProcessSteps.InsertHistoryAsync(
                transaction,
                new StepOccurrence(
                    instanceId,
                    task.Step,
                    revision,
                    input,
                    new JsonObject { ["command"] = "cancel", ["taskId"] = taskId, ["decided"] = true, ["next"] = next },
                    decided,
                    Error: null,
                    startedAt),
                cancellationToken);
            foreach (var closedId in await ProcessTasks.CloseOpenAsync(transaction, groupId, cancellationToken))
            {
                await AuditRecords.AppendAsync(
                    transaction,
                    new AuditEntry(
                        AuditActors.System,
                        AuditActions.TaskClosed,
                        task.ApplicationId,
                        task.SubjectEntityId,
                        task.SubjectId,
                        instanceId,
                        new JsonObject { ["taskId"] = closedId, ["decidingTaskId"] = taskId }),
                    cancellationToken);
            }

            await WorkItemQueue.EnqueueAsync(
                connection,
                transaction,
                tenantId,
                ProcessStarts.StepWorkItemKind,
                DateTimeOffset.UtcNow,
                cancellationToken,
                processInstanceId: instanceId);
            state = ProcessStarts.Running;
        }

        await AuditRecords.AppendAsync(
            transaction,
            new AuditEntry(userId, AuditActions.TaskCancelled, task.ApplicationId, task.SubjectEntityId, task.SubjectId, instanceId, details),
            cancellationToken);
        return new TaskCancelResult(TaskCancelOutcome.Cancelled, instance.ReleaseId, instance.SubjectId, state);
    }
}
