using Npgsql;
using NpgsqlTypes;

namespace Axis.Processes.Instances;

/// <summary>
/// Reads and writes the rows of <c>axis.process_paths</c>: the paths that a <c>parallel</c> block starts, see
/// <c>docs/reference/process-execution.md#paths</c>. The root path has no row, since the instance is its own root path.
/// Every change of a path is guarded by the revision the step loaded, so a step that lost a race writes nothing.
/// </summary>
/// <remarks>
/// Lock order: a transaction that ends or fails a path locks the instance row first with <see cref="LockInstanceAsync"/>,
/// then the paths of the block with <see cref="LockBlockAsync"/>, in id order, and only then writes. Two paths that end at
/// once queue on the instance row, so exactly one of them sees every branch ended.
/// </remarks>
internal static class ProcessPaths
{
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

    /// <summary>Reads the path <paramref name="pathId"/>, or <see langword="null"/> when there is none.</summary>
    public static async Task<LoadedPath?> LoadAsync(NpgsqlTransaction transaction, Guid pathId, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            "SELECT process_instance_id, parent_path_id, block, branch, state, step, revision FROM axis.process_paths WHERE id = @id",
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
            reader.GetInt64(6));
    }

    /// <summary>
    /// Moves a <c>running</c> path at <paramref name="revision"/> to <paramref name="state"/> and <paramref name="step"/>, with
    /// the next revision. An end state also sets its end time. Returns <see langword="false"/> when the path changed since.
    /// </summary>
    public static async Task<bool> TryAdvanceAsync(
        NpgsqlTransaction transaction,
        Guid pathId,
        long revision,
        string state,
        string? step,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            UPDATE axis.process_paths
            SET state = @state, step = @step, revision = revision + 1,
                ended_at = CASE WHEN @state IN (@completed, @failed, @cancelled) THEN now() END
            WHERE id = @id AND revision = @revision AND state = @running
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", pathId);
        command.Parameters.AddWithValue("revision", revision);
        command.Parameters.AddWithValue("state", state);
        command.Parameters.Add(new NpgsqlParameter("step", NpgsqlDbType.Text) { Value = (object?)step ?? DBNull.Value });
        command.Parameters.AddWithValue("completed", ProcessStarts.Completed);
        command.Parameters.AddWithValue("failed", ProcessStarts.Failed);
        command.Parameters.AddWithValue("cancelled", ProcessStarts.Cancelled);
        command.Parameters.AddWithValue("running", ProcessStarts.Running);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    /// <summary>
    /// Marks a <c>running</c> path at <paramref name="revision"/> <c>failed</c>, with the next revision and its end time.
    /// It keeps the path's step, which is the step that failed. Returns <see langword="false"/> when the path changed since.
    /// </summary>
    public static async Task<bool> TryFailAsync(NpgsqlTransaction transaction, Guid pathId, long revision, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            UPDATE axis.process_paths
            SET state = @failed, revision = revision + 1, ended_at = now()
            WHERE id = @id AND revision = @revision AND state = @running
            """,
            Connection(transaction),
            transaction);
        command.Parameters.AddWithValue("id", pathId);
        command.Parameters.AddWithValue("revision", revision);
        command.Parameters.AddWithValue("failed", ProcessStarts.Failed);
        command.Parameters.AddWithValue("running", ProcessStarts.Running);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    /// <summary>
    /// Locks the instance row and reads its state, step and revision, or returns <see langword="null"/> when there is no
    /// instance. This is the first lock of a transaction that ends or fails a path.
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
    /// second lock of a transaction that ends or fails a path, after <see cref="LockInstanceAsync"/>. A later call in the same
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

    private static NpgsqlConnection Connection(NpgsqlTransaction transaction) =>
        transaction.Connection ?? throw new ArgumentException("The transaction is completed.", nameof(transaction));
}

/// <summary>A path as a step loads it: the block and branch that started it, its state, its step and its revision.</summary>
internal sealed record LoadedPath(Guid Id, Guid InstanceId, Guid? ParentPathId, string Block, string? Branch, string State, string? Step, long Revision);
