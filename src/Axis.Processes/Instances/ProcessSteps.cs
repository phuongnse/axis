using System.Text.Json.Nodes;
using Axis.Core.Telemetry;
using Axis.Expressions.Sql;
using Npgsql;
using NpgsqlTypes;

namespace Axis.Processes.Instances;

/// <summary>
/// Reads and writes the rows of a process step over a connection to a tenant database: the
/// instance and its step history. Every change of an instance is guarded by the revision the step
/// loaded, so a step that lost a race to a newer revision changes nothing.
/// </summary>
internal static class ProcessSteps
{
    /// <summary>
    /// Reads the instance <paramref name="id"/>, with the transaction's time as the step's start, or
    /// <see langword="null"/> when there is none.
    /// </summary>
    public static async Task<LoadedInstance?> LoadAsync(NpgsqlTransaction transaction, Guid id, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            $"""
            SELECT application_id, process_id, subject_entity_id, subject_id, release_id, state, revision, step, {SqlTranslator.NowSql}, parameters::text,
                   parent_instance_id, parent_step, accountable_user, decision_task, parent_path_id, variables::text
            FROM axis.process_instances WHERE id = @id
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", id);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return new LoadedInstance(
            id,
            reader.GetGuid(0),
            reader.GetGuid(1),
            reader.IsDBNull(2) ? null : reader.GetGuid(2),
            reader.IsDBNull(3) ? null : reader.GetGuid(3),
            reader.GetGuid(4),
            reader.GetString(5),
            reader.GetInt64(6),
            reader.GetString(7),
            reader.GetFieldValue<DateTimeOffset>(8),
            reader.IsDBNull(9) ? null : JsonNode.Parse(reader.GetString(9))!.AsObject(),
            reader.IsDBNull(10) ? null : reader.GetGuid(10),
            reader.IsDBNull(11) ? null : reader.GetString(11),
            reader.IsDBNull(12) ? null : reader.GetString(12),
            reader.IsDBNull(13) ? null : reader.GetGuid(13),
            reader.IsDBNull(14) ? null : reader.GetGuid(14),
            reader.IsDBNull(15) ? null : JsonNode.Parse(reader.GetString(15))!.AsObject());
    }

    /// <summary>
    /// Returns the output of the latest history row of <paramref name="step"/> of the instance
    /// <paramref name="id"/>, or <see langword="null"/> when the step has no row or the row has no output. With
    /// <paramref name="pathId"/> it reads the rows of that path only.
    /// </summary>
    public static async Task<JsonObject?> FindLatestOutputAsync(NpgsqlTransaction transaction, Guid id, string step, CancellationToken cancellationToken, Guid? pathId = null)
    {
        await using var command = new NpgsqlCommand(
            """
            SELECT output::text FROM axis.process_step_history
            WHERE process_instance_id = @id AND step = @step AND (@path::uuid IS NULL OR path_id = @path)
            ORDER BY revision DESC, finished_at DESC
            LIMIT 1
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("step", step);
        command.Parameters.Add(new NpgsqlParameter("path", NpgsqlDbType.Uuid) { Value = (object?)pathId ?? DBNull.Value });
        return await command.ExecuteScalarAsync(cancellationToken) is string output ? JsonNode.Parse(output)?.AsObject() : null;
    }

    /// <summary>
    /// Moves a <c>running</c> instance at <paramref name="revision"/> to <paramref name="state"/> and
    /// <paramref name="step"/>, with the next revision. A <c>completed</c> instance gets its end time and, when
    /// <paramref name="result"/> is given, its JSON text as the values it ended with. With <paramref name="variables"/> the instance's
    /// variables become that JSON text, see <see href="docs/reference/process-tables.md#process-instances">process tables</see>, and with
    /// <see langword="null"/> they stay as they are.
    /// Returns <see langword="false"/> when the instance changed since it was loaded. A concurrent
    /// change waits for the other transaction, then finds the newer revision.
    /// </summary>
    public static async Task<bool> TryAdvanceAsync(
        NpgsqlTransaction transaction,
        Guid id,
        long revision,
        string state,
        string step,
        string? result,
        string? variables,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            UPDATE axis.process_instances
            SET state = @state, step = @step, revision = revision + 1,
                ended_at = CASE WHEN @state = @completed THEN now() END,
                result = CASE WHEN @state = @completed THEN @result::jsonb END,
                variables = COALESCE(@variables::jsonb, variables)
            WHERE id = @id AND revision = @revision AND state = @running
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("revision", revision);
        command.Parameters.AddWithValue("state", state);
        command.Parameters.AddWithValue("step", step);
        command.Parameters.Add(new NpgsqlParameter("result", NpgsqlDbType.Jsonb) { Value = (object?)result ?? DBNull.Value });
        command.Parameters.Add(new NpgsqlParameter("variables", NpgsqlDbType.Jsonb) { Value = (object?)variables ?? DBNull.Value });
        command.Parameters.AddWithValue("completed", ProcessStarts.Completed);
        command.Parameters.AddWithValue("running", ProcessStarts.Running);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    /// <summary>
    /// Marks a <c>running</c> instance at <paramref name="revision"/> <c>failed</c>, with the next
    /// revision and its end time. Returns <see langword="false"/> when the instance changed since.
    /// </summary>
    public static async Task<bool> TryFailAsync(NpgsqlTransaction transaction, Guid id, long revision, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            UPDATE axis.process_instances
            SET state = @failed, revision = revision + 1, ended_at = now()
            WHERE id = @id AND revision = @revision AND state = @running
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("revision", revision);
        command.Parameters.AddWithValue("failed", ProcessStarts.Failed);
        command.Parameters.AddWithValue("running", ProcessStarts.Running);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    /// <summary>
    /// Moves an instance that is <c>waiting</c> on the task step <paramref name="taskStep"/> back to
    /// <c>running</c> on <paramref name="next"/>, with the next revision, and returns the revision
    /// it waited at. Returns <see langword="null"/> when the instance is not waiting on that step.
    /// A task completion passes <paramref name="decided"/>, the completing user and the task, which replace the
    /// instance's accountable user and deciding task. With <see langword="null"/>, as for a deadline, both stay as they are.
    /// </summary>
    public static async Task<long?> TryResumeAsync(
        NpgsqlTransaction transaction,
        Guid id,
        string taskStep,
        string next,
        (string UserId, Guid TaskId)? decided,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            UPDATE axis.process_instances
            SET state = @running, step = @next, revision = revision + 1,
                accountable_user = CASE WHEN @decided THEN @user ELSE accountable_user END,
                decision_task = CASE WHEN @decided THEN @task ELSE decision_task END
            WHERE id = @id AND state = @waiting AND step = @step
            RETURNING revision - 1
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("decided", decided is not null);
        command.Parameters.Add(new NpgsqlParameter("user", NpgsqlDbType.Text) { Value = (object?)decided?.UserId ?? DBNull.Value });
        command.Parameters.Add(new NpgsqlParameter("task", NpgsqlDbType.Uuid) { Value = decided is { } d ? d.TaskId : DBNull.Value });
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("step", taskStep);
        command.Parameters.AddWithValue("next", next);
        command.Parameters.AddWithValue("running", ProcessStarts.Running);
        command.Parameters.AddWithValue("waiting", ProcessStarts.Waiting);
        return await command.ExecuteScalarAsync(cancellationToken) is long revision ? revision : null;
    }

    /// <summary>
    /// Moves an instance that is <c>waiting</c> on the <c>callConnector</c> step <paramref name="step"/>
    /// at <paramref name="revision"/> back to <c>running</c> on <paramref name="next"/>, with the next
    /// revision. The <paramref name="variables"/> JSON, when given, replaces the instance's stored variables in the same move.
    /// Returns <see langword="false"/> when the instance changed since.
    /// </summary>
    public static async Task<bool> TryResumeCallAsync(
        NpgsqlTransaction transaction,
        Guid id,
        string step,
        long revision,
        string next,
        CancellationToken cancellationToken,
        string? variables = null)
    {
        await using var command = new NpgsqlCommand(
            """
            UPDATE axis.process_instances
            SET state = @running, step = @next, revision = revision + 1,
                variables = COALESCE(@variables::jsonb, variables)
            WHERE id = @id AND state = @waiting AND step = @step AND revision = @revision
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("step", step);
        command.Parameters.AddWithValue("revision", revision);
        command.Parameters.AddWithValue("next", next);
        command.Parameters.Add(new NpgsqlParameter("variables", NpgsqlDbType.Text) { Value = (object?)variables ?? DBNull.Value });
        command.Parameters.AddWithValue("running", ProcessStarts.Running);
        command.Parameters.AddWithValue("waiting", ProcessStarts.Waiting);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    /// <summary>
    /// Marks an instance that is <c>waiting</c> on <paramref name="step"/> at <paramref name="revision"/>
    /// <c>failed</c>, with the next revision and its end time. Returns <see langword="false"/> when
    /// the instance changed since.
    /// </summary>
    public static async Task<bool> TryFailWaitingAsync(
        NpgsqlTransaction transaction,
        Guid id,
        string step,
        long revision,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            UPDATE axis.process_instances
            SET state = @failed, revision = revision + 1, ended_at = now()
            WHERE id = @id AND state = @waiting AND step = @step AND revision = @revision
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("step", step);
        command.Parameters.AddWithValue("revision", revision);
        command.Parameters.AddWithValue("failed", ProcessStarts.Failed);
        command.Parameters.AddWithValue("waiting", ProcessStarts.Waiting);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    /// <summary>Adds the history row of a step occurrence. It finishes at the database's current time.</summary>
    public static async Task InsertHistoryAsync(NpgsqlTransaction transaction, StepOccurrence occurrence, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            $"""
            INSERT INTO axis.process_step_history
                (id, process_instance_id, path_id, pass, step, revision, input, output, decision, error, problem, read, changes, notified, started_at, finished_at, trace_id)
            VALUES (@id, @instance, @path, {ProcessPaths.PassOfPathSql}, @step, @revision, @input, @output, @decision, @error, @problem, @read, @changes, @notified, @started, clock_timestamp(), @trace)
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", Guid.CreateVersion7());
        command.Parameters.AddWithValue("instance", occurrence.InstanceId);
        command.Parameters.Add(new NpgsqlParameter("path", NpgsqlDbType.Uuid) { Value = (object?)occurrence.PathId ?? DBNull.Value });
        command.Parameters.AddWithValue("step", occurrence.Step);
        command.Parameters.AddWithValue("revision", occurrence.Revision);
        command.Parameters.Add(new NpgsqlParameter("input", NpgsqlDbType.Jsonb) { Value = occurrence.Input.ToJsonString() });
        command.Parameters.Add(new NpgsqlParameter("output", NpgsqlDbType.Jsonb) { Value = (object?)occurrence.Output?.ToJsonString() ?? DBNull.Value });
        command.Parameters.Add(new NpgsqlParameter("decision", NpgsqlDbType.Text) { Value = (object?)occurrence.Decision ?? DBNull.Value });
        command.Parameters.Add(new NpgsqlParameter("error", NpgsqlDbType.Text) { Value = (object?)occurrence.Error ?? DBNull.Value });
        command.Parameters.Add(new NpgsqlParameter("problem", NpgsqlDbType.Jsonb) { Value = occurrence.Problem is null ? DBNull.Value : occurrence.Problem.ToJsonString() });
        command.Parameters.Add(new NpgsqlParameter("read", NpgsqlDbType.Jsonb) { Value = occurrence.Read is null ? DBNull.Value : occurrence.Read.ToJsonString() });
        command.Parameters.Add(new NpgsqlParameter("changes", NpgsqlDbType.Jsonb) { Value = occurrence.Changes is null ? DBNull.Value : occurrence.Changes.ToJsonString() });
        command.Parameters.Add(new NpgsqlParameter("notified", NpgsqlDbType.Jsonb) { Value = occurrence.Notified is null ? DBNull.Value : occurrence.Notified.ToJsonString() });
        command.Parameters.AddWithValue("started", occurrence.StartedAt.ToUniversalTime());
        command.Parameters.Add(new NpgsqlParameter("trace", NpgsqlDbType.Text) { Value = (object?)AxisTelemetry.CurrentTraceId() ?? DBNull.Value });
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    /// <summary>
    /// Whether an operator retry reopened the instance at <paramref name="revision"/>. The retry writes its
    /// history row <c>{ "command": "retry" }</c> at the revision the instance had before, so the step it
    /// runs again loads the next one. Any other pass of a step, such as a loop through an error path,
    /// is not a retry, see <see href="https://github.com/phuongnse/axis/blob/main/docs/reference/process-flow.md#loops">loops</see>.
    /// </summary>
    public static async Task<bool> ReachedByRetryAsync(NpgsqlTransaction transaction, Guid instanceId, long revision, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            SELECT EXISTS (
                SELECT 1 FROM axis.process_step_history
                WHERE process_instance_id = @instance AND path_id IS NULL AND revision = @previous AND output ->> 'command' = 'retry')
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("instance", instanceId);
        command.Parameters.AddWithValue("previous", revision - 1);
        return await command.ExecuteScalarAsync(cancellationToken) is true;
    }

    private static NpgsqlConnection Connection(NpgsqlTransaction transaction) =>
        transaction.Connection ?? throw new ArgumentException("The transaction is completed.", nameof(transaction));
}

/// <summary>
/// An instance as a step loads it. <see cref="Now"/> is the time of the step's transaction. The subject
/// ids are <see langword="null"/> for an instance of a process without a subject, and
/// <see cref="Parameters"/> holds its parameter values. It is <see langword="null"/> for an instance with a subject.
/// The parent fields name the instance and the sub-process step that started it, and are <see langword="null"/>
/// for an instance that has no parent. <see cref="ParentPathId"/> names the parent's path when the step ran on a path
/// of a <c>parallel</c> block, and is <see langword="null"/> for any other instance. <see cref="AccountableUser"/> and <see cref="DecisionTask"/> are the
/// instance's accountable user and deciding task, <see langword="null"/> when it has none. <see cref="Variables"/> holds the
/// stored values of its process variables, and is <see langword="null"/> for an instance that started before the engine kept them.
/// </summary>
internal sealed record LoadedInstance(
    Guid Id,
    Guid ApplicationId,
    Guid ProcessId,
    Guid? SubjectEntityId,
    Guid? SubjectId,
    Guid ReleaseId,
    string State,
    long Revision,
    string Step,
    DateTimeOffset Now,
    JsonObject? Parameters,
    Guid? ParentInstanceId,
    string? ParentStep,
    string? AccountableUser,
    Guid? DecisionTask,
    Guid? ParentPathId,
    JsonObject? Variables);

/// <summary>One occurrence of a step, as its history row records it.</summary>
/// <param name="Revision">The instance revision the step ran at, or the path's revision when <paramref name="PathId"/> is set.</param>
/// <param name="Decision">
/// The branch a decision took, its zero-based index or <c>otherwise</c>, or the outcome a task was completed with.
/// </param>
/// <param name="Problem">The code of <paramref name="Error"/>, or <see langword="null"/> when it has none or the step did not fail.</param>
/// <param name="Read">The subject fields a decision's conditions read, see <c>RunValues.Read</c>, or <see langword="null"/>.</param>
/// <param name="Changes">The subject fields a run that wrote the subject record changed (an <c>updateRecord</c> step, a task completion with values, a call's outputs or a resolve as succeeded), see <c>RunValues.Changes</c>, or <see langword="null"/>.</param>
/// <param name="Notified">The recipients a <c>notify</c> step reached, see <c>RunValues.Notified</c>, or <see langword="null"/>.</param>
/// <param name="PathId">The path a block started that the step ran on, or <see langword="null"/> for the root path.</param>
internal sealed record StepOccurrence(
    Guid InstanceId,
    string Step,
    long Revision,
    JsonObject Input,
    JsonObject? Output,
    string? Decision,
    string? Error,
    DateTimeOffset StartedAt,
    StepProblem? Problem = null,
    JsonArray? Read = null,
    JsonArray? Changes = null,
    JsonArray? Notified = null,
    Guid? PathId = null);
