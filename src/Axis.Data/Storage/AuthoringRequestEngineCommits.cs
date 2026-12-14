using System.Text;
using System.Text.Json;
using Axis.Configuration.Releases;
using Axis.Data.Engine;
using Npgsql;
using NpgsqlTypes;

namespace Axis.Data.Storage;

/// <summary>
/// A step row that <see cref="AuthoringRequestEngineCommits.CommitAsync"/> inserts with the engine's answer, see <c>docs/reference/authoring-requests.md#steps</c>.
/// <paramref name="Messages"/>, <paramref name="Checks"/> and <paramref name="Resource"/> are JSON text, stored as <c>jsonb</c>, or <see langword="null"/>. A step with
/// <paramref name="Finished"/> <see langword="false"/> has no <c>finished_at</c>, like a step that is still running. <paramref name="Model"/> is the model of a step the
/// agent host ran with a model, or <see langword="null"/>, see <c>docs/reference/authoring-requests.md#routes</c>.
/// </summary>
public sealed record EngineStepRow(
    string Kind,
    string? Outcome = null,
    string? InputSummary = null,
    long Tokens = 0,
    string? Messages = null,
    string? Checks = null,
    string? Resource = null,
    bool Finished = true,
    string? Model = null);

/// <summary>
/// The one commit of an engine answer, which the agent host's store and the server's routes share, see
/// <c>docs/reference/authoring-request-engine.md#the-state-document</c>. Every method takes the caller's connection and, where it writes, the caller's
/// transaction, and never commits or rolls back: the caller owns the transaction, so it can commit an answer together with its audit record.
/// </summary>
public static class AuthoringRequestEngineCommits
{
    /// <summary>The most bytes of an engine state document, as sorted, compact UTF-8 JSON, see <c>docs/reference/authoring-request-engine.md#the-state-document</c>.</summary>
    public const int MaxStateBytes = 48_000;

    /// <summary>
    /// Commits an engine answer in the caller's transaction, see <c>docs/reference/authoring-request-engine.md#the-state-document</c>: it stores the document as sorted,
    /// compact JSON and raises the revision by one, only when the revision is still <paramref name="expectedRevision"/>. It writes the request's <c>state</c>,
    /// <c>round</c> and <c>tokens</c> columns from the document and inserts the step rows in order. The <c>state</c> is the document's <c>state</c> as
    /// <c>docs/reference/authoring-request-engine.md#states</c> maps it, the <c>round</c> its <c>rounds.started</c> and the <c>tokens</c> the sum of its
    /// <c>used.tokens</c> <c>input</c>, <c>cached</c> and <c>output</c>. A commit that leaves the request in <c>accepted</c>, <c>noChange</c>, <c>dropped</c> or
    /// <c>failed</c> also sets <c>finished_at</c>, when it has none, and erases the refresh token. The revision fences the commit, not <c>claimed_by</c>, so the claim
    /// stays as it is. A request that is <c>accepted</c> stays so, whatever the document says: the publisher moved it, and no step moves an <c>accepted</c> request, see
    /// <c>docs/reference/authoring-requests.md#accepting</c>. Its document still changes, which is how the turn settles it, and its <c>finished_at</c> and erased refresh token
    /// stay. The commit of a split request, one that has part rows, derives its <c>state</c> from them and not from the document, see <see cref="EngineRequestState.SplitStateOf"/>:
    /// <c>working</c> while a part has not ended, then <c>accepted</c>, <c>noChange</c> or <c>dropped</c>, with <c>finished_at</c> and the erased token that an end brings. A commit that gives a <paramref name="plan"/> and a <paramref name="title"/>, the answer of a plan session, writes them in the same statement, and
    /// any other commit leaves the stored ones as they are. It answers <c>false</c> and writes no step row, plan or title when the revision moved on or there is no such
    /// request. The commit that moves the request also stores the author's notice of the move, see
    /// <c>docs/reference/notifications.md#tenant-notices</c>: <see cref="AuthoringRequestNotices.Of"/> chooses it from the engine state before and after, and it
    /// rolls back with the commit. The transaction is neither committed nor rolled back, so the caller commits on <c>true</c> and rolls back on <c>false</c>.
    /// </summary>
    /// <param name="steps">The step rows to insert after the existing ones, in this order.</param>
    /// <param name="plan">The request's plan as JSON text, stored as <c>jsonb</c>, or <see langword="null"/> to leave the plan as it is.</param>
    /// <param name="title">The request's title, or <see langword="null"/> to leave the title as it is.</param>
    /// <exception cref="ArgumentException">The document is not valid JSON, is over <see cref="MaxStateBytes"/> bytes, or has no <c>state</c> that the engine knows, no
    /// <c>rounds.started</c> or no <c>used.tokens</c> number. The database is not touched.</exception>
    public static async Task<bool> CommitAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        Guid requestId,
        long expectedRevision,
        string document,
        IReadOnlyList<EngineStepRow> steps,
        string? plan = null,
        string? title = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(connection);
        ArgumentNullException.ThrowIfNull(transaction);
        ArgumentOutOfRangeException.ThrowIfNegative(expectedRevision);
        ArgumentNullException.ThrowIfNull(steps);

        var canonical = Canonical(document);
        var derived = DeriveColumns(canonical);

        // The row is locked from here to the end of the transaction, so the move that the notice names is the one that this commit writes.
        var before = await ReadBeforeAsync(connection, transaction, requestId, expectedRevision, cancellationToken);

        // A split request takes its state from its parts, whatever its document says, see SplitStateOf. The approve route commits the split request before it inserts the
        // parts, so that commit finds none and stores the state of the document.
        if (before is not null && await ReadPartStatesAsync(connection, transaction, requestId, cancellationToken) is { Count: > 0 } parts)
        {
            var split = EngineRequestState.SplitStateOf(parts);
            derived = derived with { State = split, Ends = EngineRequestState.Ends(split) };
        }

        if (before is null
            || !await WriteAsync(connection, transaction, requestId, expectedRevision, canonical, derived, plan, title, cancellationToken))
        {
            return false;
        }

        foreach (var step in steps)
        {
            await InsertStepAsync(connection, transaction, requestId, step, cancellationToken);
        }

        // A request with no application name stores no notice, because the notice could not name its application.
        if (before.Value.ApplicationName is { } applicationName
            && AuthoringRequestNotices.Of(before.Value.State, before.Value.EngineState, derived.EngineState, derived.State) is { } notice)
        {
            await AuthoringRequestNotices.InsertAsync(transaction, notice, requestId, before.Value.Author, applicationName, cancellationToken);
        }

        return true;
    }

    /// <summary>
    /// The document as sorted, compact JSON. Its size counts as RFC 8785 text in UTF-8, whatever its formatting, see
    /// <c>docs/reference/authoring-request-engine.md#the-state-document</c>.
    /// </summary>
    /// <exception cref="ArgumentException">The document is not valid JSON, or is over <see cref="MaxStateBytes"/> bytes.</exception>
    public static string Canonical(string document)
    {
        ArgumentNullException.ThrowIfNull(document);

        string canonical;
        try
        {
            using var parsed = JsonDocument.Parse(document);
            canonical = JsonCanonicalizer.Canonicalize(parsed.RootElement);
        }
        catch (JsonException exception)
        {
            throw new ArgumentException("The engine state document is not valid JSON.", nameof(document), exception);
        }

        var bytes = Encoding.UTF8.GetByteCount(canonical);
        if (bytes > MaxStateBytes)
        {
            throw new ArgumentException($"The engine state document is {bytes} bytes as sorted, compact UTF-8 JSON, over the limit of {MaxStateBytes} bytes.", nameof(document));
        }

        return canonical;
    }

    /// <summary>
    /// The one write of a canonical document, which the store's write, the move of an open request and <see cref="CommitAsync"/> share. Only the commit passes the
    /// derived columns, which it writes in the same statement, so the document and its columns never differ. It answers <c>false</c> and writes nothing when the
    /// revision moved on or there is no such request.
    /// </summary>
    public static async Task<bool> WriteAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction? transaction,
        Guid requestId,
        long expectedRevision,
        string canonical,
        CancellationToken cancellationToken)
        => await WriteAsync(connection, transaction, requestId, expectedRevision, canonical, derived: null, plan: null, title: null, cancellationToken);

    /// <summary>The one insert of a step row, which the start of a step and <see cref="CommitAsync"/> share. The ordinal follows the request's last one.</summary>
    /// <returns>The id of the new step.</returns>
    public static async Task<Guid> InsertStepAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, Guid requestId, EngineStepRow row, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(row);
        ArgumentOutOfRangeException.ThrowIfNegative(row.Tokens);

        var stepId = Guid.CreateVersion7();
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO axis.authoring_request_steps (id, request_id, ordinal, kind, input_summary, outcome, tokens, messages, checks, resource, model, started_at, finished_at)
            SELECT @step, @id, coalesce(max(ordinal), 0) + 1, @kind, @input, @outcome, @tokens, @messages, @checks, @resource, @model, now(), CASE WHEN @finished THEN now() END
            FROM axis.authoring_request_steps WHERE request_id = @id
            """,
            connection,
            transaction);
        command.Parameters.AddWithValue("step", stepId);
        command.Parameters.AddWithValue("id", requestId);
        command.Parameters.AddWithValue("kind", row.Kind);
        command.Parameters.Add(new NpgsqlParameter("input", NpgsqlDbType.Text) { Value = (object?)row.InputSummary ?? DBNull.Value });
        command.Parameters.Add(new NpgsqlParameter("outcome", NpgsqlDbType.Text) { Value = (object?)row.Outcome ?? DBNull.Value });
        command.Parameters.AddWithValue("tokens", row.Tokens);
        command.Parameters.Add(new NpgsqlParameter("messages", NpgsqlDbType.Jsonb) { Value = (object?)row.Messages ?? DBNull.Value });
        command.Parameters.Add(new NpgsqlParameter("checks", NpgsqlDbType.Jsonb) { Value = (object?)row.Checks ?? DBNull.Value });
        command.Parameters.Add(new NpgsqlParameter("resource", NpgsqlDbType.Jsonb) { Value = (object?)row.Resource ?? DBNull.Value });
        command.Parameters.Add(new NpgsqlParameter("model", NpgsqlDbType.Text) { Value = (object?)row.Model ?? DBNull.Value });
        command.Parameters.AddWithValue("finished", row.Finished);
        await command.ExecuteNonQueryAsync(cancellationToken);
        return stepId;
    }

    // The columns that a commit derives from the document, see docs/reference/authoring-request-engine.md#the-state-document. The tokens are those of the three counts
    // that the move of an open request writes the request's tokens into, so reading them back gives the request's tokens.
    private static DerivedColumns DeriveColumns(string document)
    {
        using var parsed = JsonDocument.Parse(document);
        var root = parsed.RootElement;
        var state = EngineRequestState.RequestStateOf(root);
        var name = root.GetProperty("state");
        var started = Property(root, "rounds", "started");
        if (!started.TryGetInt32(out var round) || round < 0)
        {
            throw new ArgumentException("The engine state document's 'rounds.started' is not a whole number of 0 or more.", nameof(document));
        }

        long tokens = 0;
        foreach (var kind in new[] { "input", "cached", "output" })
        {
            if (!Property(root, "used", "tokens", kind).TryGetInt64(out var count) || count < 0)
            {
                throw new ArgumentException($"The engine state document's 'used.tokens.{kind}' is not a whole number of 0 or more.", nameof(document));
            }

            tokens = checked(tokens + count);
        }

        return new DerivedColumns(state, round, tokens, EngineRequestState.Ends(state), name.GetString()!);
    }

    // The columns that the notice of a move reads before the commit writes. The row is locked, so no other write moves it before this commit does.
    private static async Task<StateBefore?> ReadBeforeAsync(
        NpgsqlConnection connection, NpgsqlTransaction transaction, Guid requestId, long expectedRevision, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            "SELECT state, engine_state->>'state', author, application_name FROM axis.authoring_requests WHERE id = @id AND engine_revision = @expected FOR UPDATE",
            connection,
            transaction);
        command.Parameters.AddWithValue("id", requestId);
        command.Parameters.AddWithValue("expected", expectedRevision);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return new StateBefore(
            reader.GetString(0),
            await reader.IsDBNullAsync(1, cancellationToken) ? null : reader.GetString(1),
            reader.GetString(2),
            await reader.IsDBNullAsync(3, cancellationToken) ? null : reader.GetString(3));
    }

    // The states of the parts of a request, or none when it has no part.
    private static async Task<List<string>> ReadPartStatesAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, Guid requestId, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand("SELECT state FROM axis.authoring_requests WHERE part_of = @id", connection, transaction);
        command.Parameters.AddWithValue("id", requestId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var states = new List<string>();
        while (await reader.ReadAsync(cancellationToken))
        {
            states.Add(reader.GetString(0));
        }

        return states;
    }

    private static JsonElement Property(JsonElement document, params string[] path)
    {
        var current = document;
        foreach (var name in path)
        {
            if (current.ValueKind != JsonValueKind.Object || !current.TryGetProperty(name, out current))
            {
                throw new ArgumentException($"The engine state document has no '{string.Join('.', path)}'.", nameof(document));
            }
        }

        return current.ValueKind == JsonValueKind.Number
            ? current
            : throw new ArgumentException($"The engine state document's '{string.Join('.', path)}' is not a number.", nameof(document));
    }

    private readonly record struct DerivedColumns(string State, int Round, long Tokens, bool Ends, string EngineState);

    private readonly record struct StateBefore(string State, string? EngineState, string Author, string? ApplicationName);

    private static async Task<bool> WriteAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction? transaction,
        Guid requestId,
        long expectedRevision,
        string canonical,
        DerivedColumns? derived,
        string? plan,
        string? title,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            derived is null
                ? "UPDATE axis.authoring_requests SET engine_state = @doc, engine_revision = engine_revision + 1 WHERE id = @id AND engine_revision = @expected"
                : """
                  UPDATE axis.authoring_requests
                  SET engine_state = @doc,
                      engine_revision = engine_revision + 1,
                      state = CASE WHEN state = 'accepted' THEN state ELSE @state END,
                      round = @round,
                      tokens = @tokens,
                      finished_at = CASE WHEN @ends THEN coalesce(finished_at, now()) ELSE finished_at END,
                      refresh_token = CASE WHEN @ends THEN NULL ELSE refresh_token END,
                      plan = coalesce(@plan, plan),
                      title = coalesce(@title, title)
                  WHERE id = @id AND engine_revision = @expected
                  """,
            connection,
            transaction);
        command.Parameters.Add(new NpgsqlParameter("doc", NpgsqlDbType.Jsonb) { Value = canonical });
        command.Parameters.AddWithValue("id", requestId);
        command.Parameters.AddWithValue("expected", expectedRevision);
        if (derived is { } columns)
        {
            command.Parameters.AddWithValue("state", columns.State);
            command.Parameters.AddWithValue("round", columns.Round);
            command.Parameters.AddWithValue("tokens", columns.Tokens);
            command.Parameters.AddWithValue("ends", columns.Ends);
            command.Parameters.Add(new NpgsqlParameter("plan", NpgsqlDbType.Jsonb) { Value = (object?)plan ?? DBNull.Value });
            command.Parameters.Add(new NpgsqlParameter("title", NpgsqlDbType.Text) { Value = (object?)title ?? DBNull.Value });
        }

        return await command.ExecuteNonQueryAsync(cancellationToken) > 0;
    }
}
