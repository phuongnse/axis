using Axis.Configuration.Storage;
using Axis.Data.Engine;
using Axis.Data.Storage;
using Npgsql;

namespace Axis.Server.Studio;

/// <summary>
/// Stops each open authoring request of a disabled person, see <c>docs/reference/authoring-requests.md#states</c>. The disable route calls it, because the agent host has
/// no access to the realm and never claims a request that waits for its author. Each request that has an engine state document and has not ended gets the engine's
/// <c>stopped</c> event with the outcome <c>authorDisabled</c>, and ends <c>failed</c> with one step of that outcome and no refresh token. The same commit frees the request's
/// claim, so a running session finds its lease gone at the next renewal and makes no more model calls. A request that ended is not touched, and neither is one with no
/// state document, which only the engine may move, see <c>docs/reference/authoring-request-engine.md#moving-open-requests</c>.
/// </summary>
internal static class DisabledAuthorRequests
{
    internal const string Outcome = "authorDisabled";

    private const string Text = "Its author was disabled.";

    // A live turn can raise a request's revision between the read and the commit, and the publisher can accept a ready request in the same window.
    private const int MaxTries = 3;

    private const string Columns =
        """
        a.id, a.state, a.engine_state::text, a.engine_revision, a.auto_accept,
        coalesce((SELECT s.auto_accept FROM axis.application_settings s WHERE s.application_id = a.application_id), false)
        """;

    private sealed record Open(Guid Id, string State, string Document, long Revision, bool AsksAutoAccept, bool ApplicationAllowsAutoAccept);

    /// <summary>Stops the open requests of the author, oldest first, and returns how many it stopped.</summary>
    /// <exception cref="EngineCallException">The engine failed or refused an event.</exception>
    /// <exception cref="InvalidOperationException">A request's revision kept moving for <see cref="MaxTries"/> tries.</exception>
    /// <exception cref="ArgumentException">The engine's answer cannot be stored.</exception>
    public static async Task<int> StopAsync(
        NpgsqlConnection connection, EngineClient engine, EngineSettings settings, TimeProvider time, string author, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(connection);
        ArgumentNullException.ThrowIfNull(engine);
        ArgumentNullException.ThrowIfNull(settings);
        ArgumentNullException.ThrowIfNull(time);
        ArgumentException.ThrowIfNullOrEmpty(author);

        var stopped = 0;
        foreach (var request in await ListAsync(connection, author, cancellationToken))
        {
            if (await StopOneAsync(connection, engine, settings, time, request, cancellationToken))
            {
                stopped++;
            }
        }

        return stopped;
    }

    private static async Task<IReadOnlyList<Open>> ListAsync(NpgsqlConnection connection, string author, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            $"""
            SELECT {Columns}
            FROM axis.authoring_requests a
            WHERE a.author = @author AND a.engine_state IS NOT NULL AND a.state <> ALL(@ended)
            ORDER BY a.sent_at, a.id
            """,
            connection);
        command.Parameters.AddWithValue("author", author);
        command.Parameters.AddWithValue("ended", AuthoringRequest.States.Where(EngineRequestState.Ends).ToArray());
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var requests = new List<Open>();
        while (await reader.ReadAsync(cancellationToken))
        {
            requests.Add(Read(reader));
        }

        return requests;
    }

    // The request as it is now, or null when it is gone, ended or has no document.
    private static async Task<Open?> ReadAsync(NpgsqlConnection connection, Guid id, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            $"SELECT {Columns} FROM axis.authoring_requests a WHERE a.id = @id AND a.engine_state IS NOT NULL",
            connection);
        command.Parameters.AddWithValue("id", id);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken) && Read(reader) is { } open && !EngineRequestState.Ends(open.State) ? open : null;
    }

    private static Open Read(NpgsqlDataReader reader) =>
        new(reader.GetGuid(0), reader.GetString(1), reader.GetString(2), reader.GetInt64(3), reader.GetBoolean(4), reader.GetBoolean(5));

    private static async Task<bool> StopOneAsync(
        NpgsqlConnection connection, EngineClient engine, EngineSettings settings, TimeProvider time, Open request, CancellationToken cancellationToken)
    {
        for (var attempt = 1; ; attempt++)
        {
            var next = await StudioAuthoringRequestEngine.StopAsync(
                engine, settings, time, request.Id, Outcome, Text, request.Document, request.ApplicationAllowsAutoAccept, request.AsksAutoAccept, cancellationToken);

            await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
            // The row lock keeps a turn or the publisher from ending the request between the check of its state and the commit.
            string? locked;
            await using (var lockRow = new NpgsqlCommand("SELECT state FROM axis.authoring_requests WHERE id = @id FOR UPDATE", connection, transaction))
            {
                lockRow.Parameters.AddWithValue("id", request.Id);
                locked = await lockRow.ExecuteScalarAsync(cancellationToken) as string;
            }

            if (locked is null || EngineRequestState.Ends(locked))
            {
                await transaction.RollbackAsync(cancellationToken);
                return false;
            }

            if (await AuthoringRequestEngineCommits.CommitAsync(
                connection, transaction, request.Id, request.Revision, next, [new EngineStepRow(KindOf(locked), Outcome)], cancellationToken: cancellationToken))
            {
                await using var free = new NpgsqlCommand(
                    "UPDATE axis.authoring_requests SET claimed_by = NULL, claimed_until = NULL WHERE id = @id", connection, transaction);
                free.Parameters.AddWithValue("id", request.Id);
                await free.ExecuteNonQueryAsync(cancellationToken);
                await transaction.CommitAsync(cancellationToken);
                return true;
            }

            await transaction.RollbackAsync(cancellationToken);
            if (attempt >= MaxTries)
            {
                throw new InvalidOperationException($"The revision of authoring request {request.Id} moved on in each of {MaxTries} tries.");
            }

            if (await ReadAsync(connection, request.Id, cancellationToken) is not { } current)
            {
                return false;
            }

            request = current;
        }
    }

    // The kind of the step that the request's state would run next, see docs/reference/authoring-requests.md#steps.
    private static string KindOf(string state) => state switch
    {
        "planning" or "awaitingApproval" => "plan",
        "fixing" => "fix",
        "checking" => "check",
        "reviewing" => "review",
        "ready" => "accept",
        _ => "work",
    };
}
