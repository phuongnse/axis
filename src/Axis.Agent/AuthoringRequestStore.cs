using System.Collections.Concurrent;
using System.Text;
using System.Text.Json;
using Axis.Configuration.Storage;
using Axis.Data.Engine;
using Axis.Data.Records;
using Axis.Data.Storage;
using Axis.Tenancy;
using Npgsql;

namespace Axis.Agent;

/// <summary>
/// A request as the engine turn claims it: the application it is about, its text, its current plan as JSON and its binding, the
/// comments of every change of plan, oldest first, the draft the request works in, once the work session has made it, the <c>checks</c> of its newest
/// <c>check</c> step as JSON, once a check has stored them, the tokens its steps have used, when the time limit starts, its <c>round</c>, the
/// findings of its newest <c>review</c> step after that check, if the review had any, and the comments of every <c>changeRequest</c> step, oldest first.
/// <c>Author</c> is the id of the person who sent the request, whose own AI connection runs its sessions, see <c>docs/reference/model-bindings.md#a-persons-own-key</c>.
/// The time limit starts at the later of the approval of the plan and the newest change request or retry, see <c>docs/reference/authoring-requests.md#budgets</c>.
/// </summary>
public sealed record AuthoringRequestToWork(
    Guid Id,
    string State,
    DateTimeOffset SentAt,
    Guid ApplicationId,
    string Text,
    string? Plan,
    string? Binding,
    IReadOnlyList<string> PlanChanges,
    Guid? DraftId,
    string? LatestChecks,
    long Tokens,
    DateTimeOffset? TimeLimitFrom,
    int Round = 0,
    string? LatestFindings = null,
    IReadOnlyList<string>? ChangeRequests = null,
    string? Author = null);

/// <summary>
/// A request's engine state document, as JSON text, or <see langword="null"/> when none is stored, with the revision it was read at. The revision is 0
/// until a document is stored, see <c>docs/reference/authoring-request-engine.md#the-state-document</c>.
/// </summary>
public sealed record AuthoringRequestEngineState(string? Document, long Revision);

/// <summary>
/// An open request that has no engine state document yet, with what the document is built from: its state, its draft, its plan as JSON, its <c>round</c>, its
/// <c>tokens</c>, whether it asked for auto-accept, and how many of its <c>accept</c> steps ended in <c>conflict</c>, see
/// <c>docs/reference/authoring-request-engine.md#moving-open-requests</c>.
/// </summary>
public sealed record AuthoringRequestToMove(Guid Id, string State, Guid? DraftId, string? Plan, int Round, long Tokens, bool AutoAccept, int AcceptConflicts);

/// <summary>
/// An open request that has an engine state document and no live claim, as the engine turn lists it: its document as JSON text and the revision it was read at, see
/// <c>docs/reference/authoring-request-engine.md#events</c>.
/// </summary>
public sealed record AuthoringRequestOnEngine(Guid Id, string Document, long Revision);

/// <summary>
/// An <c>accepted</c> request whose engine state document has not ended and that has no live claim, with its author: the publisher accepted it and the engine turn settles its
/// document, see <c>docs/reference/authoring-request-engine.md#events</c>.
/// </summary>
public sealed record AuthoringRequestToSettle(Guid Id, string Author);

/// <summary>
/// A part of a split request that ended (<c>accepted</c>, <c>noChange</c> or <c>dropped</c>) and that its split request's document has not recorded, with the split request's
/// document and the revision it was read at, and the two auto-accept settings that the engine's policies need, see <c>docs/reference/authoring-request-engine.md#events</c>.
/// </summary>
public sealed record AuthoringRequestEndedPart(Guid Id, string Outcome, Guid SplitId, string SplitDocument, long SplitRevision, bool ApplicationAllowsAutoAccept, bool SplitAsksAutoAccept);

/// <summary>
/// A part that has not ended and whose document still holds a wait for a part that ended, with its document and the revision it was read at, the two auto-accept settings that the
/// engine's policies need, and the part that ended with how it ended, see <c>docs/reference/authoring-request-engine.md#events</c>.
/// </summary>
public sealed record AuthoringRequestWaitingPart(Guid Id, string Document, long Revision, bool ApplicationAllowsAutoAccept, bool RequestAsksAutoAccept, Guid Blocker, string BlockerOutcome);

/// <summary>
/// A request that has an engine state document, claimed by the engine turn: the request as the actions read it, its document and the revision it was read at, and
/// the two auto-accept settings that the engine's policies need, see <c>docs/reference/authoring-requests.md#accepting</c>.
/// </summary>
public sealed record AuthoringRequestClaimedOnEngine(AuthoringRequestToWork Request, string Document, long Revision, bool ApplicationAllowsAutoAccept, bool RequestAsksAutoAccept, bool FromOutsideApp);

/// <summary>
/// The agent host's reads and writes of <c>axis.authoring_requests</c> and <c>axis.authoring_request_steps</c> in a tenant database, see
/// <c>docs/reference/authoring-requests.md#durable-requests</c> and <c>docs/reference/authoring-requests.md#states</c>. It opens a tenant database with the tenant's runtime role only:
/// the first use of a tenant runs the <see cref="RuntimeRoleCheck"/> over the connection, and a role that fails it reads and writes nothing.
/// Every write after the claim is fenced by <c>claimed_by</c>, so a host that lost its claim, or whose request was dropped, changes nothing. The engine state
/// document is the exception: its revision fences it, see <see cref="WriteEngineStateAsync"/>.
/// </summary>
public sealed class AuthoringRequestStore(TenantConnectionFactory connections)
{
    /// <summary>The most bytes of an engine state document, as sorted, compact UTF-8 JSON, see <c>docs/reference/authoring-request-engine.md#the-state-document</c>.</summary>
    public const int MaxEngineStateBytes = AuthoringRequestEngineCommits.MaxStateBytes;

    // The states of a request that has ended, see docs/reference/authoring-requests.md#states.
    private static readonly string[] _closedStates = ["accepted", "dropped", "failed"];

    // The states in which a part has ended for its split request, see docs/reference/authoring-requests.md#states. A failed part has not: its author can still drop it.
    private static readonly string[] _partEndedStates = ["accepted", "noChange", "dropped"];

    // The states in which an outside app holds its request and the agent host leaves it alone, see docs/reference/authoring-requests.md#states (Outside apps, Claims).
    private static readonly string[] _appHeldStates = ["planning", "working", "fixing"];

    // The columns of a listed or claimed request, in the order of ReadRequest. The findings are those of the newest review step after the newest check step.
    private const string RequestColumns =
        """
        a.id, a.state, a.sent_at, a.application_id, a.text, a.plan::text, a.binding,
        ARRAY(SELECT s.input_summary FROM axis.authoring_request_steps s
              WHERE s.request_id = a.id AND s.kind = 'planChange' AND s.input_summary IS NOT NULL ORDER BY s.ordinal),
        a.draft_id,
        (SELECT s.checks::text FROM axis.authoring_request_steps s
              WHERE s.request_id = a.id AND s.kind = 'check' AND s.checks IS NOT NULL ORDER BY s.ordinal DESC LIMIT 1),
        a.tokens,
        greatest(a.approved_at, (SELECT max(s.finished_at) FROM axis.authoring_request_steps s WHERE s.request_id = a.id AND s.kind IN ('changeRequest', 'retry'))),
        a.round,
        (SELECT r.checks->'review'->>'findings' FROM axis.authoring_request_steps r
              WHERE r.request_id = a.id AND r.kind = 'review' AND r.checks IS NOT NULL
                AND r.ordinal > coalesce((SELECT max(c.ordinal) FROM axis.authoring_request_steps c
                                          WHERE c.request_id = a.id AND c.kind = 'check' AND c.checks IS NOT NULL), 0)
              ORDER BY r.ordinal DESC LIMIT 1),
        ARRAY(SELECT s.input_summary FROM axis.authoring_request_steps s
              WHERE s.request_id = a.id AND s.kind = 'changeRequest' AND s.input_summary IS NOT NULL ORDER BY s.ordinal),
        a.author
        """;

    private readonly ConcurrentDictionary<string, bool> _checked = new(StringComparer.Ordinal);

    /// <summary>
    /// Lists the tenant's requests that have an engine state document, are not in a state that ends a request and have no claim or a lapsed one, oldest first,
    /// see <c>docs/reference/authoring-request-engine.md#events</c>. It leaves out an outside app's request (a <c>client</c> other than <c>studio</c>) in <c>planning</c>,
    /// <c>working</c> or <c>fixing</c>, which the app holds, see <c>docs/reference/authoring-requests.md#states</c> (Outside apps, Claims).
    /// </summary>
    /// <exception cref="InvalidOperationException">The tenant is not configured, or its role fails the runtime role check.</exception>
    public async Task<IReadOnlyList<AuthoringRequestOnEngine>> ListOnEngineAsync(string tenantId, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(tenantId, cancellationToken);
        await using var command = new NpgsqlCommand(
            """
            SELECT a.id, a.engine_state::text, a.engine_revision
            FROM axis.authoring_requests a
            WHERE a.engine_state IS NOT NULL AND a.state <> ALL(@ended)
              AND (a.claimed_until IS NULL OR a.claimed_until < clock_timestamp())
              AND NOT (a.client <> @studio AND a.state = ANY(@appHeld))
            ORDER BY a.sent_at, a.id
            """,
            connection);
        command.Parameters.AddWithValue("ended", AuthoringRequest.States.Where(EngineRequestState.Ends).ToArray());
        command.Parameters.AddWithValue("studio", AuthoringRequest.StudioClient);
        command.Parameters.AddWithValue("appHeld", _appHeldStates);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var requests = new List<AuthoringRequestOnEngine>();
        while (await reader.ReadAsync(cancellationToken))
        {
            requests.Add(new AuthoringRequestOnEngine(reader.GetGuid(0), reader.GetString(1), reader.GetInt64(2)));
        }

        return requests;
    }

    /// <summary>
    /// Lists the tenant's <c>accepted</c> requests whose engine state document has not ended and that have no claim or a lapsed one, oldest accept first, see
    /// <c>docs/reference/authoring-request-engine.md#events</c>. The publisher moves the row alone, so the document of such a request is still <c>ready</c> or <c>accepting</c>,
    /// and the engine turn settles it, see <see cref="ListOnEngineAsync"/>, which never lists an ended request. A split request is left out: it has no draft and no accept, and
    /// its state comes from its parts, see <see cref="ListEndedPartsAsync"/>.
    /// </summary>
    /// <exception cref="InvalidOperationException">The tenant is not configured, or its role fails the runtime role check.</exception>
    public async Task<IReadOnlyList<AuthoringRequestToSettle>> ListAcceptedOnEngineAsync(string tenantId, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(tenantId, cancellationToken);
        await using var command = new NpgsqlCommand(
            """
            SELECT a.id, a.author
            FROM axis.authoring_requests a
            WHERE a.state = 'accepted' AND a.engine_state IS NOT NULL AND a.engine_state->>'state' <> ALL(@ended)
              AND (a.claimed_until IS NULL OR a.claimed_until < clock_timestamp())
              AND NOT EXISTS (SELECT 1 FROM axis.authoring_requests p WHERE p.part_of = a.id)
            ORDER BY a.finished_at, a.id
            """,
            connection);
        command.Parameters.AddWithValue("ended", AuthoringRequest.States.Where(EngineRequestState.Ends).ToArray());
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var requests = new List<AuthoringRequestToSettle>();
        while (await reader.ReadAsync(cancellationToken))
        {
            requests.Add(new AuthoringRequestToSettle(reader.GetGuid(0), reader.GetString(1)));
        }

        return requests;
    }

    /// <summary>
    /// Lists the parts of a split request that ended as <c>accepted</c>, <c>noChange</c> or <c>dropped</c>, whichever way they ended, and that the split request's document has not
    /// recorded as ended, oldest end first, see <c>docs/reference/authoring-request-engine.md#events</c>. A <c>failed</c> part is not listed, because its author can still drop it.
    /// </summary>
    /// <exception cref="InvalidOperationException">The tenant is not configured, or its role fails the runtime role check.</exception>
    public async Task<IReadOnlyList<AuthoringRequestEndedPart>> ListEndedPartsAsync(string tenantId, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(tenantId, cancellationToken);
        await using var command = new NpgsqlCommand(
            """
            SELECT p.id, p.state, s.id, s.engine_state::text, s.engine_revision, s.auto_accept,
                   coalesce((SELECT t.auto_accept FROM axis.application_settings t WHERE t.application_id = s.application_id), false)
            FROM axis.authoring_requests p
            JOIN axis.authoring_requests s ON s.id = p.part_of
            WHERE p.state = ANY(@ended) AND s.engine_state IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(s.engine_state->'parts', '[]'::jsonb)) e
                              WHERE e->>'item' = p.id::text AND e->>'state' IS NOT NULL)
            ORDER BY p.finished_at, p.id
            """,
            connection);
        command.Parameters.AddWithValue("ended", _partEndedStates);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var parts = new List<AuthoringRequestEndedPart>();
        while (await reader.ReadAsync(cancellationToken))
        {
            parts.Add(new AuthoringRequestEndedPart(reader.GetGuid(0), reader.GetString(1), reader.GetGuid(2), reader.GetString(3), reader.GetInt64(4), reader.GetBoolean(6), reader.GetBoolean(5)));
        }

        return parts;
    }

    /// <summary>
    /// Lists the parts that have not ended and whose document still holds a wait <c>for</c> a <c>blocker</c> on a part of the same split request that ended as <c>accepted</c>,
    /// <c>noChange</c> or <c>dropped</c>, one row for each such pair, see <c>docs/reference/authoring-request-engine.md#states</c>. The engine closes the wait on <c>blockerClosed</c>, so
    /// a part that no longer holds it is not listed again.
    /// </summary>
    /// <exception cref="InvalidOperationException">The tenant is not configured, or its role fails the runtime role check.</exception>
    public async Task<IReadOnlyList<AuthoringRequestWaitingPart>> ListPartsWaitingOnEndedAsync(string tenantId, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(tenantId, cancellationToken);
        await using var command = new NpgsqlCommand(
            """
            SELECT w.id, w.engine_state::text, w.engine_revision, w.auto_accept,
                   coalesce((SELECT t.auto_accept FROM axis.application_settings t WHERE t.application_id = w.application_id), false),
                   e.id, e.state
            FROM axis.authoring_requests e
            JOIN axis.authoring_requests w ON w.part_of = e.part_of AND w.id <> e.id
            WHERE e.state = ANY(@ended) AND w.state <> ALL(@ended) AND w.engine_state IS NOT NULL
              AND w.engine_state->'waits' @> jsonb_build_array(jsonb_build_object('for', 'blocker', 'on', e.id::text))
            ORDER BY e.finished_at, e.id, w.part_number
            """,
            connection);
        command.Parameters.AddWithValue("ended", _partEndedStates);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var parts = new List<AuthoringRequestWaitingPart>();
        while (await reader.ReadAsync(cancellationToken))
        {
            parts.Add(new AuthoringRequestWaitingPart(reader.GetGuid(0), reader.GetString(1), reader.GetInt64(2), reader.GetBoolean(4), reader.GetBoolean(3), reader.GetGuid(5), reader.GetString(6)));
        }

        return parts;
    }

    /// <summary>
    /// Claims the one request with a lease, when it has an engine state document and no claim or a lapsed one, see <c>docs/reference/authoring-request-engine.md#events</c>.
    /// It sets <c>claimed_by</c> and <c>claimed_until</c>, and answers <c>null</c> when another host holds the claim, the request has no document or it is gone. It also answers
    /// <c>null</c> for an outside app's request in <c>planning</c>, <c>working</c> or <c>fixing</c>, see <see cref="ListOnEngineAsync"/>.
    /// </summary>
    /// <exception cref="InvalidOperationException">The tenant is not configured, or its role fails the runtime role check.</exception>
    public async Task<AuthoringRequestClaimedOnEngine?> ClaimOnEngineAsync(string tenantId, Guid requestId, string claimedBy, TimeSpan lease, CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(claimedBy);

        await using var connection = await OpenAsync(tenantId, cancellationToken);
        // clock_timestamp() and not now(): now() is fixed when the transaction starts, before the wait for the lock.
        await using var command = new NpgsqlCommand(
            $"""
            WITH next AS (
              SELECT r.id FROM axis.authoring_requests r
              WHERE r.id = @id AND r.engine_state IS NOT NULL AND (r.claimed_until IS NULL OR r.claimed_until < clock_timestamp())
                AND NOT (r.client <> @studio AND r.state = ANY(@appHeld))
              FOR UPDATE SKIP LOCKED)
            UPDATE axis.authoring_requests a
            SET claimed_by = @me, claimed_until = clock_timestamp() + @lease
            FROM next WHERE a.id = next.id
            RETURNING {RequestColumns}, a.engine_state::text, a.engine_revision, a.auto_accept,
                      coalesce((SELECT s.auto_accept FROM axis.application_settings s WHERE s.application_id = a.application_id), false), a.client
            """,
            connection);
        command.Parameters.AddWithValue("id", requestId);
        command.Parameters.AddWithValue("me", claimedBy);
        command.Parameters.AddWithValue("lease", lease);
        command.Parameters.AddWithValue("studio", AuthoringRequest.StudioClient);
        command.Parameters.AddWithValue("appHeld", _appHeldStates);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return new AuthoringRequestClaimedOnEngine(ReadRequest(reader), reader.GetString(16), reader.GetInt64(17), reader.GetBoolean(19), reader.GetBoolean(18), reader.GetString(20) != AuthoringRequest.StudioClient);
    }

    /// <summary>Frees the claim, so the next turn may claim the request, see <c>docs/reference/authoring-request-engine.md#events</c>. It answers <c>false</c> when the host no longer holds it.</summary>
    public async Task<bool> ReleaseAsync(string tenantId, Guid requestId, string claimedBy, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(tenantId, cancellationToken);
        await using var command = new NpgsqlCommand(
            "UPDATE axis.authoring_requests SET claimed_by = NULL, claimed_until = NULL WHERE id = @id AND claimed_by = @me",
            connection);
        command.Parameters.AddWithValue("id", requestId);
        command.Parameters.AddWithValue("me", claimedBy);
        return await command.ExecuteNonQueryAsync(cancellationToken) > 0;
    }

    /// <summary>Renews the lease of the claim, and answers <c>false</c> when the host no longer holds it.</summary>
    public async Task<bool> RenewAsync(string tenantId, Guid requestId, string claimedBy, TimeSpan lease, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(tenantId, cancellationToken);
        await using var command = new NpgsqlCommand(
            "UPDATE axis.authoring_requests SET claimed_until = clock_timestamp() + @lease WHERE id = @id AND claimed_by = @me",
            connection);
        command.Parameters.AddWithValue("lease", lease);
        command.Parameters.AddWithValue("id", requestId);
        command.Parameters.AddWithValue("me", claimedBy);
        return await command.ExecuteNonQueryAsync(cancellationToken) > 0;
    }

    /// <summary>Stores the id of the request's draft, or clears it with null, see <c>docs/reference/authoring-requests.md#states</c>.</summary>
    /// <exception cref="AuthoringClaimLostException">The host no longer holds the claim. Nothing is written.</exception>
    public async Task SetDraftAsync(string tenantId, Guid requestId, string claimedBy, Guid? draftId, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(tenantId, cancellationToken);
        await using var command = new NpgsqlCommand(
            "UPDATE axis.authoring_requests SET draft_id = @draft WHERE id = @id AND claimed_by = @me",
            connection);
        command.Parameters.Add(new NpgsqlParameter("draft", NpgsqlTypes.NpgsqlDbType.Uuid) { Value = draftId is { } value ? value : DBNull.Value });
        command.Parameters.AddWithValue("id", requestId);
        command.Parameters.AddWithValue("me", claimedBy);
        if (await command.ExecuteNonQueryAsync(cancellationToken) == 0)
        {
            throw new AuthoringClaimLostException();
        }
    }

    /// <summary>
    /// Reads the id of the request's draft as the request's row holds it now, which the MCP server's first write stores, see
    /// <c>docs/reference/revisions-and-drafts.md#drafts</c>. It answers null while the request has no draft.
    /// </summary>
    /// <exception cref="AuthoringClaimLostException">The host no longer holds the claim, or the request was dropped.</exception>
    public async Task<Guid?> FindDraftAsync(string tenantId, Guid requestId, string claimedBy, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(tenantId, cancellationToken);
        await using var command = new NpgsqlCommand(
            "SELECT draft_id FROM axis.authoring_requests WHERE id = @id AND claimed_by = @me",
            connection);
        command.Parameters.AddWithValue("id", requestId);
        command.Parameters.AddWithValue("me", claimedBy);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            throw new AuthoringClaimLostException();
        }

        return await reader.IsDBNullAsync(0, cancellationToken) ? null : reader.GetGuid(0);
    }

    /// <summary>
    /// Reads the request's stored refresh token, still encrypted, see <c>docs/reference/authoring-requests.md#acting-for-the-author</c>.
    /// It answers <c>null</c> when the request keeps none.
    /// </summary>
    /// <exception cref="AuthoringClaimLostException">The host no longer holds the claim.</exception>
    public async Task<byte[]?> ReadTokenAsync(string tenantId, Guid requestId, string claimedBy, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(tenantId, cancellationToken);
        await using var command = new NpgsqlCommand(
            "SELECT refresh_token FROM axis.authoring_requests WHERE id = @id AND claimed_by = @me",
            connection);
        command.Parameters.AddWithValue("id", requestId);
        command.Parameters.AddWithValue("me", claimedBy);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            throw new AuthoringClaimLostException();
        }

        return await reader.IsDBNullAsync(0, cancellationToken) ? null : reader.GetFieldValue<byte[]>(0);
    }

    /// <summary>Encrypts the refresh token and stores it on the request in place of the old one, see <see cref="AuthoringRequestTokens.StoreAsync"/>.</summary>
    /// <exception cref="AuthoringClaimLostException">The host no longer holds the claim, or the request has ended.</exception>
    public async Task StoreTokenAsync(
        string tenantId, Guid requestId, string claimedBy, SensitiveValues values, string refreshToken, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(tenantId, cancellationToken);
        if (!await AuthoringRequestTokens.StoreAsync(connection, null, values, tenantId, requestId, refreshToken, claimedBy, cancellationToken))
        {
            throw new AuthoringClaimLostException();
        }
    }

    /// <summary>Reads the request's engine state document with its revision, and answers <c>null</c> when there is no such request.</summary>
    /// <exception cref="InvalidOperationException">The tenant is not configured, or its role fails the runtime role check.</exception>
    public async Task<AuthoringRequestEngineState?> ReadEngineStateAsync(string tenantId, Guid requestId, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(tenantId, cancellationToken);
        await using var command = new NpgsqlCommand(
            "SELECT engine_state::text, engine_revision FROM axis.authoring_requests WHERE id = @id",
            connection);
        command.Parameters.AddWithValue("id", requestId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return new AuthoringRequestEngineState(reader.IsDBNull(0) ? null : reader.GetString(0), reader.GetInt64(1));
    }

    /// <summary>
    /// Lists the ids of the tenant's requests that are not <c>accepted</c>, <c>dropped</c> or <c>failed</c> and have no engine state document, oldest first,
    /// see <c>docs/reference/authoring-request-engine.md#moving-open-requests</c>.
    /// </summary>
    /// <exception cref="InvalidOperationException">The tenant is not configured, or its role fails the runtime role check.</exception>
    public async Task<IReadOnlyList<Guid>> ListUnmovedOpenRequestsAsync(string tenantId, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(tenantId, cancellationToken);
        await using var command = new NpgsqlCommand(
            "SELECT id FROM axis.authoring_requests WHERE state <> ALL(@closed) AND engine_state IS NULL ORDER BY sent_at, id",
            connection);
        command.Parameters.AddWithValue("closed", _closedStates);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var ids = new List<Guid>();
        while (await reader.ReadAsync(cancellationToken))
        {
            ids.Add(reader.GetGuid(0));
        }

        return ids;
    }

    /// <summary>
    /// Moves one open request onto the engine in one transaction, see <c>docs/reference/authoring-request-engine.md#moving-open-requests</c>: it locks the row, reads
    /// the request and the number of its <c>accept</c> steps that ended in <c>conflict</c>, has <paramref name="build"/> make the document, and stores it from
    /// revision 0 like <see cref="WriteEngineStateAsync"/>. It answers <c>false</c> and changes nothing when the request is closed, has a document already or is
    /// gone. The request's state, round, tokens and draft are not written.
    /// </summary>
    /// <param name="build">Builds the document as JSON text from the request.</param>
    /// <exception cref="ArgumentException">The document is not valid JSON, or is over <see cref="MaxEngineStateBytes"/> bytes. The transaction rolls back.</exception>
    /// <exception cref="InvalidOperationException">The tenant is not configured, or its role fails the runtime role check. <paramref name="build"/> may also throw it.</exception>
    public async Task<bool> MoveToEngineAsync(string tenantId, Guid requestId, Func<AuthoringRequestToMove, string> build, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(build);

        await using var connection = await OpenAsync(tenantId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        AuthoringRequestToMove request;
        long revision;
        await using (var read = new NpgsqlCommand(
            """
            SELECT a.state, a.draft_id, a.plan::text, a.round, a.tokens, a.auto_accept, a.engine_revision,
                   (SELECT count(*) FROM axis.authoring_request_steps s WHERE s.request_id = a.id AND s.kind = 'accept' AND s.outcome = 'conflict')
            FROM axis.authoring_requests a
            WHERE a.id = @id AND a.engine_state IS NULL AND a.state <> ALL(@closed)
            FOR UPDATE OF a
            """,
            connection,
            transaction))
        {
            read.Parameters.AddWithValue("id", requestId);
            read.Parameters.AddWithValue("closed", _closedStates);
            await using var reader = await read.ExecuteReaderAsync(cancellationToken);
            if (!await reader.ReadAsync(cancellationToken))
            {
                await reader.DisposeAsync();
                await transaction.RollbackAsync(cancellationToken);
                return false;
            }

            revision = reader.GetInt64(6);
            request = new AuthoringRequestToMove(
                requestId,
                reader.GetString(0),
                reader.IsDBNull(1) ? null : reader.GetGuid(1),
                reader.IsDBNull(2) ? null : reader.GetString(2),
                reader.GetInt32(3),
                reader.GetInt64(4),
                reader.GetBoolean(5),
                (int)reader.GetInt64(7));
        }

        // An exception, the size check's too, leaves the transaction without a commit, so the request stays as it was.
        var written = await AuthoringRequestEngineCommits.WriteAsync(connection, transaction, requestId, revision, AuthoringRequestEngineCommits.Canonical(build(request)), cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return written;
    }

    /// <summary>
    /// Stores the engine state document as sorted, compact JSON and raises the request's revision by one, only when the revision is still <paramref name="expectedRevision"/>,
    /// the one the caller read, see <c>docs/reference/authoring-request-engine.md#the-state-document</c>. It answers <c>false</c> and writes nothing when the revision moved on or
    /// there is no such request, so of two writes from one revision exactly one wins. The revision fences the write, not <c>claimed_by</c>.
    /// </summary>
    /// <exception cref="ArgumentException">The document is not valid JSON, or is over <see cref="MaxEngineStateBytes"/> bytes. The database is not touched.</exception>
    /// <exception cref="InvalidOperationException">The tenant is not configured, or its role fails the runtime role check.</exception>
    public async Task<bool> WriteEngineStateAsync(string tenantId, Guid requestId, long expectedRevision, string document, CancellationToken cancellationToken = default)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(expectedRevision);
        var canonical = AuthoringRequestEngineCommits.Canonical(document);

        await using var connection = await OpenAsync(tenantId, cancellationToken);
        return await AuthoringRequestEngineCommits.WriteAsync(connection, null, requestId, expectedRevision, canonical, cancellationToken);
    }

    /// <summary>
    /// Commits an engine answer in one transaction, see <c>docs/reference/authoring-request-engine.md#the-state-document</c>: it stores the document like
    /// <see cref="WriteEngineStateAsync(string, Guid, long, string, CancellationToken)"/>, writes the request's <c>state</c>, <c>round</c> and <c>tokens</c> columns from it and inserts the
    /// step rows in order. The <c>state</c> is the document's <c>state</c> as <c>docs/reference/authoring-request-engine.md#states</c> maps it, the <c>round</c> its
    /// <c>rounds.started</c> and the <c>tokens</c> the sum of its <c>used.tokens</c> <c>input</c>, <c>cached</c> and <c>output</c>. A commit that leaves the request in
    /// <c>accepted</c>, <c>noChange</c>, <c>dropped</c> or <c>failed</c> also sets <c>finished_at</c>, when it has none, and erases the refresh token. The revision
    /// fences the commit, not <c>claimed_by</c>, so the claim stays as it is. A request that is <c>accepted</c> stays so, though its document changes, because no step moves an
    /// <c>accepted</c> request, see <c>docs/reference/authoring-requests.md#accepting</c>. It answers <c>false</c> and writes nothing, no step row either, when the revision moved on or
    /// there is no such request. A commit that gives a <paramref name="plan"/> and a <paramref name="title"/> writes them in the same statement, and any other commit leaves
    /// the stored ones as they are. The commit that moves the request also stores the author's notice of the move in the same transaction, see
    /// <c>docs/reference/notifications.md#tenant-notices</c>.
    /// </summary>
    /// <param name="steps">The step rows to insert after the existing ones, in this order.</param>
    /// <param name="plan">The request's plan as JSON text, or <see langword="null"/> to leave the plan as it is.</param>
    /// <param name="title">The request's title, or <see langword="null"/> to leave the title as it is.</param>
    /// <exception cref="ArgumentException">The document is not valid JSON, is over <see cref="MaxEngineStateBytes"/> bytes, or has no <c>state</c> that the engine knows, no
    /// <c>rounds.started</c> or no <c>used.tokens</c> number. The database is not touched.</exception>
    /// <exception cref="InvalidOperationException">The tenant is not configured, or its role fails the runtime role check.</exception>
    public async Task<bool> CommitEngineAnswerAsync(
        string tenantId,
        Guid requestId,
        long expectedRevision,
        string document,
        IReadOnlyList<EngineStepRow> steps,
        string? plan = null,
        string? title = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(expectedRevision);
        ArgumentNullException.ThrowIfNull(steps);

        // A document that fails its checks throws before the connection is opened, so the database is not touched.
        _ = AuthoringRequestEngineCommits.Canonical(document);

        await using var connection = await OpenAsync(tenantId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        if (!await AuthoringRequestEngineCommits.CommitAsync(connection, transaction, requestId, expectedRevision, document, steps, plan, title, cancellationToken))
        {
            await transaction.RollbackAsync(cancellationToken);
            return false;
        }

        await transaction.CommitAsync(cancellationToken);
        return true;
    }

    /// <summary>Drops the passed role check of the tenant, so the next use checks the role again over its new settings.</summary>
    public void Forget(string tenantId) => _checked.TryRemove(tenantId, out _);

    private static AuthoringRequestToWork ReadRequest(NpgsqlDataReader reader) =>
        new(
            reader.GetGuid(0),
            reader.GetString(1),
            reader.GetFieldValue<DateTimeOffset>(2),
            reader.GetGuid(3),
            reader.GetString(4),
            reader.IsDBNull(5) ? null : reader.GetString(5),
            reader.IsDBNull(6) ? null : reader.GetString(6),
            reader.GetFieldValue<string?[]>(7).OfType<string>().ToList(),
            reader.IsDBNull(8) ? null : reader.GetGuid(8),
            reader.IsDBNull(9) ? null : reader.GetString(9),
            reader.GetInt64(10),
            reader.IsDBNull(11) ? null : reader.GetFieldValue<DateTimeOffset>(11),
            reader.GetInt32(12),
            reader.IsDBNull(13) ? null : reader.GetString(13),
            reader.GetFieldValue<string?[]>(14).OfType<string>().ToList(),
            reader.IsDBNull(15) ? null : reader.GetString(15));

    private async Task<NpgsqlConnection> OpenAsync(string tenantId, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(tenantId);

        var connection = await connections.OpenConnectionAsync(tenantId, cancellationToken);
        try
        {
            if (!_checked.ContainsKey(tenantId))
            {
                await RuntimeRoleCheck.CheckAsync(connection, tenantId, cancellationToken);
                _checked[tenantId] = true;
            }

            return connection;
        }
        catch
        {
            await connection.DisposeAsync();
            throw;
        }
    }
}
