using Npgsql;

namespace Axis.Processes.Instances;

/// <summary>
/// Reads the connector calls and package calls of a process instance, with their attempts and
/// lookups, over a connection to a tenant database. The trace id of an attempt is never read.
/// </summary>
public static class CallQueries
{
    /// <summary>
    /// Reads the connector calls and package calls of the instance <paramref name="instanceId"/>,
    /// oldest first, then by id, each with its attempts and lookups ordered by start time and then by id.
    /// </summary>
    public static async Task<IReadOnlyList<ProcessCallDetail>> ListByInstanceAsync(
        NpgsqlConnection connection,
        Guid instanceId,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(connection);

        var calls = new List<ProcessCallDetail>();
        await using (var command = new NpgsqlCommand(
            """
            SELECT id, 'connector' AS kind, step, connector AS name, NULL::text AS version, operation, state, input::text, NULL::boolean AS idempotent, created_at,
                   request::text AS request, NULL::text AS returned, path_id, pass
            FROM axis.connector_calls WHERE process_instance_id = @id
            UNION ALL
            SELECT id, 'package' AS kind, step, package AS name, version, operation, state, input::text, idempotent, created_at,
                   NULL::text, returned::text, path_id, pass
            FROM axis.package_calls WHERE process_instance_id = @id
            ORDER BY created_at, id
            """,
            connection))
        {
            command.Parameters.AddWithValue("id", instanceId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                calls.Add(new ProcessCallDetail
                {
                    Id = reader.GetGuid(0),
                    Kind = reader.GetString(1),
                    Step = reader.GetString(2),
                    Name = reader.GetString(3),
                    Version = reader.IsDBNull(4) ? null : reader.GetString(4),
                    Operation = reader.GetString(5),
                    State = reader.GetString(6),
                    Input = reader.IsDBNull(7) ? null : reader.GetString(7),
                    Idempotent = reader.IsDBNull(8) ? null : reader.GetBoolean(8),
                    CreatedAt = reader.GetFieldValue<DateTimeOffset>(9),
                    Request = reader.IsDBNull(10) ? null : reader.GetString(10),
                    Returned = reader.IsDBNull(11) ? null : reader.GetString(11),
                    PathId = reader.IsDBNull(12) ? null : reader.GetGuid(12),
                    Pass = reader.IsDBNull(13) ? null : reader.GetInt32(13),
                });
            }
        }

        if (calls.Count == 0)
        {
            return calls;
        }

        var attempts = new Dictionary<Guid, List<ProcessCallAttemptDetail>>();
        await using (var command = new NpgsqlCommand(
            """
            SELECT call_id, kind, number, started_at, finished_at, outcome, http_status, error, trace_id, response::text, problem::text
            FROM axis.process_call_attempts WHERE call_id = ANY(@ids)
            ORDER BY started_at, id
            """,
            connection))
        {
            command.Parameters.AddWithValue("ids", calls.Select(call => call.Id).ToArray());
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                var callId = reader.GetGuid(0);
                if (!attempts.TryGetValue(callId, out var list))
                {
                    attempts[callId] = list = [];
                }

                list.Add(new ProcessCallAttemptDetail
                {
                    Kind = reader.GetString(1),
                    Number = reader.GetInt32(2),
                    StartedAt = reader.GetFieldValue<DateTimeOffset>(3),
                    FinishedAt = reader.GetFieldValue<DateTimeOffset>(4),
                    Outcome = reader.GetString(5),
                    HttpStatus = reader.IsDBNull(6) ? null : reader.GetInt32(6),
                    Error = reader.IsDBNull(7) ? null : reader.GetString(7),
                    TraceId = reader.IsDBNull(8) ? null : reader.GetString(8),
                    Response = reader.IsDBNull(9) ? null : reader.GetString(9),
                    Problem = reader.IsDBNull(10) ? null : reader.GetString(10),
                });
            }
        }

        foreach (var call in calls)
        {
            call.Attempts = attempts.GetValueOrDefault(call.Id) ?? [];
        }

        return calls;
    }
}

/// <summary>
/// A connector call or package call of an instance. <see cref="Name"/> is the connector of a
/// connector call and the package of a package call, which also has a <see cref="Version"/>.
/// <see cref="Input"/> is the stored evaluated input as JSON text, or null when none is stored.
/// <see cref="Request"/> and <see cref="Returned"/> are the values the call keeps, as JSON text.
/// </summary>
public sealed class ProcessCallDetail
{
    public required Guid Id { get; init; }

    /// <summary><c>connector</c> or <c>package</c>.</summary>
    public required string Kind { get; init; }

    public required string Step { get; init; }

    public required string Name { get; init; }

    /// <summary>The connector's declared name for a connector call, or null.</summary>
    public string? Connector => Kind == "connector" ? Name : null;

    /// <summary>The package id for a package call, or null.</summary>
    public string? Package => Kind == "package" ? Name : null;

    public string? Version { get; init; }

    public required string Operation { get; init; }

    public required string State { get; init; }

    public string? Input { get; init; }

    /// <summary>Whether a package call's operation is idempotent, as stored when the call was staged, or null for a connector call.</summary>
    public bool? Idempotent { get; init; }

    public required DateTimeOffset CreatedAt { get; init; }

    /// <summary>The request the last attempt that sent one made, as JSON text, or null for a package call and before a send.</summary>
    public string? Request { get; init; }

    /// <summary>The values a package call's operation returned, as JSON text, or null for a connector call and before it succeeds.</summary>
    public string? Returned { get; init; }

    /// <summary>The path the call belongs to, or null for the root path, see <c>docs/reference/process-tables.md#paths</c>.</summary>
    public Guid? PathId { get; init; }

    /// <summary>The <c>pass</c> of that path, or null when the path is not a pass.</summary>
    public int? Pass { get; init; }

    /// <summary>The attempts and lookups, ordered by start time and then by id.</summary>
    public IReadOnlyList<ProcessCallAttemptDetail> Attempts { get; set; } = [];
}

/// <summary>An attempt or a reconciliation lookup of a call.</summary>
public sealed class ProcessCallAttemptDetail
{
    /// <summary><c>attempt</c> or <c>lookup</c>.</summary>
    public required string Kind { get; init; }

    public required int Number { get; init; }

    public required DateTimeOffset StartedAt { get; init; }

    public required DateTimeOffset FinishedAt { get; init; }

    public required string Outcome { get; init; }

    public int? HttpStatus { get; init; }

    public string? Error { get; init; }

    /// <summary>The trace id of the run that wrote the row, or null when the row stored none.</summary>
    public string? TraceId { get; init; }

    /// <summary>The response the outside system answered, as JSON text, or null for a lookup, a package call and an attempt that got no answer.</summary>
    public string? Response { get; init; }

    /// <summary>The error as a code with its values, as JSON text, or null when the row has no code.</summary>
    public string? Problem { get; init; }
}
