using System.Text.Json.Nodes;
using Axis.Data.Audit;
using Axis.Data.Records;
using Axis.Processes.Storage;
using Axis.Processes.Work;
using Npgsql;
using NpgsqlTypes;

namespace Axis.Processes.Instances;

/// <summary>
/// Writes the human tasks of process instances over a connection to a tenant database, and names
/// their states and assignee kinds. A completion closes the task, deletes its escalation and deadline items and
/// resumes its instance in the caller's transaction.
/// </summary>
public static class ProcessTasks
{
    /// <summary>The state of a task that waits for a decision.</summary>
    public const string Open = "open";

    /// <summary>The state of a task whose decision is recorded.</summary>
    public const string Completed = "completed";

    /// <summary>The state of a task that an operator's cancel of its instance closed. It has no outcome.</summary>
    public const string Cancelled = "cancelled";

    /// <summary>The state of a task whose deadline passed while it was open. It has no outcome.</summary>
    public const string Expired = "expired";

    /// <summary>
    /// The state of a task that its group decided without, or whose block cancelled its path. It has no outcome, see
    /// <c>docs/reference/process-states.md#task-states</c>.
    /// </summary>
    public const string Closed = "closed";

    /// <summary>The assignee kind of a task assigned to one user id.</summary>
    public const string UserAssignee = "user";

    /// <summary>The assignee kind of a task assigned to a role name.</summary>
    public const string RoleAssignee = "role";

    /// <summary>Inserts <paramref name="task"/> as <c>open</c>. It is created at the transaction's time.</summary>
    internal static async Task InsertAsync(NpgsqlTransaction transaction, NewTask task, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            $"""
            INSERT INTO axis.process_tasks
                (id, process_instance_id, process_id, release_id, application_id, step, subject_entity_id, subject_id,
                 assignee_kind, assignee, form_id, due_at, state, group_id, path_id, pass, created_at)
            VALUES (@id, @instance, @process, @release, @application, @step, @entity, @subject,
                    @assigneeKind, @assignee, @form, @due, @state, @group, @path, {ProcessPaths.PassOfPathSql}, now())
            """,
            transaction.Connection ?? throw new ArgumentException("The transaction is completed.", nameof(transaction)),
            transaction);
        command.Parameters.AddWithValue("id", task.Id);
        command.Parameters.AddWithValue("instance", task.ProcessInstanceId);
        command.Parameters.AddWithValue("process", task.ProcessId);
        command.Parameters.AddWithValue("release", task.ReleaseId);
        command.Parameters.AddWithValue("application", task.ApplicationId);
        command.Parameters.AddWithValue("step", task.Step);
        command.Parameters.AddWithValue("entity", task.SubjectEntityId);
        command.Parameters.AddWithValue("subject", task.SubjectId);
        command.Parameters.AddWithValue("assigneeKind", task.AssigneeKind);
        command.Parameters.AddWithValue("assignee", task.Assignee);
        command.Parameters.AddWithValue("form", task.FormId);
        command.Parameters.Add(new NpgsqlParameter("due", NpgsqlDbType.TimestampTz) { Value = (object?)task.DueAt?.ToUniversalTime() ?? DBNull.Value });
        command.Parameters.AddWithValue("state", Open);
        command.Parameters.Add(new NpgsqlParameter("group", NpgsqlDbType.Uuid) { Value = (object?)task.GroupId ?? DBNull.Value });
        command.Parameters.Add(new NpgsqlParameter("path", NpgsqlDbType.Uuid) { Value = (object?)task.PathId ?? DBNull.Value });
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    /// <summary>
    /// Locks the <c>open</c> tasks of an instance in id order. A task completion locks its task and then the instance, so a
    /// transaction that locks the instance first, such as an operator's cancel or the end of a path, takes this lock before it,
    /// see <c>docs/reference/process-execution.md#paths</c>.
    /// </summary>
    internal static async Task LockOpenAsync(NpgsqlTransaction transaction, Guid instanceId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(transaction);

        await using var command = new NpgsqlCommand(
            "SELECT id FROM axis.process_tasks WHERE process_instance_id = @instance AND state = @open ORDER BY id FOR UPDATE",
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("instance", instanceId);
        command.Parameters.AddWithValue("open", Open);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
        }
    }

    /// <summary>
    /// Moves what waits on the task step of <paramref name="task"/> on to <paramref name="next"/> and returns the revision it waited
    /// at, or <see langword="null"/> when it no longer waits there. A task on a path resumes that path, see
    /// <see cref="ProcessPaths.TryResumeAsync"/>, and any other task resumes its instance, see <see cref="ProcessSteps.TryResumeAsync"/>.
    /// </summary>
    internal static Task<long?> TryResumeTaskAsync(
        NpgsqlTransaction transaction,
        ProcessTaskRow task,
        string next,
        (string UserId, Guid TaskId)? decided,
        CancellationToken cancellationToken) =>
        task.PathId is { } pathId
            ? ProcessPaths.TryResumeAsync(transaction, task.ProcessInstanceId, pathId, task.Step, next, decided, null, cancellationToken)
            : ProcessSteps.TryResumeAsync(transaction, task.ProcessInstanceId, task.Step, next, decided, cancellationToken);

    /// <summary>
    /// Inserts an <c>open</c> task for the user <paramref name="userId"/> that copies the group task <paramref name="sourceTaskId"/>:
    /// its instance, release, subject, step, path, pass, form, due date and <c>group_id</c>, so they are the group's exactly.
    /// See <c>docs/reference/task-deadlines.md#add-a-person</c>. Lock the group first with <see cref="TaskQueries.LockAsync"/>.
    /// </summary>
    /// <exception cref="InvalidOperationException">The source task does not exist.</exception>
    internal static async Task InsertAddedAsync(
        NpgsqlTransaction transaction,
        Guid sourceTaskId,
        Guid newId,
        string userId,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(transaction);
        ArgumentNullException.ThrowIfNull(userId);

        await using var command = new NpgsqlCommand(
            """
            INSERT INTO axis.process_tasks
                (id, process_instance_id, process_id, release_id, application_id, step, path_id, pass, subject_entity_id, subject_id,
                 assignee_kind, assignee, form_id, due_at, state, group_id, created_at)
            SELECT @new, process_instance_id, process_id, release_id, application_id, step, path_id, pass, subject_entity_id, subject_id,
                   @kind, @user, form_id, due_at, @open, group_id, now()
            FROM axis.process_tasks
            WHERE id = @source
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("new", newId);
        command.Parameters.AddWithValue("source", sourceTaskId);
        command.Parameters.AddWithValue("kind", UserAssignee);
        command.Parameters.AddWithValue("user", userId);
        command.Parameters.AddWithValue("open", Open);
        if (await command.ExecuteNonQueryAsync(cancellationToken) != 1)
        {
            throw new InvalidOperationException($"The task '{sourceTaskId}' to copy does not exist.");
        }
    }

    /// <summary>
    /// Sets <paramref name="userId"/> as the claimer of the <c>open</c> task <paramref name="id"/>
    /// at the transaction's time. Returns <see langword="false"/> when the task is missing, no
    /// longer open or already claimed. Lock the task first with <see cref="TaskQueries.LockAsync"/>.
    /// </summary>
    public static async Task<bool> TryClaimAsync(
        NpgsqlTransaction transaction,
        Guid id,
        string userId,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(transaction);
        ArgumentNullException.ThrowIfNull(userId);

        await using var command = new NpgsqlCommand(
            """
            UPDATE axis.process_tasks
            SET claimed_by = @user, claimed_at = now()
            WHERE id = @id AND state = @open AND claimed_by IS NULL
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("user", userId);
        command.Parameters.AddWithValue("open", Open);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    /// <summary>
    /// Clears the claim of the <c>open</c> task <paramref name="id"/>. Returns <see langword="false"/>
    /// when the task is missing, no longer open or not claimed. Lock the task first with
    /// <see cref="TaskQueries.LockAsync"/>.
    /// </summary>
    public static async Task<bool> TryReleaseAsync(
        NpgsqlTransaction transaction,
        Guid id,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(transaction);

        await using var command = new NpgsqlCommand(
            """
            UPDATE axis.process_tasks
            SET claimed_by = NULL, claimed_at = NULL
            WHERE id = @id AND state = @open AND claimed_by IS NOT NULL
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("open", Open);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    /// <summary>
    /// Hands the <c>open</c> task <paramref name="id"/> to <paramref name="assignee"/>, a user id or a role name
    /// as <paramref name="assigneeKind"/> says, and clears its claim. Returns <see langword="false"/> when the task is
    /// missing or no longer open. Lock the task first with <see cref="TaskQueries.LockAsync"/>.
    /// </summary>
    public static async Task<bool> TryReassignAsync(
        NpgsqlTransaction transaction,
        Guid id,
        string assigneeKind,
        string assignee,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(transaction);
        ArgumentNullException.ThrowIfNull(assigneeKind);
        ArgumentNullException.ThrowIfNull(assignee);

        await using var command = new NpgsqlCommand(
            """
            UPDATE axis.process_tasks
            SET assignee_kind = @kind, assignee = @assignee, claimed_by = NULL, claimed_at = NULL
            WHERE id = @id AND state = @open
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("kind", assigneeKind);
        command.Parameters.AddWithValue("assignee", assignee);
        command.Parameters.AddWithValue("open", Open);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    /// <summary>
    /// Sets the <c>open</c> task <paramref name="id"/> <c>completed</c> with <paramref name="outcome"/>,
    /// by <paramref name="userId"/>, at the transaction's time. Returns <see langword="false"/> when
    /// the task is missing or no longer open. Lock the task first with <see cref="TaskQueries.LockAsync"/>,
    /// so this only backs that check up.
    /// </summary>
    public static async Task<bool> TryCompleteAsync(
        NpgsqlTransaction transaction,
        Guid id,
        string outcome,
        string userId,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(transaction);
        ArgumentNullException.ThrowIfNull(outcome);
        ArgumentNullException.ThrowIfNull(userId);

        await using var command = new NpgsqlCommand(
            """
            UPDATE axis.process_tasks
            SET state = @completed, outcome = @outcome, completed_by = @user, completed_at = now()
            WHERE id = @id AND state = @open
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("outcome", outcome);
        command.Parameters.AddWithValue("user", userId);
        command.Parameters.AddWithValue("completed", Completed);
        command.Parameters.AddWithValue("open", Open);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    /// <summary>
    /// Sets the <c>open</c> task <paramref name="id"/> <c>expired</c> at the transaction's time.
    /// Returns <see langword="false"/> when the task is missing or no longer open. Lock the task
    /// first with <see cref="TaskQueries.LockAsync"/>, so this only backs that check up.
    /// </summary>
    internal static async Task<bool> TryExpireAsync(NpgsqlTransaction transaction, Guid id, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(transaction);

        await using var command = new NpgsqlCommand(
            "UPDATE axis.process_tasks SET state = @expired, expired_at = now() WHERE id = @id AND state = @open",
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("expired", Expired);
        command.Parameters.AddWithValue("open", Open);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    /// <summary>
    /// Sets the <c>open</c> task <paramref name="id"/> <c>cancelled</c>, with no outcome. Returns <see langword="false"/>
    /// when the task is missing or no longer open. Lock the group first with <see cref="TaskQueries.LockWithGroupAsync"/>,
    /// so this only backs that check up.
    /// </summary>
    internal static async Task<bool> TryCancelAsync(NpgsqlTransaction transaction, Guid id, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(transaction);

        await using var command = new NpgsqlCommand(
            "UPDATE axis.process_tasks SET state = @cancelled WHERE id = @id AND state = @open",
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("cancelled", Cancelled);
        command.Parameters.AddWithValue("open", Open);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    /// <summary>Deletes the work items that wait on the task <paramref name="taskId"/>, which are its pending <c>task.escalate</c> and <c>task.deadline</c> items.</summary>
    internal static async Task DeletePendingItemsAsync(NpgsqlTransaction transaction, Guid taskId, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(transaction);

        await using var command = new NpgsqlCommand(
            "DELETE FROM axis.process_work_items WHERE task_id = @task",
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("task", taskId);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    /// <summary>
    /// Deletes the pending <c>task.escalate</c> items of the task <paramref name="taskId"/>. An expiry
    /// calls it from the deadline's own item, which it keeps, since the worker deletes that item last.
    /// </summary>
    internal static async Task DeletePendingEscalationsAsync(NpgsqlTransaction transaction, Guid taskId, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(transaction);

        await using var command = new NpgsqlCommand(
            "DELETE FROM axis.process_work_items WHERE task_id = @task AND kind = @kind",
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("task", taskId);
        command.Parameters.AddWithValue("kind", ProcessStarts.TaskEscalateWorkItemKind);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    /// <summary>
    /// Deletes the pending <c>task.escalate</c> and <c>task.deadline</c> items of every task of the group <paramref name="groupId"/>.
    /// The deciding answer of a task for several people calls it, see <c>docs/reference/task-api.md#a-task-for-several-people</c>.
    /// </summary>
    internal static async Task DeleteGroupPendingItemsAsync(NpgsqlTransaction transaction, Guid groupId, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(transaction);

        await using var command = new NpgsqlCommand(
            "DELETE FROM axis.process_work_items WHERE task_id IN (SELECT id FROM axis.process_tasks WHERE group_id = @group)",
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("group", groupId);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    /// <summary>
    /// Sets every <c>open</c> task of the group <paramref name="groupId"/> <c>closed</c> and returns their ids in ascending order.
    /// Lock the group first with <see cref="TaskQueries.LockAsync"/>.
    /// </summary>
    internal static async Task<IReadOnlyList<Guid>> CloseOpenAsync(NpgsqlTransaction transaction, Guid groupId, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(transaction);

        await using var command = new NpgsqlCommand(
            "UPDATE axis.process_tasks SET state = @closed WHERE group_id = @group AND state = @open RETURNING id",
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("group", groupId);
        command.Parameters.AddWithValue("closed", Closed);
        command.Parameters.AddWithValue("open", Open);
        var ids = new List<Guid>();
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            ids.Add(reader.GetGuid(0));
        }

        ids.Sort();
        return ids;
    }

    /// <summary>
    /// Resumes the instance of the completed <paramref name="task"/> on the outcome's next step: the
    /// instance becomes <c>running</c> there with the next revision, the task step gets its history
    /// row, the audit record <c>task.completed</c> is appended with the user and their display name
    /// as its actor, and the work item of the next step is queued for <paramref name="tenantId"/>.
    /// A task on a path resumes that path instead, and the instance keeps waiting on the block. The history row and the
    /// work item then name the path, and the row is at the path's revision.
    /// </summary>
    /// <exception cref="InvalidOperationException">The instance, or the path of the task, is not waiting on the task's step.</exception>
    public static async Task ResumeAsync(
        NpgsqlTransaction transaction,
        ProcessTaskRow task,
        TaskCompletion completion,
        string tenantId,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(transaction);
        ArgumentNullException.ThrowIfNull(task);
        ArgumentNullException.ThrowIfNull(completion);
        ArgumentNullException.ThrowIfNull(tenantId);

        var revision = await TryResumeTaskAsync(transaction, task, completion.Next, (completion.UserId, task.Id), cancellationToken)
            ?? throw new InvalidOperationException($"The instance of task '{task.Id}' is not waiting on the task's step.");

        var connection = Connection(transaction);
        var output = new JsonObject { ["taskId"] = task.Id, ["outcome"] = completion.Outcome };
        if (completion.Decided is not null)
        {
            output["decided"] = true;
        }

        output["next"] = completion.Next;
        if (completion.WrittenVersion is { } written)
        {
            output["subjectVersion"] = written;
        }

        await WriteAnswerAsync(transaction, task, completion, revision, output, completion.Decided ?? completion.Outcome, cancellationToken);
        await WorkItemQueue.EnqueueAsync(
            connection,
            transaction,
            tenantId,
            ProcessStarts.StepWorkItemKind,
            DateTimeOffset.UtcNow,
            cancellationToken,
            processInstanceId: task.ProcessInstanceId,
            pathId: task.PathId);
    }

    /// <summary>
    /// Records the answer of the completed <paramref name="task"/> of a task for several people that does not decide the
    /// task: the task step gets its history row <c>{ taskId, outcome }</c> at the revision the instance waits at, with no
    /// decision, and the audit record <c>task.completed</c> is appended. The instance keeps waiting and no work item is queued.
    /// For a task on a path, the row names the path and is at the path's revision, and the path must be <c>waiting</c> on the step.
    /// See <c>docs/reference/task-api.md#a-task-for-several-people</c>.
    /// </summary>
    /// <exception cref="InvalidOperationException">The instance, or the path of the task, is not waiting on the task's step.</exception>
    internal static async Task RecordAnswerAsync(
        NpgsqlTransaction transaction,
        ProcessTaskRow task,
        TaskCompletion completion,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(transaction);
        ArgumentNullException.ThrowIfNull(task);
        ArgumentNullException.ThrowIfNull(completion);

        var instance = await ProcessPaths.LockInstanceAsync(transaction, task.ProcessInstanceId, cancellationToken);
        var revision = instance?.Revision ?? 0;
        if (task.PathId is { } pathId)
        {
            // The instance waits on the path's block, and the path itself waits on the task's step.
            if (await ProcessPaths.LoadAsync(transaction, pathId, cancellationToken, forUpdate: true) is not { State: ProcessStarts.Waiting } path
                || instance is not { State: ProcessStarts.Waiting } onBlock
                || !string.Equals(onBlock.Step, path.Block, StringComparison.OrdinalIgnoreCase)
                || !string.Equals(path.Step, task.Step, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException($"The path of task '{task.Id}' is not waiting on the task's step.");
            }

            revision = path.Revision;
        }
        else if (instance is not { State: ProcessStarts.Waiting } waiting || waiting.Step != task.Step)
        {
            throw new InvalidOperationException($"The instance of task '{task.Id}' is not waiting on the task's step.");
        }

        var output = new JsonObject { ["taskId"] = task.Id, ["outcome"] = completion.Outcome };
        if (completion.WrittenVersion is { } written)
        {
            output["subjectVersion"] = written;
        }

        await WriteAnswerAsync(transaction, task, completion, revision, output, null, cancellationToken);
    }

    // The history row and the audit record of an answer, shared by the answer that resumes the instance and the one that does not.
    private static async Task WriteAnswerAsync(
        NpgsqlTransaction transaction,
        ProcessTaskRow task,
        TaskCompletion completion,
        long revision,
        JsonObject output,
        string? decision,
        CancellationToken cancellationToken)
    {
        await ProcessSteps.InsertHistoryAsync(
            transaction,
            new StepOccurrence(
                task.ProcessInstanceId,
                task.Step,
                revision,
                new JsonObject { ["subjectId"] = task.SubjectId, ["subjectVersion"] = completion.SubjectVersion },
                output,
                decision,
                null,
                await RecordQueries.TransactionTimeAsync(Connection(transaction), cancellationToken),
                Changes: completion.Changes,
                PathId: task.PathId),
            cancellationToken);
        await AuditRecords.AppendAsync(
            transaction,
            new AuditEntry(
                completion.UserId,
                AuditActions.TaskCompleted,
                task.ApplicationId,
                task.SubjectEntityId,
                task.SubjectId,
                task.ProcessInstanceId,
                new JsonObject
                {
                    ["outcome"] = completion.Outcome,
                    ["fields"] = new JsonArray([.. completion.Fields.Select(field => JsonValue.Create(field))]),
                }),
            cancellationToken);
    }

    private static NpgsqlConnection Connection(NpgsqlTransaction transaction) =>
        transaction.Connection ?? throw new ArgumentException("The transaction is completed.", nameof(transaction));
}

/// <summary>The decision a task was completed with, as its instance resumes on it.</summary>
/// <param name="Outcome">The declared name of the outcome.</param>
/// <param name="Next">The declared name of the step the outcome leads to.</param>
/// <param name="UserId">The user who completed the task.</param>
/// <param name="SubjectVersion">The subject record version the values were written over, or <see langword="null"/> when no values were written.</param>
/// <param name="WrittenVersion">The subject record version the values wrote, or <see langword="null"/> when no values were written.</param>
/// <param name="Fields">The declared names of the fields the completion set, in declaration order.</param>
/// <param name="Changes">The subject fields the completion's values changed, see <c>RunValues.Changes</c>, or <see langword="null"/> when no values were written.</param>
public sealed record TaskCompletion(
    string Outcome,
    string Next,
    string UserId,
    long? SubjectVersion,
    long? WrittenVersion,
    IReadOnlyList<string> Fields,
    JsonArray? Changes = null)
{
    /// <summary>
    /// The declared name of the outcome that a task for several people decided on, when this answer decided it, or null.
    /// It differs from <see cref="Outcome"/>, the person's own answer, when the task took <c>otherwise</c>. Then
    /// <see cref="Next"/> is the decided outcome's next step.
    /// </summary>
    public string? Decided { get; init; }
}

/// <summary>A task that a <c>task</c> step creates for its instance.</summary>
/// <param name="AssigneeKind"><c>user</c> or <c>role</c>.</param>
/// <param name="Assignee">The user id or the role name.</param>
/// <param name="DueAt">The task's due date, or <see langword="null"/> when the step has no <c>dueIn</c>.</param>
internal sealed record NewTask(
    Guid Id,
    Guid ProcessInstanceId,
    Guid ProcessId,
    Guid ReleaseId,
    Guid ApplicationId,
    string Step,
    Guid SubjectEntityId,
    Guid SubjectId,
    string AssigneeKind,
    string Assignee,
    Guid FormId,
    DateTimeOffset? DueAt)
{
    /// <summary>The path of a <c>parallel</c> block the task's step ran on, or null for a task on the root path.</summary>
    public Guid? PathId { get; init; }

    /// <summary>
    /// The group of the tasks that one step for several people made, see
    /// <c>docs/reference/task-api.md#a-task-for-several-people</c>. Null for a task of one person.
    /// </summary>
    public Guid? GroupId { get; init; }
}
