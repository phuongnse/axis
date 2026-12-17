using System.Text.Json.Nodes;
using Axis.Data.Audit;
using Axis.Processes.Records;
using Axis.Processes.Storage;
using Npgsql;

namespace Axis.Processes.Instances;

/// <summary>How adding a person to a task for several people ended.</summary>
public enum TaskAddPersonOutcome
{
    /// <summary>The person's task is inserted and the audit record is appended. The caller commits.</summary>
    Done,

    /// <summary>A task of the group is already assigned to the person.</summary>
    AlreadyHasTask,
}

/// <summary>The outcome of adding a person, and the id of the person's new task when it is <see cref="TaskAddPersonOutcome.Done"/>.</summary>
public sealed record TaskAddPersonResult(TaskAddPersonOutcome Outcome, Guid? AddedTaskId);

/// <summary>
/// Adds a person to the open task group of a locked task in the caller's transaction, see
/// <c>docs/reference/task-deadlines.md#add-a-person</c>. It refuses a person to whom a task of the group is
/// assigned, in any state, so one person never answers twice. Otherwise it locks the instance after the group,
/// as a completion does, inserts an <c>open</c> task for the person that copies the group's step, form, path,
/// pass and <c>due_at</c>, and appends the audit record <c>task.personAdded</c> with <c>{ "taskId", "addedTaskId",
/// "user", "reason" }</c>. The added task gets no escalation items, because the group's deadline item covers it.
/// The caller has already checked that the actor holds <c>reassign</c> on the task's process, that the task
/// is open and in a group, and that the user has a profile. Adding never decides the task.
/// The command never commits or rolls back. A result other than <see cref="TaskAddPersonOutcome.Done"/> writes nothing.
/// </summary>
public static class TaskAddPersonCommand
{
    /// <param name="transaction">The transaction that holds the group's lock.</param>
    /// <param name="task">A task of the group, as <see cref="TaskQueries.LockAsync"/> returned it.</param>
    /// <param name="userId">The person to add.</param>
    /// <param name="reason">Why the person is added.</param>
    /// <param name="actor">The user who adds the person.</param>
    public static async Task<TaskAddPersonResult> AddLockedAsync(
        NpgsqlTransaction transaction,
        ProcessTaskRow task,
        string userId,
        string reason,
        RecordActor actor,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(transaction);
        ArgumentNullException.ThrowIfNull(task);
        ArgumentNullException.ThrowIfNull(userId);
        ArgumentNullException.ThrowIfNull(reason);
        ArgumentNullException.ThrowIfNull(actor);

        var groupId = task.GroupId ?? throw new ArgumentException("The task is not in a group.", nameof(task));
        var group = await TaskQueries.ListGroupAsync(transaction, groupId, cancellationToken);
        if (group.Any(member => member.AssigneeKind == ProcessTasks.UserAssignee && string.Equals(member.Assignee, userId, StringComparison.Ordinal)))
        {
            return new TaskAddPersonResult(TaskAddPersonOutcome.AlreadyHasTask, null);
        }

        // The group is locked, so the instance comes next, as in a completion.
        await ProcessPaths.LockInstanceAsync(transaction, task.ProcessInstanceId, cancellationToken);

        var addedId = Guid.CreateVersion7();
        await ProcessTasks.InsertAddedAsync(transaction, task.Id, addedId, userId, cancellationToken);
        await AuditRecords.AppendAsync(
            transaction,
            new AuditEntry(
                actor.Id,
                AuditActions.TaskPersonAdded,
                task.ApplicationId,
                task.SubjectEntityId,
                task.SubjectId,
                task.ProcessInstanceId,
                new JsonObject
                {
                    ["taskId"] = task.Id,
                    ["addedTaskId"] = addedId,
                    ["user"] = userId,
                    ["reason"] = reason,
                }),
            cancellationToken);
        return new TaskAddPersonResult(TaskAddPersonOutcome.Done, addedId);
    }
}
