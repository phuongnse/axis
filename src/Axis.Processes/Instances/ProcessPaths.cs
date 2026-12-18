using System.Text.Json.Nodes;
using Npgsql;
using NpgsqlTypes;

namespace Axis.Processes.Instances;

/// <summary>
/// Reads and writes the rows of <c>axis.process_paths</c>: the paths that a <c>parallel</c> or <c>repeat</c> block starts, see
/// <c>docs/reference/process-execution.md#paths</c>. The root path has no row, since the instance is its own root path.
/// Every change of a path is guarded by the revision the step loaded, so a step that lost a race writes nothing.
/// </summary>
/// <remarks>
/// Lock order: a transaction that ends, fails or resumes a path locks the instance's open tasks first, with
/// <see cref="ProcessTasks.LockOpenAsync"/>, then the instance row with <see cref="LockInstanceAsync"/>, then the paths of the
/// block with <see cref="LockBlockAsync"/>, in id order, and only then writes. A task completion locks its task and then the
/// instance, so a completion and a sibling path's end cannot deadlock. Two paths that end at once queue on the instance row, so
/// exactly one of them sees every branch ended.
/// </remarks>
internal static class ProcessPaths
{
    /// <summary>
    /// The SQL of the <c>pass</c> a history, task or call row takes from its path, for a parameter named <c>path</c>: the pass of the path
    /// row, or null for the root path and a branch. See <c>docs/reference/process-tables.md</c>.
    /// </summary>
    internal const string PassOfPathSql = "(SELECT pass FROM axis.process_paths WHERE id = @path)";

    /// <summary>Adds a <c>running</c> path at revision 1 that is at <paramref name="step"/> of the branch.</summary>
    public static async Task InsertAsync(
        NpgsqlTransaction transaction,
        Guid id,
        Guid instanceId,
        Guid? parentPathId,
        string block,
        string? branch,
        string step,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO axis.process_paths (id, process_instance_id, parent_path_id, block, branch, state, step, revision)
            VALUES (@id, @instance, @parent, @block, @branch, @running, @step, 1)
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("instance", instanceId);
        command.Parameters.Add(new NpgsqlParameter("parent", NpgsqlDbType.Uuid) { Value = (object?)parentPathId ?? DBNull.Value });
        command.Parameters.AddWithValue("block", block);
        command.Parameters.Add(new NpgsqlParameter("branch", NpgsqlDbType.Text) { Value = (object?)branch ?? DBNull.Value });
        command.Parameters.AddWithValue("running", ProcessStarts.Running);
        command.Parameters.AddWithValue("step", step);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    /// <summary>
    /// Inserts the passes of a <c>repeat</c> block in one statement: pass <c>i</c> of <paramref name="items"/> gets the number <c>i</c> counting from 1
    /// and the item id <c>items[i - 1]</c>, or no item for <see langword="null"/>. The first <paramref name="atOnce"/> passes are <c>running</c> at
    /// <paramref name="start"/>, the others <c>waiting</c> for their turn with no step. The numbers count from <paramref name="firstPass"/>, which is
    /// above 1 for the next pass of a <c>while</c> or <c>until</c> repeat. Returns the ids of the passes that run. See
    /// <c>docs/reference/process-execution.md#paths</c>.
    /// </summary>
    public static async Task<IReadOnlyList<Guid>> InsertPassesAsync(
        NpgsqlTransaction transaction,
        Guid instanceId,
        string block,
        IReadOnlyList<Guid?> items,
        int atOnce,
        string start,
        CancellationToken cancellationToken,
        int firstPass = 1)
    {
        var ids = items.Select(_ => Guid.CreateVersion7()).ToArray();
        var passes = Enumerable.Range(firstPass, items.Count).ToArray();
        var itemIds = items.Select(item => item?.ToString("D")).ToArray();
        var states = passes.Select(pass => pass - firstPass < atOnce ? ProcessStarts.Running : ProcessStarts.Waiting).ToArray();
        var steps = passes.Select(pass => pass - firstPass < atOnce ? start : null).ToArray();
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO axis.process_paths (id, process_instance_id, parent_path_id, block, branch, pass, item, state, step, revision)
            SELECT id, @instance, NULL, @block, NULL, pass, CASE WHEN item IS NULL THEN NULL ELSE to_jsonb(item) END, state, step, 1
            FROM unnest(@ids, @passes, @items, @states, @steps) AS passes (id, pass, item, state, step)
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("instance", instanceId);
        command.Parameters.AddWithValue("block", block);
        command.Parameters.Add(new NpgsqlParameter("ids", NpgsqlDbType.Array | NpgsqlDbType.Uuid) { Value = ids });
        command.Parameters.Add(new NpgsqlParameter("passes", NpgsqlDbType.Array | NpgsqlDbType.Integer) { Value = passes });
        command.Parameters.Add(new NpgsqlParameter("items", NpgsqlDbType.Array | NpgsqlDbType.Text) { Value = itemIds });
        command.Parameters.Add(new NpgsqlParameter("states", NpgsqlDbType.Array | NpgsqlDbType.Text) { Value = states });
        command.Parameters.Add(new NpgsqlParameter("steps", NpgsqlDbType.Array | NpgsqlDbType.Text) { Value = steps });
        await command.ExecuteNonQueryAsync(cancellationToken);
        return [.. ids.Take(Math.Min(atOnce, ids.Length))];
    }

    /// <summary>
    /// Whether more than <paramref name="max"/> has passed, by the database clock, since the first pass row of a <c>repeat</c> block was created.
    /// See <c>docs/reference/process-execution.md#paths</c>.
    /// </summary>
    public static async Task<bool> PastAsync(
        NpgsqlTransaction transaction,
        Guid instanceId,
        Guid? parentPathId,
        string block,
        TimeSpan max,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            SELECT coalesce(now() - min(created_at) > @max, false)
            FROM axis.process_paths
            WHERE process_instance_id = @instance AND parent_path_id IS NOT DISTINCT FROM @parent AND block = @block
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("instance", instanceId);
        command.Parameters.Add(new NpgsqlParameter("parent", NpgsqlDbType.Uuid) { Value = (object?)parentPathId ?? DBNull.Value });
        command.Parameters.AddWithValue("block", block);
        command.Parameters.Add(new NpgsqlParameter("max", NpgsqlDbType.Interval) { Value = max });
        return await command.ExecuteScalarAsync(cancellationToken) is true;
    }

    /// <summary>
    /// Whether a pass of a <c>repeat</c> block waits for its turn: a <c>waiting</c> path with no step, which
    /// <see cref="TryStartNextPassAsync"/> would start. See <c>docs/reference/process-execution.md#paths</c>.
    /// </summary>
    public static async Task<bool> HasWaitingPassAsync(
        NpgsqlTransaction transaction,
        Guid instanceId,
        Guid? parentPathId,
        string block,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            SELECT EXISTS (
                SELECT 1 FROM axis.process_paths
                WHERE process_instance_id = @instance AND parent_path_id IS NOT DISTINCT FROM @parent AND block = @block
                  AND state = @waiting AND step IS NULL)
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("instance", instanceId);
        command.Parameters.Add(new NpgsqlParameter("parent", NpgsqlDbType.Uuid) { Value = (object?)parentPathId ?? DBNull.Value });
        command.Parameters.AddWithValue("block", block);
        command.Parameters.AddWithValue("waiting", ProcessStarts.Waiting);
        return await command.ExecuteScalarAsync(cancellationToken) is true;
    }

    /// <summary>
    /// Starts the waiting pass of a <c>repeat</c> block with the lowest number: it becomes <c>running</c> at <paramref name="start"/> with the
    /// next revision. Returns its id, or <see langword="null"/> when no pass waits for its turn. The caller holds the lock of
    /// <see cref="LockBlockAsync"/>, so two passes that end together never start one pass twice.
    /// </summary>
    public static async Task<Guid?> TryStartNextPassAsync(
        NpgsqlTransaction transaction,
        Guid instanceId,
        Guid? parentPathId,
        string block,
        string start,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            UPDATE axis.process_paths
            SET state = @running, step = @start, revision = revision + 1
            WHERE id = (
                SELECT id FROM axis.process_paths
                WHERE process_instance_id = @instance AND parent_path_id IS NOT DISTINCT FROM @parent AND block = @block
                  AND state = @waiting AND step IS NULL
                ORDER BY pass LIMIT 1)
            RETURNING id
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("instance", instanceId);
        command.Parameters.Add(new NpgsqlParameter("parent", NpgsqlDbType.Uuid) { Value = (object?)parentPathId ?? DBNull.Value });
        command.Parameters.AddWithValue("block", block);
        command.Parameters.AddWithValue("start", start);
        command.Parameters.AddWithValue("running", ProcessStarts.Running);
        command.Parameters.AddWithValue("waiting", ProcessStarts.Waiting);
        return await command.ExecuteScalarAsync(cancellationToken) as Guid?;
    }

    /// <summary>
    /// Reads the path <paramref name="pathId"/>, or <see langword="null"/> when there is none. With <paramref name="forUpdate"/>
    /// it locks the path row too, which comes after <see cref="LockInstanceAsync"/> in the lock order.
    /// </summary>
    public static async Task<LoadedPath?> LoadAsync(NpgsqlTransaction transaction, Guid pathId, CancellationToken cancellationToken, bool forUpdate = false)
    {
        await using var command = new NpgsqlCommand(
            "SELECT process_instance_id, parent_path_id, block, branch, state, step, revision, pass, item #>> '{}' FROM axis.process_paths WHERE id = @id"
            + (forUpdate ? " FOR UPDATE" : string.Empty),
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", pathId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return new LoadedPath(
            pathId,
            reader.GetGuid(0),
            reader.IsDBNull(1) ? null : reader.GetGuid(1),
            reader.GetString(2),
            reader.IsDBNull(3) ? null : reader.GetString(3),
            reader.GetString(4),
            reader.IsDBNull(5) ? null : reader.GetString(5),
            reader.GetInt64(6),
            reader.IsDBNull(7) ? null : reader.GetInt32(7),
            !reader.IsDBNull(8) && Guid.TryParse(reader.GetString(8), out var item) ? item : null);
    }

    /// <summary>
    /// Moves a <c>running</c> path at <paramref name="revision"/> to <paramref name="state"/>, <c>running</c>, <c>waiting</c> or an end state,
    /// and <paramref name="step"/>, with the next revision. An end state also sets its end time. The <paramref name="gathered"/> JSON text, when given,
    /// is stored as the path's gathered value, and <c>"null"</c> stores JSON <c>null</c>, see <c>docs/reference/process-execution.md#paths</c>.
    /// Returns <see langword="false"/> when the path changed since.
    /// </summary>
    public static async Task<bool> TryAdvanceAsync(
        NpgsqlTransaction transaction,
        Guid pathId,
        long revision,
        string state,
        string? step,
        CancellationToken cancellationToken,
        string? gathered = null)
    {
        await using var command = new NpgsqlCommand(
            """
            UPDATE axis.process_paths
            SET state = @state, step = @step, revision = revision + 1,
                gathered = COALESCE(@gathered::jsonb, gathered),
                ended_at = CASE WHEN @state IN (@completed, @failed, @cancelled) THEN now() END
            WHERE id = @id AND revision = @revision AND state = @running
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", pathId);
        command.Parameters.AddWithValue("revision", revision);
        command.Parameters.AddWithValue("state", state);
        command.Parameters.Add(new NpgsqlParameter("step", NpgsqlDbType.Text) { Value = (object?)step ?? DBNull.Value });
        command.Parameters.Add(new NpgsqlParameter("gathered", NpgsqlDbType.Text) { Value = (object?)gathered ?? DBNull.Value });
        command.Parameters.AddWithValue("completed", ProcessStarts.Completed);
        command.Parameters.AddWithValue("failed", ProcessStarts.Failed);
        command.Parameters.AddWithValue("cancelled", ProcessStarts.Cancelled);
        command.Parameters.AddWithValue("running", ProcessStarts.Running);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    /// <summary>
    /// Reads the gathered values of the completed passes of the repeat <paramref name="block"/> in pass order. A pass that skipped has no
    /// value and is left out, and a pass that gathered null gives <see langword="null"/>. Call it after <see cref="LockBlockAsync"/>,
    /// see <c>docs/reference/process-execution.md#paths</c>.
    /// </summary>
    public static async Task<JsonArray> ReadGatheredAsync(NpgsqlTransaction transaction, Guid instanceId, Guid? parentPathId, string block, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            SELECT gathered::text FROM axis.process_paths
            WHERE process_instance_id = @instance AND parent_path_id IS NOT DISTINCT FROM @parent AND block = @block
              AND state = @completed AND gathered IS NOT NULL
            ORDER BY pass
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("instance", instanceId);
        command.Parameters.Add(new NpgsqlParameter("parent", NpgsqlDbType.Uuid) { Value = (object?)parentPathId ?? DBNull.Value });
        command.Parameters.AddWithValue("block", block);
        command.Parameters.AddWithValue("completed", ProcessStarts.Completed);
        var values = new JsonArray();
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            values.Add(JsonNode.Parse(reader.GetString(0)));
        }

        return values;
    }

    /// <summary>
    /// Marks a path at <paramref name="revision"/> <c>failed</c>, with the next revision and its end time. The path must be in
    /// <paramref name="fromState"/>: <c>running</c> for a step that failed, or <c>waiting</c> for a timer or an event wake whose resume failed.
    /// It keeps the path's step, which is the step that failed. Returns <see langword="false"/> when the path changed since.
    /// </summary>
    public static async Task<bool> TryFailAsync(NpgsqlTransaction transaction, Guid pathId, long revision, string fromState, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            UPDATE axis.process_paths
            SET state = @failed, revision = revision + 1, ended_at = now()
            WHERE id = @id AND revision = @revision AND state = @from
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", pathId);
        command.Parameters.AddWithValue("revision", revision);
        command.Parameters.AddWithValue("failed", ProcessStarts.Failed);
        command.Parameters.AddWithValue("from", fromState);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    /// <summary>
    /// Marks a <c>waiting</c> path at <paramref name="revision"/> on <paramref name="step"/> <c>failed</c>, with the next revision and its
    /// end time. It keeps the path's step. A child's cancel fails the path of its sub-process step this way, see
    /// <c>docs/reference/process-flow.md#sub-process-step</c>. Returns <see langword="false"/> when the path changed since.
    /// </summary>
    public static async Task<bool> TryFailWaitingAsync(NpgsqlTransaction transaction, Guid pathId, string step, long revision, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            UPDATE axis.process_paths
            SET state = @failed, revision = revision + 1, ended_at = now()
            WHERE id = @id AND state = @waiting AND step = @step AND revision = @revision
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", pathId);
        command.Parameters.AddWithValue("step", step);
        command.Parameters.AddWithValue("revision", revision);
        command.Parameters.AddWithValue("failed", ProcessStarts.Failed);
        command.Parameters.AddWithValue("waiting", ProcessStarts.Waiting);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    /// <summary>
    /// Ends the block of a path that has failed: the live paths of <paramref name="siblings"/> other than
    /// <paramref name="failedPathId"/> are cancelled first, with their open tasks <c>closed</c>. Then the instance that waits on the block
    /// at <paramref name="rootRevision"/> fails, or, when the block's <c>onError</c> entry gives <paramref name="next"/>, goes on
    /// <c>running</c> there, see <c>docs/reference/process-execution.md#paths</c>. The caller holds the locks of
    /// <see cref="ProcessTasks.LockOpenAsync"/>, <see cref="LockInstanceAsync"/> and <see cref="LockBlockAsync"/>, and has marked the path itself
    /// failed. Returns <see langword="false"/> when the instance changed since, and the caller then writes nothing more.
    /// </summary>
    public static async Task<bool> FailBlockAsync(
        NpgsqlTransaction transaction,
        Guid instanceId,
        Guid failedPathId,
        IReadOnlyList<(Guid Id, string State)> siblings,
        string rootStep,
        long rootRevision,
        JsonObject input,
        DateTimeOffset startedAt,
        CancellationToken cancellationToken,
        string? next = null)
    {
        // The failed branch fails its block, so the branches still running stop first, before the instance fails.
        var live = siblings
            .Where(sibling => sibling.Id != failedPathId && sibling.State is (ProcessStarts.Running or ProcessStarts.Waiting))
            .Select(sibling => sibling.Id)
            .ToList();
        await CancelAsync(transaction, instanceId, live, ProcessTasks.Closed, input, startedAt, cancellationToken);
        return next is null
            ? await ProcessSteps.TryFailWaitingAsync(transaction, instanceId, rootStep, rootRevision, cancellationToken)
            : await ProcessSteps.TryResumeCallAsync(transaction, instanceId, rootStep, rootRevision, next, cancellationToken);
    }

    /// <summary>
    /// Sets the paths of the block <paramref name="block"/> that a failure ended <c>running</c> again, for an operator's retry, see
    /// <c>docs/reference/process-operator-commands.md#retry</c>. These are the <c>failed</c> and <c>cancelled</c> paths of the block, whose parent is the root
    /// path, that ended at <paramref name="endedAt"/>, the end time of the failed instance: the transaction that failed the path cancelled its siblings
    /// and failed the instance with one <c>now()</c>. A path of an earlier run of the block, and a path that the block's rule cancelled, ended
    /// at another time and stays as it is, as does every <c>completed</c> path. Each path gets the next revision, no end time and keeps the step
    /// it was at. A pass of a <c>repeat</c> that the failure cancelled before its turn has no step: it becomes <c>waiting</c> again and takes
    /// its turn when a pass ends, so no item is skipped. Locks the block's paths as <see cref="LockBlockAsync"/> does.
    /// Returns the paths that run again, with the revision each had before, and not the passes that wait for their turn.
    /// </summary>
    public static async Task<IReadOnlyList<(Guid Id, string Step, long Revision)>> ReopenFailedBlockAsync(
        NpgsqlTransaction transaction,
        Guid instanceId,
        string block,
        DateTimeOffset endedAt,
        CancellationToken cancellationToken)
    {
        await LockBlockAsync(transaction, instanceId, null, block, cancellationToken);
        await using var command = new NpgsqlCommand(
            """
            UPDATE axis.process_paths
            SET state = CASE WHEN step IS NULL THEN @waiting ELSE @running END, revision = revision + 1, ended_at = NULL
            WHERE process_instance_id = @instance AND parent_path_id IS NULL AND block = @block
                AND state IN (@failed, @cancelled) AND ended_at = @endedAt
            RETURNING id, step, revision - 1
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("instance", instanceId);
        command.Parameters.AddWithValue("block", block);
        command.Parameters.AddWithValue("running", ProcessStarts.Running);
        command.Parameters.AddWithValue("waiting", ProcessStarts.Waiting);
        command.Parameters.AddWithValue("failed", ProcessStarts.Failed);
        command.Parameters.AddWithValue("cancelled", ProcessStarts.Cancelled);
        command.Parameters.AddWithValue("endedAt", endedAt.ToUniversalTime());
        var paths = new List<(Guid, string, long)>();
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            // A pass that goes back to waiting has no step and gets no item: TryStartNextPassAsync starts it.
            if (!reader.IsDBNull(1))
            {
                paths.Add((reader.GetGuid(0), reader.GetString(1), reader.GetInt64(2)));
            }
        }

        return paths;
    }

    /// <summary>
    /// Moves the path <paramref name="pathId"/> that is <c>waiting</c> on <paramref name="step"/> back to <c>running</c> on
    /// <paramref name="next"/>, with the next revision, and returns the revision it waited at. It locks the instance first and
    /// returns <see langword="null"/> unless the instance is <c>waiting</c> on the path's block and the path is <c>waiting</c> on
    /// <paramref name="step"/>, so only the first resume of a path counts. The instance stays <c>waiting</c> on the block. A task
    /// completion passes <paramref name="decided"/>, which replaces the instance's accountable user and deciding task, as
    /// <see cref="ProcessSteps.TryResumeAsync"/> does. A timer, a timeout and an event wake pass the <paramref name="revision"/> the
    /// path waited at, and the path then moves only while it is still at that revision, so the first of them to commit wins.
    /// See <c>docs/reference/process-execution.md#paths</c>.
    /// </summary>
    public static async Task<long?> TryResumeAsync(
        NpgsqlTransaction transaction,
        Guid instanceId,
        Guid pathId,
        string step,
        string next,
        (string UserId, Guid TaskId)? decided,
        long? revision,
        CancellationToken cancellationToken)
    {
        var instance = await LockInstanceAsync(transaction, instanceId, cancellationToken);
        if (instance is not { State: ProcessStarts.Waiting } waiting
            || await LoadAsync(transaction, pathId, cancellationToken) is not { } path
            || path.InstanceId != instanceId
            || !string.Equals(waiting.Step, path.Block, StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        long resumedFrom;
        await using (var command = new NpgsqlCommand(
            """
            UPDATE axis.process_paths
            SET state = @running, step = @next, revision = revision + 1
            WHERE id = @id AND process_instance_id = @instance AND state = @waiting AND step = @step
              AND (@revision IS NULL OR revision = @revision)
            RETURNING revision - 1
            """,
            Connection(transaction),
            transaction))
        {
            command.Parameters.AddWithValue("id", pathId);
            command.Parameters.AddWithValue("instance", instanceId);
            command.Parameters.AddWithValue("step", step);
            command.Parameters.AddWithValue("next", next);
            command.Parameters.AddWithValue("running", ProcessStarts.Running);
            command.Parameters.AddWithValue("waiting", ProcessStarts.Waiting);
            command.Parameters.Add(new NpgsqlParameter("revision", NpgsqlDbType.Bigint) { Value = (object?)revision ?? DBNull.Value });
            if (await command.ExecuteScalarAsync(cancellationToken) is not long resumed)
            {
                return null;
            }

            resumedFrom = resumed;
        }

        if (decided is { } who)
        {
            await using var command = new NpgsqlCommand(
                "UPDATE axis.process_instances SET accountable_user = @user, decision_task = @task WHERE id = @id",
                Connection(transaction),
                transaction);
            command.Parameters.AddWithValue("id", instanceId);
            command.Parameters.AddWithValue("user", who.UserId);
            command.Parameters.AddWithValue("task", who.TaskId);
            await command.ExecuteNonQueryAsync(cancellationToken);
        }

        return resumedFrom;
    }

    /// <summary>
    /// Cancels the live paths <paramref name="pathIds"/> of an instance, see <c>docs/reference/process-execution.md#paths</c>. Each
    /// <c>running</c> or <c>waiting</c> path becomes <c>cancelled</c> with the next revision and its end time, and keeps its step.
    /// Its <c>open</c> tasks become <paramref name="taskState"/>, <c>closed</c> when a block cancels its path and <c>cancelled</c> when
    /// an operator cancels the instance, see <c>docs/reference/process-states.md#task-states</c>. Its <c>pending</c> connector and
    /// package calls become <c>cancelled</c>, its work items are deleted along with the deadline and escalation items of the tasks it
    /// closed and the items of the calls it cancelled, and it gets one history row
    /// <c>{ state: cancelled, block }</c> at the revision it had, on the step it was at. The caller must already hold the lock of
    /// <see cref="ProcessTasks.LockOpenAsync"/>, then the lock of <see cref="LockInstanceAsync"/> and the locks of <see cref="LockBlockAsync"/> or <see cref="LockLiveAsync"/> for these paths.
    /// It returns the paths it cancelled and the ids of the tasks and calls it closed or cancelled, for the audit of the caller.
    /// </summary>
    public static async Task<CancelledPaths> CancelAsync(
        NpgsqlTransaction transaction,
        Guid instanceId,
        IReadOnlyCollection<Guid> pathIds,
        string taskState,
        JsonObject input,
        DateTimeOffset startedAt,
        CancellationToken cancellationToken)
    {
        if (pathIds.Count == 0)
        {
            return new CancelledPaths([], [], []);
        }

        var ids = pathIds.ToArray();
        var cancelled = new List<(Guid Id, string Step, string Block, long Revision)>();
        await using (var command = new NpgsqlCommand(
            """
            UPDATE axis.process_paths
            SET state = @cancelled, revision = revision + 1, ended_at = now()
            WHERE id = ANY(@ids) AND process_instance_id = @instance AND state IN (@running, @waiting)
            RETURNING id, step, block, revision - 1
            """,
            Connection(transaction),
            transaction))
        {
            command.Parameters.AddWithValue("ids", ids);
            command.Parameters.AddWithValue("instance", instanceId);
            command.Parameters.AddWithValue("cancelled", ProcessStarts.Cancelled);
            command.Parameters.AddWithValue("running", ProcessStarts.Running);
            command.Parameters.AddWithValue("waiting", ProcessStarts.Waiting);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                var block = reader.GetString(2);
                cancelled.Add((reader.GetGuid(0), reader.IsDBNull(1) ? block : reader.GetString(1), block, reader.GetInt64(3)));
            }
        }

        if (cancelled.Count == 0)
        {
            return new CancelledPaths([], [], []);
        }

        var cancelledIds = cancelled.Select(path => path.Id).ToArray();
        var taskIds = new List<Guid>();
        await using (var command = new NpgsqlCommand(
            "UPDATE axis.process_tasks SET state = @closed WHERE process_instance_id = @instance AND path_id = ANY(@paths) AND state = @open RETURNING id",
            Connection(transaction),
            transaction))
        {
            command.Parameters.AddWithValue("instance", instanceId);
            command.Parameters.AddWithValue("paths", cancelledIds);
            command.Parameters.AddWithValue("closed", taskState);
            command.Parameters.AddWithValue("open", ProcessTasks.Open);
            await ReadIdsAsync(command, taskIds, cancellationToken);
        }

        var callIds = new List<Guid>();
        foreach (var table in new[] { "axis.connector_calls", "axis.package_calls" })
        {
            await using var command = new NpgsqlCommand(
                $"UPDATE {table} SET state = @cancelled, input = NULL WHERE process_instance_id = @instance AND path_id = ANY(@paths) AND state = @pending RETURNING id",
                Connection(transaction),
                transaction);
            command.Parameters.AddWithValue("instance", instanceId);
            command.Parameters.AddWithValue("paths", cancelledIds);
            command.Parameters.AddWithValue("cancelled", ConnectorCalls.Cancelled);
            command.Parameters.AddWithValue("pending", ConnectorCalls.Pending);
            await ReadIdsAsync(command, callIds, cancellationToken);
        }

        await using (var command = new NpgsqlCommand(
            "DELETE FROM axis.process_work_items WHERE process_instance_id = @instance AND path_id = ANY(@paths)",
            Connection(transaction),
            transaction))
        {
            command.Parameters.AddWithValue("instance", instanceId);
            command.Parameters.AddWithValue("paths", cancelledIds);
            await command.ExecuteNonQueryAsync(cancellationToken);
        }

        if (taskIds.Count > 0)
        {
            // A task's deadline and escalation items name the task and not the path.
            await using var command = new NpgsqlCommand(
                "DELETE FROM axis.process_work_items WHERE task_id = ANY(@tasks)",
                Connection(transaction),
                transaction);
            command.Parameters.AddWithValue("tasks", taskIds.ToArray());
            await command.ExecuteNonQueryAsync(cancellationToken);
        }

        if (callIds.Count > 0)
        {
            // A call's item names the call and not the path.
            await using var command = new NpgsqlCommand(
                "DELETE FROM axis.process_work_items WHERE connector_call_id = ANY(@calls) OR package_call_id = ANY(@calls)",
                Connection(transaction),
                transaction);
            command.Parameters.AddWithValue("calls", callIds.ToArray());
            await command.ExecuteNonQueryAsync(cancellationToken);
        }

        foreach (var (id, step, block, revision) in cancelled)
        {
            await ProcessSteps.InsertHistoryAsync(
                transaction,
                new StepOccurrence(instanceId, step, revision, input, new JsonObject { ["state"] = ProcessStarts.Cancelled, ["block"] = block }, null, null, startedAt, PathId: id),
                cancellationToken);
        }

        return new CancelledPaths(cancelledIds, taskIds, callIds);
    }

    private static async Task ReadIdsAsync(NpgsqlCommand command, List<Guid> ids, CancellationToken cancellationToken)
    {
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            ids.Add(reader.GetGuid(0));
        }
    }

    /// <summary>
    /// Counts the <c>running</c> and <c>waiting</c> paths of an instance, for <c>Worker:MaxPathsAtOnce</c>, see
    /// <c>docs/reference/process-execution.md#paths</c>. It takes no lock: the root path runs a <c>parallel</c> step while the
    /// instance is <c>running</c>, and a path's step runs only while the instance is <c>waiting</c>, so no path changes meanwhile.
    /// </summary>
    public static async Task<long> CountLiveAsync(NpgsqlTransaction transaction, Guid instanceId, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            "SELECT count(*) FROM axis.process_paths WHERE process_instance_id = @instance AND state IN (@running, @waiting)",
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("instance", instanceId);
        command.Parameters.AddWithValue("running", ProcessStarts.Running);
        command.Parameters.AddWithValue("waiting", ProcessStarts.Waiting);
        return (long)(await command.ExecuteScalarAsync(cancellationToken))!;
    }

    /// <summary>
    /// Locks the instance row and reads its state, step and revision, or returns <see langword="null"/> when there is no
    /// instance. This is the lock after the open tasks, see <see cref="ProcessTasks.LockOpenAsync"/>, and before the paths, of a transaction that ends, fails or resumes a path.
    /// </summary>
    public static async Task<(string State, string Step, long Revision)?> LockInstanceAsync(NpgsqlTransaction transaction, Guid instanceId, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            "SELECT state, step, revision FROM axis.process_instances WHERE id = @id FOR UPDATE",
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", instanceId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken) ? (reader.GetString(0), reader.GetString(1), reader.GetInt64(2)) : null;
    }

    /// <summary>
    /// Locks the paths of one block, those with the same parent path, in id order, and returns their ids and states. This is the
    /// last lock of a transaction that ends or fails a path, after <see cref="LockInstanceAsync"/>. A later call in the same
    /// transaction reads the states afresh, with its own writes.
    /// </summary>
    public static async Task<IReadOnlyList<(Guid Id, string State)>> LockBlockAsync(
        NpgsqlTransaction transaction,
        Guid instanceId,
        Guid? parentPathId,
        string block,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            SELECT id, state FROM axis.process_paths
            WHERE process_instance_id = @instance AND parent_path_id IS NOT DISTINCT FROM @parent AND block = @block
            ORDER BY id
            FOR UPDATE
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("instance", instanceId);
        command.Parameters.Add(new NpgsqlParameter("parent", NpgsqlDbType.Uuid) { Value = (object?)parentPathId ?? DBNull.Value });
        command.Parameters.AddWithValue("block", block);
        var paths = new List<(Guid, string)>();
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            paths.Add((reader.GetGuid(0), reader.GetString(1)));
        }

        return paths;
    }

    /// <summary>
    /// Locks the <c>running</c> and <c>waiting</c> paths of an instance, parents before children and then in id order, and returns
    /// their ids. An operator's cancel takes this lock after <see cref="LockInstanceAsync"/> and before the call rows, see
    /// <c>docs/reference/process-operator-commands.md#cancel</c>.
    /// </summary>
    public static async Task<IReadOnlyList<Guid>> LockLiveAsync(NpgsqlTransaction transaction, Guid instanceId, CancellationToken cancellationToken)
    {
        // The depth is read without a lock. The caller holds the instance lock, which every step that adds a path takes first.
        var parents = new Dictionary<Guid, Guid?>();
        await using (var command = new NpgsqlCommand(
            "SELECT id, parent_path_id FROM axis.process_paths WHERE process_instance_id = @instance",
            Connection(transaction),
            transaction))
        {
            command.Parameters.AddWithValue("instance", instanceId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                parents[reader.GetGuid(0)] = reader.IsDBNull(1) ? null : reader.GetGuid(1);
            }
        }

        if (parents.Count == 0)
        {
            return [];
        }

        int Depth(Guid id)
        {
            var depth = 0;
            while (parents.TryGetValue(id, out var parent) && parent is { } up)
            {
                depth++;
                id = up;
            }

            return depth;
        }

        var ordered = parents.Keys.OrderBy(Depth).ThenBy(id => id).ToArray();
        var live = new List<Guid>();
        await using (var command = new NpgsqlCommand(
            """
            SELECT id FROM axis.process_paths
            WHERE id = ANY(@ids) AND state IN (@running, @waiting)
            ORDER BY array_position(@ids, id)
            FOR UPDATE
            """,
            Connection(transaction),
            transaction))
        {
            command.Parameters.AddWithValue("ids", ordered);
            command.Parameters.AddWithValue("running", ProcessStarts.Running);
            command.Parameters.AddWithValue("waiting", ProcessStarts.Waiting);
            await ReadIdsAsync(command, live, cancellationToken);
        }

        return live;
    }

    private static NpgsqlConnection Connection(NpgsqlTransaction transaction) =>
        transaction.Connection ?? throw new ArgumentException("The transaction is completed.", nameof(transaction));
}

/// <summary>
/// A path as a step loads it: the block and branch that started it, its state, its step and its revision, and for a pass of a
/// <c>repeat</c> block its number and its item's id.
/// </summary>
internal sealed record LoadedPath(
    Guid Id,
    Guid InstanceId,
    Guid? ParentPathId,
    string Block,
    string? Branch,
    string State,
    string? Step,
    long Revision,
    int? Pass = null,
    Guid? Item = null);

/// <summary>The paths <see cref="ProcessPaths.CancelAsync"/> cancelled, and the tasks it closed and the calls it cancelled.</summary>
internal sealed record CancelledPaths(IReadOnlyList<Guid> PathIds, IReadOnlyList<Guid> TaskIds, IReadOnlyList<Guid> CallIds);
