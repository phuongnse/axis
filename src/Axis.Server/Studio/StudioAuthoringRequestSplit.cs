using System.Text.Json.Nodes;
using Axis.Configuration.Storage;
using Axis.Core.Tenancy;
using Axis.Data.Audit;
using Axis.Data.Engine;
using Axis.Data.Records;
using Axis.Data.Storage;
using Axis.Hosting.Problems;
using Axis.Server.Tenancy;
using Axis.Server.Users;
using Axis.Studio;
using Axis.Tenancy;
using Npgsql;

namespace Axis.Server.Studio;

/// <summary>
/// The two routes' paths that a split request takes, see <c>docs/reference/authoring-requests.md#routes</c>. <see cref="ApproveAsync"/> is the approve of a plan that the engine
/// reads as too large: the engine answers <c>planApproved</c> with a pending <c>createParts</c>, and the route carries it out, see
/// <c>docs/reference/authoring-request-engine.md#actions</c>. <see cref="DropPartsAsync"/> is the drop of a request that has parts. Both write in one transaction, after every
/// call to the realm and the engine, so a refusal or a failure writes nothing.
/// </summary>
internal static class StudioAuthoringRequestSplit
{
    /// <summary>The title of the drop's answer when no part is left that has not ended.</summary>
    private const string NothingToDrop = "The request is not in a state that allows this.";

    // The request states in which a part has ended and a drop leaves it as it is. A failed part has not ended for its split request: its author can still drop it.
    private static readonly string[] _ended = ["accepted", "noChange", "dropped"];

    /// <summary>
    /// Creates the parts of an approved split plan, which the approve route calls with the document that <c>planApproved</c> answered. In order it: reads the split request's
    /// row, exchanges one token per part from the author's session and refuses the approval, writing nothing, at the first refusal; makes each part's id before any part's
    /// document, so a part's blockers name the parts it needs; steps the engine for each part, and finishes the split request's <c>createParts</c> with the ids. In one transaction it
    /// then commits the split request's document at <paramref name="revision"/>, erases its token, stores each part's row, document and token, and appends the approval's audit
    /// record. A part that needs no other part starts planning, and a part that needs one is stored as <c>blocked</c>, see <c>docs/reference/authoring-request-engine.md#states</c>.
    /// </summary>
    /// <param name="document">The split request's state document after <c>planApproved</c>.</param>
    /// <param name="createParts">The pending <c>createParts</c> action of that document.</param>
    public static async Task<IResult> ApproveAsync(
        string application,
        Guid applicationId,
        Guid requestId,
        CurrentUserResponse user,
        string document,
        JsonObject createParts,
        long revision,
        bool applicationAllowsAutoAccept,
        HttpContext httpContext,
        NpgsqlConnection connection,
        EngineClient engine,
        EngineSettings engineSettings,
        TimeProvider time,
        IAuthorTokenExchange exchange,
        SensitiveValues values,
        ITenantContextAccessor tenants,
        CancellationToken cancellationToken)
    {
        if (createParts["parts"] is not JsonArray { Count: > 0 } entries || entries.Any(entry => entry is not JsonObject))
        {
            return StudioAuthoringRequestEndpoints.EngineUnavailable();
        }

        var split = await ReadSplitAsync(connection, requestId, cancellationToken);
        if (split is null)
        {
            return StudioAuthoringRequestEndpoints.EngineUnavailable();
        }

        // Each part gets a token of its own, because the realm rotates refresh tokens and refuses a reused one. The checks and the state are done and the row lock is released, so
        // a wrong state never calls the realm and none is held during the calls. A refusal comes before any engine call and any write.
        var parts = entries.OfType<JsonObject>().ToList();
        var tokens = new List<string>(parts.Count);
        for (var i = 0; i < parts.Count; i++)
        {
            var token = await exchange.ExchangeAsync(httpContext, cancellationToken);
            if (token.Outcome != AuthorTokenOutcome.Exchanged)
            {
                return StudioAuthoringRequestEndpoints.TokenRefusal(token.Outcome);
            }

            tokens.Add(token.RefreshToken!);
        }

        var ids = parts.Select(_ => Guid.CreateVersion7()).ToList();
        var keys = new Dictionary<int, Guid>();
        for (var i = 0; i < parts.Count; i++)
        {
            if (parts[i]["key"] is not JsonValue key || !key.TryGetValue<int>(out var number) || !keys.TryAdd(number, ids[i]))
            {
                return StudioAuthoringRequestEndpoints.EngineUnavailable();
            }
        }

        var depth = (JsonNode.Parse(document) as JsonObject)?["depth"] is JsonValue level && level.TryGetValue<int>(out var parent) ? parent + 1 : 1;
        var documents = new List<string>(parts.Count);
        var texts = new List<string>(parts.Count);
        string splitDocument;
        try
        {
            for (var i = 0; i < parts.Count; i++)
            {
                var blockers = NeedsOf(parts[i]).Select(need => keys.TryGetValue(need, out var blocker) ? blocker : throw new EngineCallException("step", "A part needs a part that does not exist.")).ToList();
                var number = parts[i]["key"]!.GetValue<int>();
                var text = split.SummaryOf(number) ?? TextOf(parts[i], "title") ?? string.Empty;
                texts.Add(text);
                documents.Add(await StudioAuthoringRequestEngine.CreatePartAsync(
                    engine, engineSettings, time, ids[i], text, depth, blockers, applicationAllowsAutoAccept, split.AutoAccept, cancellationToken));
            }

            splitDocument = await StudioAuthoringRequestEngine.FinishCreatePartsAsync(
                engine,
                engineSettings,
                time,
                requestId,
                document,
                createParts,
                [.. parts.Select((part, index) => (part["key"]!.GetValue<int>(), ids[index]))],
                applicationAllowsAutoAccept,
                split.AutoAccept,
                cancellationToken);
        }
        catch (EngineCallException)
        {
            return StudioAuthoringRequestEndpoints.EngineUnavailable();
        }

        await using var commit = await connection.BeginTransactionAsync(cancellationToken);
        try
        {
            if (!await AuthoringRequestEngineCommits.CommitAsync(connection, commit, requestId, revision, splitDocument, [], cancellationToken: cancellationToken))
            {
                await commit.RollbackAsync(cancellationToken);
                return StudioEndpoints.Problem(ProblemTypes.StateConflict, "The request changed while this was sent. Reload it and try again.");
            }

            // A split request runs no model session again, so its token goes with the commit that splits it.
            await using (var approve = new NpgsqlCommand(
                "UPDATE axis.authoring_requests SET approved_at = now(), refresh_token = NULL WHERE id = @id", connection, commit))
            {
                approve.Parameters.AddWithValue("id", requestId);
                await approve.ExecuteNonQueryAsync(cancellationToken);
            }

            for (var i = 0; i < parts.Count; i++)
            {
                // The part is the author's request as the split request is: the same application and auto-accept. The commit derives its state from its document.
                await StudioAuthoringRequestEndpoints.InsertRowAsync(
                    connection,
                    commit,
                    new NewRequest(
                        ids[i],
                        applicationId,
                        split.ApplicationName ?? application,
                        split.Author,
                        texts[i],
                        split.AutoAccept,
                        StudioAuthoringRequestEndpoints.PlanningState,
                        AuthoringRequest.StudioClient,
                        null,
                        null,
                        TextOf(parts[i], "title")),
                    requestId,
                    i + 1,
                    cancellationToken);
                if (!await AuthoringRequestEngineCommits.CommitAsync(connection, commit, ids[i], 0, documents[i], [], cancellationToken: cancellationToken)
                    || !await AuthoringRequestTokens.StoreAsync(connection, commit, values, tenants.Current!.TenantId, ids[i], tokens[i], cancellationToken))
                {
                    await commit.RollbackAsync(cancellationToken);
                    return StudioAuthoringRequestEndpoints.EngineUnavailable();
                }
            }
        }
        catch (ArgumentException)
        {
            // The commit throws before it writes, so a document that cannot be stored changes nothing.
            await commit.RollbackAsync(cancellationToken);
            return StudioAuthoringRequestEndpoints.EngineUnavailable();
        }

        await StudioAuthoringRequestEndpoints.AppendAuditAsync(commit, user.Id, AuditActions.AuthoringRequestApproved, applicationId, requestId, cancellationToken);
        await commit.CommitAsync(cancellationToken);
        return Results.Ok(await StudioAuthoringRequestEndpoints.ReadAsync(connection, requestId, applicationId, application, steps: false, user.DisplayName, cancellationToken));
    }

    /// <summary>Whether the request has parts: it is a split request, whose drop is the drop of its parts.</summary>
    public static async Task<bool> HasPartsAsync(NpgsqlConnection connection, Guid requestId, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand("SELECT EXISTS (SELECT 1 FROM axis.authoring_requests WHERE part_of = @id)", connection);
        command.Parameters.AddWithValue("id", requestId);
        return (bool)(await command.ExecuteScalarAsync(cancellationToken))!;
    }

    /// <summary>
    /// Drops each part of the split request that has not ended, which the drop route calls for a request that has parts. A part that has not ended is any part but an
    /// <c>accepted</c>, <c>noChange</c> or <c>dropped</c> one, so a <c>failed</c> part is dropped too. The route sends nothing to the split request's own document, because it takes
    /// its end from how its parts ended. It sends <c>dropRequested</c> to each part's document, then in one transaction commits each at the revision it read and appends a Dropped
    /// audit record for each. It answers 409, and writes nothing, when no part is left to drop or a part changed meanwhile.
    /// </summary>
    public static async Task<IResult> DropPartsAsync(
        string application,
        Guid applicationId,
        Guid requestId,
        CurrentUserResponse user,
        bool applicationAllowsAutoAccept,
        NpgsqlConnection connection,
        EngineClient engine,
        EngineSettings engineSettings,
        TimeProvider time,
        CancellationToken cancellationToken)
    {
        var open = new List<(Guid Id, long Revision, string Document, bool AutoAccept)>();
        await using (var list = new NpgsqlCommand(
            """
            SELECT id, engine_revision, engine_state::text, auto_accept FROM axis.authoring_requests
            WHERE part_of = @id AND engine_state IS NOT NULL AND NOT (state = ANY(@ended))
            ORDER BY part_number
            """,
            connection))
        {
            list.Parameters.AddWithValue("id", requestId);
            list.Parameters.AddWithValue("ended", _ended);
            await using var reader = await list.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                open.Add((reader.GetGuid(0), reader.GetInt64(1), reader.GetString(2), reader.GetBoolean(3)));
            }
        }

        if (open.Count == 0)
        {
            return StudioEndpoints.Problem(ProblemTypes.StateConflict, NothingToDrop);
        }

        var dropped = new List<string>(open.Count);
        try
        {
            foreach (var part in open)
            {
                dropped.Add(await StudioAuthoringRequestEngine.StepAsync(
                    engine,
                    engineSettings,
                    time,
                    StudioAuthoringRequestEngine.Event.Drop,
                    part.Id,
                    user.Id,
                    part.Document,
                    applicationAllowsAutoAccept,
                    part.AutoAccept,
                    conflictedAccept: null,
                    answers: null,
                    cancellationToken));
            }
        }
        catch (EngineCallException)
        {
            return StudioAuthoringRequestEndpoints.EngineUnavailable();
        }

        await using var commit = await connection.BeginTransactionAsync(cancellationToken);
        try
        {
            for (var i = 0; i < open.Count; i++)
            {
                if (!await AuthoringRequestEngineCommits.CommitAsync(connection, commit, open[i].Id, open[i].Revision, dropped[i], [], cancellationToken: cancellationToken))
                {
                    await commit.RollbackAsync(cancellationToken);
                    return StudioEndpoints.Problem(ProblemTypes.StateConflict, "The request changed while this was sent. Reload it and try again.");
                }

                await StudioAuthoringRequestEndpoints.AppendAuditAsync(commit, user.Id, AuditActions.AuthoringRequestDropped, applicationId, open[i].Id, cancellationToken);
            }
        }
        catch (ArgumentException)
        {
            await commit.RollbackAsync(cancellationToken);
            return StudioAuthoringRequestEndpoints.EngineUnavailable();
        }

        await commit.CommitAsync(cancellationToken);
        return Results.Ok(await StudioAuthoringRequestEndpoints.ReadAsync(connection, requestId, applicationId, application, steps: false, user.DisplayName, cancellationToken));
    }

    /// <summary>
    /// What the read route adds for a split request or a part, see <c>docs/reference/authoring-requests.md#routes</c>. <c>Parts</c> is null unless rows point to the request.
    /// <c>PartOf</c>, <c>BlockedBy</c> and <c>Blocking</c> are null unless the request is a part, and the two lists may then be empty.
    /// </summary>
    public sealed record SplitLinks(
        IReadOnlyList<AuthoringRequestLink>? Parts,
        AuthoringRequestLink? PartOf,
        IReadOnlyList<AuthoringRequestLink>? BlockedBy,
        IReadOnlyList<AuthoringRequestLink>? Blocking);

    /// <summary>
    /// Reads the split fields of the read route, see <c>docs/reference/authoring-requests.md#routes</c>. The request's own parts come from the rows that point to it, in
    /// <c>part_number</c> order. When the request is a part, <c>blockedBy</c> and <c>blocking</c> come from the split request's stored plan: the sibling parts named in this
    /// part's <c>needs</c>, and the siblings whose <c>needs</c> name this part. They stay once those parts are done, and only their states change. Both lookups stay in the
    /// application of the route.
    /// </summary>
    public static async Task<SplitLinks> ReadLinksAsync(NpgsqlConnection connection, Guid id, Guid applicationId, CancellationToken cancellationToken)
    {
        var parts = new List<AuthoringRequestLink>();
        await using (var command = new NpgsqlCommand(
            "SELECT id, title, state FROM axis.authoring_requests WHERE part_of = @id AND application_id = @application ORDER BY part_number", connection))
        {
            command.Parameters.AddWithValue("id", id);
            command.Parameters.AddWithValue("application", applicationId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                parts.Add(LinkOf(reader.GetGuid(0), reader, 1));
            }
        }

        Guid? splitId = null;
        var number = 0;
        await using (var command = new NpgsqlCommand(
            "SELECT part_of, part_number FROM axis.authoring_requests WHERE id = @id AND application_id = @application", connection))
        {
            command.Parameters.AddWithValue("id", id);
            command.Parameters.AddWithValue("application", applicationId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            if (await reader.ReadAsync(cancellationToken) && !reader.IsDBNull(0) && !reader.IsDBNull(1))
            {
                splitId = reader.GetGuid(0);
                number = reader.GetInt32(1);
            }
        }

        var partList = parts.Count == 0 ? null : parts;
        if (splitId is null)
        {
            return new SplitLinks(partList, null, null, null);
        }

        AuthoringRequestLink? split = null;
        JsonArray planParts = [];
        await using (var command = new NpgsqlCommand(
            "SELECT id, title, state, plan::text FROM axis.authoring_requests WHERE id = @id AND application_id = @application", connection))
        {
            command.Parameters.AddWithValue("id", splitId.Value);
            command.Parameters.AddWithValue("application", applicationId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            if (await reader.ReadAsync(cancellationToken))
            {
                split = LinkOf(reader.GetGuid(0), reader, 1);
                if (!reader.IsDBNull(3) && JsonNode.Parse(reader.GetString(3)) is JsonObject { } plan && plan["parts"] is JsonArray array)
                {
                    planParts = array;
                }
            }
        }

        if (split is null)
        {
            return new SplitLinks(partList, null, null, null);
        }

        var siblings = new List<(int Number, AuthoringRequestLink Link)>();
        await using (var command = new NpgsqlCommand(
            "SELECT part_number, id, title, state FROM axis.authoring_requests WHERE part_of = @id AND application_id = @application ORDER BY part_number", connection))
        {
            command.Parameters.AddWithValue("id", splitId.Value);
            command.Parameters.AddWithValue("application", applicationId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                siblings.Add((reader.GetInt32(0), LinkOf(reader.GetGuid(1), reader, 2)));
            }
        }

        var blockedBy = siblings.Where(sibling => Needs(planParts, number).Contains(sibling.Number)).Select(sibling => sibling.Link).ToList();
        var blocking = siblings.Where(sibling => Needs(planParts, sibling.Number).Contains(number)).Select(sibling => sibling.Link).ToList();
        return new SplitLinks(partList, split, blockedBy, blocking);
    }

    private static AuthoringRequestLink LinkOf(Guid id, NpgsqlDataReader reader, int first) =>
        new(id.ToString("D"), reader.IsDBNull(first) ? null : reader.GetString(first), reader.GetString(first + 1));

    // The numbers in the needs of the part at the 1-based place in the plan: those that are whole numbers, and none when the plan holds no such part.
    private static HashSet<int> Needs(JsonArray planParts, int number) =>
        number >= 1 && number <= planParts.Count && planParts[number - 1] is JsonObject { } part && part["needs"] is JsonArray needs
            ? [.. needs.Select(need => need is JsonValue value && value.TryGetValue<int>(out var n) ? (int?)n : null).Where(n => n is not null).Select(n => n!.Value)]
            : [];

    // What a part takes from its split request: the author and the application's name and auto-accept, and the plan's parts, which hold each part's summary.
    private static async Task<Split?> ReadSplitAsync(NpgsqlConnection connection, Guid requestId, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            "SELECT author, application_name, auto_accept, plan::text FROM axis.authoring_requests WHERE id = @id", connection);
        command.Parameters.AddWithValue("id", requestId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        var plan = reader.IsDBNull(3) ? null : JsonNode.Parse(reader.GetString(3)) as JsonObject;
        return new Split(reader.GetString(0), reader.IsDBNull(1) ? null : reader.GetString(1), reader.GetBoolean(2), plan?["parts"] as JsonArray);
    }

    private static IEnumerable<int> NeedsOf(JsonObject part) =>
        (part["needs"] as JsonArray ?? []).Select(need => need is JsonValue value && value.TryGetValue<int>(out var number)
            ? number
            : throw new EngineCallException("step", "A part's needs are not numbers."));

    private static string? TextOf(JsonObject node, string name) => node[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private sealed record Split(string Author, string? ApplicationName, bool AutoAccept, JsonArray? Parts)
    {
        // The summary of the part at the 1-based place in the plan, which is the part's words, or null when the plan holds none.
        public string? SummaryOf(int number) =>
            Parts is not null && number >= 1 && number <= Parts.Count && Parts[number - 1] is JsonObject part && TextOf(part, "summary") is { Length: > 0 } summary
                ? summary
                : null;
    }
}
