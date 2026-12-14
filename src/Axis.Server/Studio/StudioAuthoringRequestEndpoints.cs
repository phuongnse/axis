using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Axis.Configuration.Diagnostics;
using Axis.Configuration.Modules;
using Axis.Configuration.Packages;
using Axis.Configuration.Storage;
using Axis.Core.Tenancy;
using Axis.Data.Audit;
using Axis.Data.Engine;
using Axis.Data.Profiles;
using Axis.Data.Records;
using Axis.Data.Storage;
using Axis.Hosting.Problems;
using Axis.Server.Http;
using Axis.Server.Tenancy;
using Axis.Server.Users;
using Axis.Studio;
using Axis.Tenancy;
using Microsoft.Net.Http.Headers;
using Npgsql;
using NpgsqlTypes;

namespace Axis.Server.Studio;

/// <summary>
/// The routes of an application's authoring requests, see <c>docs/reference/authoring-requests.md#routes</c>.
/// <c>POST /api/studio/apps/{application}/authoring-requests</c> stores a request, already started on the engine, in the <c>planning</c> state in the database of
/// the tenant of the host and answers 202 with the request and a <c>Location</c> for <c>GET .../authoring-requests/{id}</c>.
/// The checks run in this order: session (401), author role (403), the tenant's AI authoring switch (403 <c>no-grant</c>, see
/// <c>docs/reference/user-administration.md#ai-authoring</c>), the application (404), a manifest with a UUID <c>id</c> (409), the content type (415), then the body
/// (400), which is <c>{ text, autoAccept? }</c> with a <c>text</c> of up to 4000 characters. Then the send gets the agent host's token for
/// the author, see <c>docs/reference/authoring-requests.md#acting-for-the-author</c>, before the transaction, so a bad
/// body never calls the realm: a <c>fapi2</c> tenant or one with no agent client answers 409, a refused grant or a session with no
/// platform token 401, a realm that does not answer 503, and an exchanged token without the author role 403. None of them writes a
/// row. Last of these checks, the send steps NexKit's engine with <c>created</c> and then <c>requested</c> <c>start</c>, see
/// <c>docs/reference/authoring-request-engine.md#events</c>, so a send the engine cannot be reached for, refuses or answers with a document that cannot be stored answers 503
/// (<c>temporarily-unavailable</c>) and writes nothing. A send checks and counts no quota, see <c>docs/reference/tenant-quotas.md#quotas</c>. The
/// request with the engine's document at revision 1, its encrypted refresh token and its audit record commit together. <c>GET .../authoring-requests</c> lists the newest 100 requests of the application and <c>GET .../authoring-requests/{id}</c>
/// reads one with its steps. The session and role checks and the application come first, and then an <c>id</c> that is not a UUID of this
/// application answers 404. <c>POST .../{id}/approve</c>, <c>.../change-plan</c>, <c>.../request-changes</c>, <c>.../answer</c>, <c>.../retry</c> and <c>.../drop</c> run those checks, then answer 403
/// to anyone but the request's author, for <c>change-plan</c> and <c>request-changes</c> check its body <c>{ comment }</c> of 1 to 2000 characters (415, 400), for <c>answer</c>
/// check its body <c>{ answers: [{ question, option }], note? }</c> (415, 400), and last check the state under a row lock (409). <c>answer</c> answers 409 unless the engine waits in
/// <c>awaitingApproval</c> on a question of the work, and then 400 when the answers do not fit its questions, see <c>docs/reference/authoring-requests.md#routes</c>. <c>request-changes</c> also answers 409 for a draft that has an accept queued or running, and
/// <c>retry</c> takes no body and answers 409 unless the request is <c>ready</c> with a draft whose newest accept failed with <c>AXC0377</c>, a conflict.
/// A request with no engine state document then answers 409 with a fixed title and writes nothing. The <c>approve</c> of a request whose <c>client</c> is not <c>studio</c>, an outside app's plan, then gets the agent host's
/// token for the author as the send does, after these checks and before the engine, with the send's refusals (409, 401, 403, 503) that write nothing, and sends <c>requested</c> <c>go</c> in place of <c>planApproved</c>. Its commit stores
/// the refresh token with the move to <c>working</c>, see <c>docs/reference/authoring-requests.md#routes</c>. The <c>approve</c> of a plan that the engine reads as too large, whose answer to
/// <c>planApproved</c> asks for <c>createParts</c>, creates the parts, see <see cref="StudioAuthoringRequestSplit"/>: it gets a token for each part first, so a refusal (401, 403, 409, 503) writes nothing, and then commits the
/// split request's document, each part's row, document and token in one transaction. The <c>drop</c> of a request that has parts drops each part that has not ended, and answers 409 when none is left. Otherwise the six routes (never accept) send the events of
/// <c>docs/reference/authoring-request-engine.md#events</c>, and commit the engine's next document with the derived columns, the step row
/// and the audit record in one transaction, and answer 200 with the request. The <c>retry</c> of a <c>ready</c> document first sends <c>changeApproved</c> and the failed accept's
/// <c>actionStarted</c> and <c>actionFinished</c> (<c>conflict</c>) instead of <c>requested</c> <c>retry</c>, so the request goes to <c>working</c> and the engine asks for a new draft. They answer 409 when the document's revision moved while the engine answered, and 503
/// (<c>temporarily-unavailable</c>) when the engine fails or refuses, and write nothing. Problem titles never contain text from the request. The drop erases the stored refresh
/// token, and no answer carries it. <c>POST .../{id}/accept</c> takes no body and runs the same checks, then answers 409 for a request that is not
/// <c>ready</c> or has no draft, and 409 for a draft that already has an accept queued or running. Otherwise it stores an <c>accept</c> publish request
/// for the draft with the client <c>studio</c> and answers 202 with that request and a <c>Location</c> for <c>GET .../requests/{id}</c>. The accept writes the draft as a revision, so over the <c>storage</c> quota it is refused before any of these checks, as a save is, see
/// <c>docs/reference/tenant-quotas.md#refusals</c>. It changes no authoring request:
/// the publisher moves it to <c>accepted</c> when the accept succeeds, see <c>docs/reference/authoring-requests.md#accepting</c>.
/// <c>GET .../{id}/diff?cursor=</c> lets any author read what the request changes, after the session and role checks and the application
/// (404 for an <c>id</c> that is not a request of it). An <c>accepted</c> request answers the changes of the revision its accept made
/// as <c>{ start, tip, resources, cursor }</c> with <c>titles</c> and a null <c>cursor</c>, and 400 for a cursor. Any other request that
/// has a draft answers a page of the draft's diff, read as its author's draft, with the draft diff's 400 and 503. A request with neither
/// answers 404. A layer file's entry also answers its <c>module</c>, the module resource with the layer applied before and after the change,
/// and the marks of the after side. See <c>docs/reference/authoring-requests.md#routes</c>.
/// </summary>
internal static class StudioAuthoringRequestEndpoints
{
    private const int MaxText = 4000;

    private const int MaxComment = 2000;

    /// <summary>The state a send stores a request in, see <c>docs/reference/authoring-request-engine.md#states</c>.</summary>
    internal const string PlanningState = "planning";

    /// <summary>The state the MCP server's <c>propose_plan</c> stores a request in, see <c>docs/reference/authoring-request-engine.md#states</c>.</summary>
    internal const string AwaitingApprovalState = "awaitingApproval";

    /// <summary>The title of the send's refusal when the tenant's AI authoring switch is off.</summary>
    internal const string AiAuthoringOff = "AI authoring is off in this tenant.";

    /// <summary>The title of the refusal for an application whose manifest has no valid id.</summary>
    internal const string NoManifestId = "The application manifest has no valid id.";

    /// <summary>The title of the answer for an id that is not a request of the application.</summary>
    internal const string NoRequestTitle = "The application has no authoring request with this id.";

    /// <summary>The title of the answer for a send the engine cannot be reached for, refuses or answers with a document that cannot be stored.</summary>
    internal const string SendUnavailableTitle = "The request could not be sent now. Try again in a moment.";

    /// <summary>The title of the refusal for a person who is not the author of the request.</summary>
    internal const string NotTheAuthor = "Only the author of the request may do this.";

    /// <summary>The title of the refusal for a request that has no engine state document.</summary>
    internal const string NoEngineState = "The request cannot be changed, because it was never moved to the engine.";

    /// <summary>The title of the refusal for a request that is not in a state that allows the change.</summary>
    internal const string NotInState = "The request is not in a state that allows this.";

    /// <summary>The title of the refusal for a draft that has an accept queued or running.</summary>
    internal const string AcceptPendingTitle = "The draft already has an accept that has not finished.";

    /// <summary>The title of the refusal for a request that changed while the change was sent.</summary>
    internal const string RequestMovedTitle = "The request changed while this was sent. Reload it and try again.";

    /// <summary>The title of the refusal for a change the engine cannot be reached for, refuses or answers with a document that cannot be stored.</summary>
    internal const string EngineUnavailableTitle = "The request could not be changed now. Try again in a moment.";

    private const string NoChanges = "The request has no draft and no accept.";

    private const string Columns =
        "id, author, text, title, state, plan::text, round, tokens, auto_accept, sent_at, approved_at, finished_at, draft_id, client, client_name";

    // The states in the order a request goes through them, as a SQL array, so a sort on state follows that order.
    private static readonly string _stateOrder =
        $"array_position(ARRAY[{string.Join(", ", AuthoringRequest.States.Select(state => $"'{state}'"))}]::text[], state)";

    // The columns a list's search, filter and sort can name, see docs/reference/authoring-requests.md#routes. A fixing request is
    // working for a filter, and the author is their profile's name, or their user id when there is no profile, as ListAsync's subquery gives it.
    private static readonly IReadOnlyList<ListColumn<Row>> _listColumns =
    [
        new("title", ListColumnKind.Text, row => row.Title, Searchable: true, Sql: "title"),
        new("text", ListColumnKind.Text, row => row.Text, Searchable: true, Sql: "text"),
        new("author", ListColumnKind.Text, row => row.Author, Sql: "author_name"),
        new(
            "sentAt",
            ListColumnKind.Date,
            row => DateOnly.FromDateTime(row.SentAt.UtcDateTime),
            Sql: "(sent_at AT TIME ZONE 'UTC')::date",
            OrderSql: "sent_at"),
        new(
            "state",
            ListColumnKind.Enum,
            row => row.State,
            Values: [.. AuthoringRequest.States.Where(state => state != "fixing")],
            Sql: "CASE state WHEN 'fixing' THEN 'working' ELSE state END",
            OrderSql: _stateOrder),
    ];

    private enum Action
    {
        Approve,
        ChangePlan,
        RequestChanges,
        Answer,
        Retry,
        Drop,
        Accept,
    }

    public static void MapStudioAuthoringRequestEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapPost("/api/studio/apps/{application}/authoring-requests", SendAsync);
        endpoints.MapGet("/api/studio/apps/{application}/authoring-requests", ListAsync);
        endpoints.MapGet("/api/studio/apps/{application}/authoring-requests/{id}", GetAsync);
        endpoints.MapGet("/api/studio/apps/{application}/authoring-requests/{id}/diff", DiffAsync);
        endpoints.MapPost("/api/studio/apps/{application}/authoring-requests/{id}/approve",
            (string application, string id, HttpContext httpContext, StudioOptions options, TenantDatabase database, EngineClient engine, EngineSettings engineSettings, TimeProvider time,
                IAuthorTokenExchange exchange, SensitiveValues values, ITenantContextAccessor tenants) =>
                ChangeAsync(Action.Approve, application, id, httpContext, options, database, engine, engineSettings, time, exchange, values, tenants));
        endpoints.MapPost("/api/studio/apps/{application}/authoring-requests/{id}/change-plan",
            (string application, string id, HttpContext httpContext, StudioOptions options, TenantDatabase database, EngineClient engine, EngineSettings engineSettings, TimeProvider time,
                IAuthorTokenExchange exchange, SensitiveValues values, ITenantContextAccessor tenants) =>
                ChangeAsync(Action.ChangePlan, application, id, httpContext, options, database, engine, engineSettings, time, exchange, values, tenants));
        endpoints.MapPost("/api/studio/apps/{application}/authoring-requests/{id}/request-changes",
            (string application, string id, HttpContext httpContext, StudioOptions options, TenantDatabase database, EngineClient engine, EngineSettings engineSettings, TimeProvider time,
                IAuthorTokenExchange exchange, SensitiveValues values, ITenantContextAccessor tenants) =>
                ChangeAsync(Action.RequestChanges, application, id, httpContext, options, database, engine, engineSettings, time, exchange, values, tenants));
        endpoints.MapPost("/api/studio/apps/{application}/authoring-requests/{id}/answer",
            (string application, string id, HttpContext httpContext, StudioOptions options, TenantDatabase database, EngineClient engine, EngineSettings engineSettings, TimeProvider time,
                IAuthorTokenExchange exchange, SensitiveValues values, ITenantContextAccessor tenants) =>
                ChangeAsync(Action.Answer, application, id, httpContext, options, database, engine, engineSettings, time, exchange, values, tenants));
        endpoints.MapPost("/api/studio/apps/{application}/authoring-requests/{id}/retry",
            (string application, string id, HttpContext httpContext, StudioOptions options, TenantDatabase database, EngineClient engine, EngineSettings engineSettings, TimeProvider time,
                IAuthorTokenExchange exchange, SensitiveValues values, ITenantContextAccessor tenants) =>
                ChangeAsync(Action.Retry, application, id, httpContext, options, database, engine, engineSettings, time, exchange, values, tenants));
        endpoints.MapPost("/api/studio/apps/{application}/authoring-requests/{id}/drop",
            (string application, string id, HttpContext httpContext, StudioOptions options, TenantDatabase database, EngineClient engine, EngineSettings engineSettings, TimeProvider time,
                IAuthorTokenExchange exchange, SensitiveValues values, ITenantContextAccessor tenants) =>
                ChangeAsync(Action.Drop, application, id, httpContext, options, database, engine, engineSettings, time, exchange, values, tenants));
        endpoints.MapPost("/api/studio/apps/{application}/authoring-requests/{id}/accept",
            (string application, string id, HttpContext httpContext, StudioOptions options, TenantDatabase database, EngineClient engine, EngineSettings engineSettings, TimeProvider time,
                IAuthorTokenExchange exchange, SensitiveValues values, ITenantContextAccessor tenants) =>
                ChangeAsync(Action.Accept, application, id, httpContext, options, database, engine, engineSettings, time, exchange, values, tenants)).WithStorageQuota();
    }

    private static async Task<IResult> SendAsync(
        string application,
        HttpContext httpContext,
        StudioOptions options,
        TenantDatabase database,
        NpgsqlDataSource dataSource,
        ITenantContextAccessor tenants,
        ITenantCatalog catalog,
        IAuthorTokenExchange exchange,
        SensitiveValues values,
        ILoggerFactory loggers,
        EngineClient engine,
        EngineSettings engineSettings,
        TimeProvider time)
    {
        if (await StudioEndpoints.RefuseAsync(httpContext, options) is { } refusal)
        {
            return refusal;
        }

        // The tenant's AI authoring switch comes before the application, so a send that is off reads nothing.
        if (!AiReadiness.AiAuthoringOn(catalog, tenants))
        {
            return StudioEndpoints.Problem(ProblemTypes.NoGrant, AiAuthoringOff);
        }

        var cancellationToken = httpContext.RequestAborted;

        var tenantId = tenants.Current?.TenantId;

        if (StudioFolder.Find(StudioEndpoints.ForRequest(httpContext, options), application) is not { } folder)
        {
            return StudioEndpoints.NotFound(StudioEndpoints.NoApplication);
        }

        if (StudioFolder.ReadManifest(folder) is not { Id: { } applicationId } manifest)
        {
            return StudioEndpoints.Problem(ProblemTypes.StateConflict, NoManifestId);
        }

        if (!HasJsonBody(httpContext.Request))
        {
            return UnsupportedBody();
        }

        var body = await ReadBodyAsync(httpContext.Request, cancellationToken);
        if (body is null || !TryReadSend(body, out var text, out var autoAccept))
        {
            return StudioEndpoints.Problem(ProblemTypes.InvalidRequest, "The body is not a valid authoring request.");
        }

        // The author must be connected by the rule of AI status, so a send with no usable AI connection stores nothing.
        var user = (await CurrentUsers.FindAsync(httpContext))!;
        if (!await AiReadiness.HasKeyAsync(options, dataSource, tenantId, user.Id, cancellationToken))
        {
            return StudioEndpoints.Problem(ProblemTypes.StateConflict, "You have no usable AI connection.");
        }

        var token = await exchange.ExchangeAsync(httpContext, cancellationToken);
        if (token.Outcome != AuthorTokenOutcome.Exchanged)
        {
            return TokenRefusal(token.Outcome);
        }

        // The engine answers last of the checks, so every refusal above comes first. It starts the request, and its document is stored with the row below.
        var id = Guid.CreateVersion7();
        var connection = await database.GetConnectionAsync(cancellationToken);
        var applicationAllowsAutoAccept = await StudioSettingsEndpoints.ReadAutoAcceptAsync(connection, null, applicationId, cancellationToken);
        string document;
        try
        {
            document = await StudioAuthoringRequestEngine.SendAsync(
                engine, engineSettings, time, id, text, applicationAllowsAutoAccept, autoAccept, cancellationToken);
        }
        catch (EngineCallException)
        {
            return SendUnavailable();
        }

        var outcome = await StoreNewAsync(
            connection,
            new NewRequest(
                id, applicationId, manifest.Name ?? application, user.Id, text, autoAccept, PlanningState, AuthoringRequest.StudioClient, null, null, null),
            document,
            transaction => AuthoringRequestTokens.StoreAsync(connection, transaction, values, tenantId!, id, token.RefreshToken!, cancellationToken),
            cancellationToken);
        if (outcome != StoreResult.Stored)
        {
            return SendUnavailable();
        }

        var response = await ReadAsync(connection, id, applicationId, application, steps: false, user.DisplayName, cancellationToken);
        return Results.Accepted(Location(application, id), response);
    }

    /// <summary>
    /// Stores a new request, which the send and the MCP server's <c>propose_plan</c> share, see <c>docs/reference/authoring-request-engine.md#states</c>. In one transaction it
    /// inserts the row, stores the engine's <paramref name="document"/> at revision 1, runs
    /// <paramref name="inTransaction"/> and appends the send's audit record, so a request that cannot be stored changes nothing. It checks and counts no quota.
    /// A request in <c>planning</c> stores its document with <see cref="AuthoringRequestEngineCommits.CommitAsync"/>, which derives the columns. A request in
    /// <c>awaitingApproval</c>, which only <c>propose_plan</c> stores, has a document in <c>new</c>, so it keeps the <c>state</c> the insert wrote, stores its document with the
    /// write that derives nothing and stores the author's Plan ready notice.
    /// </summary>
    internal static async Task<StoreResult> StoreNewAsync(
        NpgsqlConnection connection,
        NewRequest request,
        string document,
        Func<NpgsqlTransaction, Task>? inTransaction,
        CancellationToken cancellationToken)
    {
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        await InsertRowAsync(connection, transaction, request, partOf: null, partNumber: null, cancellationToken);

        // The document is the first one, so its revision is 1. The write throws before it touches the row, so an answer that cannot be stored changes nothing.
        bool stored;
        try
        {
            stored = request.State == AwaitingApprovalState
                ? await AuthoringRequestEngineCommits.WriteAsync(
                    connection, transaction, request.Id, 0, AuthoringRequestEngineCommits.Canonical(document), cancellationToken)
                : await AuthoringRequestEngineCommits.CommitAsync(
                    connection, transaction, request.Id, expectedRevision: 0, document, [], cancellationToken: cancellationToken);
        }
        catch (ArgumentException)
        {
            stored = false;
        }

        if (!stored)
        {
            await transaction.RollbackAsync(cancellationToken);
            return StoreResult.Unavailable;
        }

        if (request.State == AwaitingApprovalState)
        {
            await AuthoringRequestNotices.InsertAsync(
                transaction, AuthoringRequestNotice.PlanReady, request.Id, request.Author, request.ApplicationName, cancellationToken);
        }

        if (inTransaction is not null)
        {
            await inTransaction(transaction);
        }

        await AppendAuditAsync(transaction, request.Author, AuditActions.AuthoringRequestSent, request.ApplicationId, request.Id, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return StoreResult.Stored;
    }

    /// <summary>
    /// The one insert of a request row, which the send, <c>propose_plan</c> and the parts of a split share, see <c>docs/reference/authoring-request-storage.md#authoring-requests</c>.
    /// It writes no document: the caller stores the engine's first one at revision 1. A part gives the split request it belongs to and its 1-based place in the plan, and any other request
    /// gives null for both.
    /// </summary>
    internal static async Task InsertRowAsync(
        NpgsqlConnection connection, NpgsqlTransaction transaction, NewRequest request, Guid? partOf, int? partNumber, CancellationToken cancellationToken)
    {
        await using var insert = new NpgsqlCommand(
            """
            INSERT INTO axis.authoring_requests (id, application_id, application_name, author, text, state, auto_accept, sent_at, client, client_name, plan, title, part_of, part_number)
            VALUES (@id, @application, @applicationName, @author, @text, @state, @autoAccept, now(), @client, @clientName, @plan, @title, @partOf, @partNumber)
            """,
            connection,
            transaction);
        insert.Parameters.AddWithValue("id", request.Id);
        insert.Parameters.AddWithValue("application", request.ApplicationId);
        insert.Parameters.AddWithValue("applicationName", request.ApplicationName);
        insert.Parameters.AddWithValue("author", request.Author);
        insert.Parameters.AddWithValue("text", request.Text);
        insert.Parameters.AddWithValue("state", request.State);
        insert.Parameters.AddWithValue("autoAccept", request.AutoAccept);
        insert.Parameters.AddWithValue("client", request.Client);
        insert.Parameters.AddWithValue("clientName", (object?)request.ClientName ?? DBNull.Value);
        insert.Parameters.Add(new NpgsqlParameter("plan", NpgsqlDbType.Jsonb) { Value = (object?)request.Plan ?? DBNull.Value });
        insert.Parameters.AddWithValue("title", (object?)request.Title ?? DBNull.Value);
        insert.Parameters.Add(new NpgsqlParameter("partOf", NpgsqlDbType.Uuid) { Value = (object?)partOf ?? DBNull.Value });
        insert.Parameters.Add(new NpgsqlParameter("partNumber", NpgsqlDbType.Integer) { Value = (object?)partNumber ?? DBNull.Value });
        await insert.ExecuteNonQueryAsync(cancellationToken);
    }

    // The engine failed, refused the send or answered what cannot be stored. Nothing was written, and the title quotes nothing from the request.
    private static IResult SendUnavailable() =>
        StudioEndpoints.Problem(ProblemTypes.TemporarilyUnavailable, SendUnavailableTitle);

    internal static IResult TokenRefusal(AuthorTokenOutcome outcome) => outcome switch
    {
        AuthorTokenOutcome.NotOffered => StudioEndpoints.Problem(
            ProblemTypes.StateConflict, "This tenant cannot let the agent host act for an author."),
        AuthorTokenOutcome.Refused => StudioEndpoints.Problem(
            ProblemTypes.AuthenticationRequired, "Sign in again so the agent host can act for you."),
        AuthorTokenOutcome.NotAuthor => StudioEndpoints.Problem(
            ProblemTypes.NoGrant, "Your sign-in no longer holds the author role."),
        _ => StudioEndpoints.Problem(
            ProblemTypes.IdentityProviderUnavailable, "The identity provider did not answer. Try again later."),
    };

    private static async Task<IResult> ListAsync(
        string application, HttpContext httpContext, StudioOptions options, TenantDatabase database)
    {
        var (folder, refusal) = await StudioEndpoints.FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        var errors = new SortedDictionary<string, string[]>(StringComparer.Ordinal);
        var list = ListQuery<Row>.Read(httpContext.Request, _listColumns, errors);
        if (errors.Count > 0)
        {
            return ProblemAnswer.Invalid(ProblemTypes.InvalidRequest, errors);
        }

        if (StudioFolder.ReadManifest(folder) is not { Id: { } applicationId })
        {
            return Results.Ok(new AuthoringRequestListResponse([], list.Page, list.PageSize, 0));
        }

        var cancellationToken = httpContext.RequestAborted;
        var connection = await database.GetConnectionAsync(cancellationToken);
        var (rows, totalCount) = await ReadListAsync(connection, applicationId, list.Sql(), list.Page, list.PageSize, cancellationToken);
        var names = await UserProfiles.FindDisplayNamesAsync(connection, [.. rows.Select(row => row.Author).Distinct(StringComparer.Ordinal)], cancellationToken);
        return Results.Ok(new AuthoringRequestListResponse(
            [.. rows.Select(row => row.ToResponse(application, names.GetValueOrDefault(row.Author)))], list.Page, list.PageSize, totalCount));
    }

    // The rows come from a subquery that adds the author's name, so the column expressions of the list name plain columns. Each
    // reader is disposed before the next command, because Npgsql allows one open reader per connection.
    private static async Task<(List<Row> Rows, long TotalCount)> ReadListAsync(
        NpgsqlConnection connection, Guid applicationId, ListSql list, int page, int size, CancellationToken cancellationToken)
    {
        const string source =
            """
            (SELECT r.*, coalesce(p.display_name, r.author) AS author_name
            FROM axis.authoring_requests r LEFT JOIN axis.user_profiles p ON p.user_id = r.author
            WHERE r.application_id = @application) a
            """;
        var where = $"WHERE {list.Condition}";

        long totalCount;
        await using (var count = new NpgsqlCommand($"SELECT count(*) FROM {source} {where}", connection))
        {
            count.Parameters.AddWithValue("application", applicationId);
            list.AddTo(count);
            totalCount = (long)(await count.ExecuteScalarAsync(cancellationToken))!;
        }

        var order = list.Order is null ? "sent_at DESC, id DESC" : $"{list.Order}, sent_at DESC, id DESC";
        var rows = new List<Row>();
        await using var command = new NpgsqlCommand(
            $"""
            SELECT {Columns} FROM {source} {where}
            ORDER BY {order}
            LIMIT @limit OFFSET @offset
            """,
            connection);
        command.Parameters.AddWithValue("application", applicationId);
        list.AddTo(command);
        command.Parameters.AddWithValue("limit", size);
        command.Parameters.AddWithValue("offset", (long)(page - 1) * size);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            rows.Add(ReadRow(reader));
        }

        return (rows, totalCount);
    }

    private static async Task<IResult> GetAsync(
        string application, string id, HttpContext httpContext, StudioOptions options, TenantDatabase database)
    {
        var (folder, refusal) = await StudioEndpoints.FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        var cancellationToken = httpContext.RequestAborted;
        if (!Guid.TryParseExact(id, "D", out var requestId) || StudioFolder.ReadManifest(folder) is not { Id: { } applicationId })
        {
            return NoRequest();
        }

        var connection = await database.GetConnectionAsync(cancellationToken);
        return await ReadAsync(connection, requestId, applicationId, application, steps: true, fallbackName: null, cancellationToken) is { } response
            ? Results.Ok(response)
            : NoRequest();
    }

    private static async Task<IResult> DiffAsync(
        string application,
        string id,
        string? cursor,
        HttpContext httpContext,
        StudioOptions options,
        IStudioWriteLock writeLock,
        PackageCatalog packages,
        ModuleCatalog modules,
        TenantDatabase database)
    {
        var (folder, refusal) = await StudioEndpoints.FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        var cancellationToken = httpContext.RequestAborted;
        if (!Guid.TryParseExact(id, "D", out var requestId) || StudioFolder.ReadManifest(folder) is not { Id: { } applicationId })
        {
            return NoRequest();
        }

        var connection = await database.GetConnectionAsync(cancellationToken);
        string? author = null;
        string? state = null;
        Guid? draftId = null;
        await using (var find = new NpgsqlCommand(
            "SELECT author, state, draft_id FROM axis.authoring_requests WHERE id = @id AND application_id = @application", connection))
        {
            find.Parameters.AddWithValue("id", requestId);
            find.Parameters.AddWithValue("application", applicationId);
            await using var reader = await find.ExecuteReaderAsync(cancellationToken);
            if (await reader.ReadAsync(cancellationToken))
            {
                author = reader.GetString(0);
                state = reader.GetString(1);
                draftId = reader.IsDBNull(2) ? null : reader.GetGuid(2);
            }
        }

        if (author is null)
        {
            return NoRequest();
        }

        if (draftId is not { } draft)
        {
            return StudioEndpoints.NotFound(NoChanges);
        }

        if (state == "accepted")
        {
            return await AcceptedDiffAsync(applicationId, draft, cursor, folder, httpContext, options, connection, packages, modules, cancellationToken);
        }

        var names = await UserProfiles.FindDisplayNamesAsync(connection, [author], cancellationToken);
        var drafts = StudioDrafts.For(
            StudioEndpoints.ForRequest(httpContext, options).RevisionsPath, folder, author, names.GetValueOrDefault(author) ?? author, writeLock);
        if (drafts is null)
        {
            return StudioEndpoints.NotFound(NoChanges);
        }

        var outcome = await drafts.DiffAsync(draft.ToString("D"), cursor, cancellationToken);
        return outcome.Refusal switch
        {
            null => await DraftPageAsync(drafts, draft.ToString("D"), outcome.Value!, packages, modules, cancellationToken),
            StudioWriteRefusal.Unavailable => StudioEndpoints.Problem(ProblemTypes.WriteLockUnavailable, StudioEndpoints.WriteLockUnavailable),
            StudioWriteRefusal.DoesNotApply => StudioEndpoints.Problem(ProblemTypes.InvalidRequest, StudioRevisionEndpoints.ForeignCursor),
            _ => StudioEndpoints.NotFound(NoChanges),
        };
    }

    // A page of the draft's diff with the titles of each resource. A layer file's entry also answers its module resource, from the
    // draft's start commit and from the page's tip, so the files at the start are read when the page has a layer file or a removed one.
    private static async Task<IResult> DraftPageAsync(
        StudioDrafts drafts,
        string draft,
        StudioDraftDiff page,
        PackageCatalog packages,
        ModuleCatalog modules,
        CancellationToken cancellationToken)
    {
        var tip = await drafts.FilesAsync(draft, page.Tip, cancellationToken);
        var hasLayer = page.Resources.Any(change => change.Target is not null);
        var start = hasLayer || page.Resources.Any(change => change.Change == "removed")
            ? await drafts.FilesAsync(draft, page.Start, cancellationToken)
            : null;
        if ((start?.Refusal ?? tip.Refusal) is { } refusal)
        {
            return refusal == StudioWriteRefusal.Unavailable
                ? StudioEndpoints.Problem(ProblemTypes.WriteLockUnavailable, StudioEndpoints.WriteLockUnavailable)
                : StudioEndpoints.NotFound(NoChanges);
        }

        var titled = StudioDraftDiffs.Title(page, tip.Value!, start?.Value);
        var startSide = hasLayer ? new StudioModuleSide(start!.Value!, packages, modules) : null;
        var tipSide = hasLayer ? new StudioModuleSide(tip.Value!, packages, modules) : null;
        return Results.Ok(new AuthoringRequestDraftDiff(
            titled.Start,
            titled.Tip,
            [.. titled.Resources.Select(change => new AuthoringRequestDraftEntry(
                change.File, change.Change, change.Id, change.Kind, change.Name, change.Before, change.After, change.Target, change.Titles,
                change.Target is null ? null : StudioModuleLayers.Change(change.Target, startSide!, tipSide!, modules)))],
            titled.Cursor));
    }

    // The changes of the revision the draft's newest succeeded accept made, with the titles of each resource, in one page.
    private static async Task<IResult> AcceptedDiffAsync(
        Guid applicationId,
        Guid draftId,
        string? cursor,
        string folder,
        HttpContext httpContext,
        StudioOptions options,
        NpgsqlConnection connection,
        PackageCatalog packages,
        ModuleCatalog modules,
        CancellationToken cancellationToken)
    {
        if (cursor is not null)
        {
            return StudioEndpoints.Problem(ProblemTypes.InvalidRequest, StudioRevisionEndpoints.ForeignCursor);
        }

        Guid? accept;
        await using (var find = new NpgsqlCommand(
            """
            SELECT id FROM axis.publish_requests
            WHERE application_id = @application AND kind = 'accept' AND draft_id = @draft AND status = 'succeeded'
            ORDER BY finished_at DESC NULLS LAST LIMIT 1
            """,
            connection))
        {
            find.Parameters.AddWithValue("application", applicationId);
            find.Parameters.AddWithValue("draft", draftId);
            accept = await find.ExecuteScalarAsync(cancellationToken) as Guid?;
        }

        if (accept is not { } acceptId || await StudioEndpoints.RevisionsAsync(httpContext, options, folder) is not { } revisions)
        {
            return StudioEndpoints.NotFound(NoChanges);
        }

        var list = revisions.List();
        var request = acceptId.ToString("D");
        var index = -1;
        for (var i = 0; i < list.Count; i++)
        {
            if (string.Equals(list[i].Request, request, StringComparison.Ordinal))
            {
                index = i;
                break;
            }
        }

        if (index < 0 || index + 1 >= list.Count || revisions.Diff(list[index].Id) is not { } diff)
        {
            return StudioEndpoints.NotFound(NoChanges);
        }

        var tipMain = revisions.Main(list[index].Id);
        var parentMain = revisions.Main(list[index + 1].Id);
        var tip = JsonFiles(tipMain);
        var parent = JsonFiles(parentMain);
        var titles = StudioResourceTitles.Read(StudioFolder.Resources(tip));
        var removedTitles = StudioResourceTitles.Read(StudioFolder.Resources(parent));
        var parentSide = new StudioModuleSide(parentMain?.Files ?? [], packages, modules);
        var tipSide = new StudioModuleSide(tipMain?.Files ?? [], packages, modules);
        var resources = diff.Resources
            .Select(change => new AuthoringRequestDiffEntry(
                change.File, change.Change, change.Id, change.Kind, change.Name, change.Before, change.After, change.Target,
                StudioResourceTitles.For(change, titles, removedTitles),
                change.Target is null ? null : StudioModuleLayers.Change(change.Target, parentSide, tipSide, modules)))
            .ToList();
        return Results.Ok(new AuthoringRequestRevisionDiff(list[index + 1].Id, list[index].Id, resources, null));
    }

    private static IReadOnlyList<(string File, byte[] Bytes)> JsonFiles(StudioMain? main) =>
        [.. (main?.Files ?? []).Where(file => file.File.EndsWith(".json", StringComparison.Ordinal))];

    // The author's checks come before the body and the state, so a person who may not act learns nothing about either.
    private static async Task<IResult> ChangeAsync(
        Action action,
        string application,
        string id,
        HttpContext httpContext,
        StudioOptions options,
        TenantDatabase database,
        EngineClient engine,
        EngineSettings engineSettings,
        TimeProvider time,
        IAuthorTokenExchange exchange,
        SensitiveValues values,
        ITenantContextAccessor tenants)
    {
        var (folder, refusal) = await StudioEndpoints.FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        var cancellationToken = httpContext.RequestAborted;
        if (!Guid.TryParseExact(id, "D", out var requestId) || StudioFolder.ReadManifest(folder) is not { Id: { } applicationId } manifest)
        {
            return NoRequest();
        }

        var user = (await CurrentUsers.FindAsync(httpContext))!;
        var connection = await database.GetConnectionAsync(cancellationToken);
        var author = await FindAuthorAsync(connection, requestId, applicationId, cancellationToken);
        if (author is null)
        {
            return NoRequest();
        }

        if (!string.Equals(author, user.Id, StringComparison.Ordinal))
        {
            return StudioEndpoints.Problem(ProblemTypes.NoGrant, NotTheAuthor);
        }

        string? comment = null;
        if (action is Action.ChangePlan or Action.RequestChanges)
        {
            if (!HasJsonBody(httpContext.Request))
            {
                return UnsupportedBody();
            }

            if (await ReadBodyAsync(httpContext.Request, cancellationToken) is not { } body || !TryReadComment(body, out comment))
            {
                return StudioEndpoints.Problem(ProblemTypes.InvalidRequest, "The body is not a valid comment.");
            }
        }

        if (action == Action.RequestChanges)
        {
            var outcome = await RequestChangesAsync(
                connection, engine, engineSettings, time, applicationId, requestId, user.Id, comment!, cancellationToken);
            return outcome switch
            {
                RequestChangesOutcome.NotReady => StudioEndpoints.Problem(ProblemTypes.StateConflict, NotInState),
                RequestChangesOutcome.AcceptPending => StudioEndpoints.Problem(ProblemTypes.StateConflict, AcceptPendingTitle),
                RequestChangesOutcome.NoEngineState => StudioEndpoints.Problem(ProblemTypes.StateConflict, NoEngineState),
                RequestChangesOutcome.EngineUnavailable => EngineUnavailable(),
                RequestChangesOutcome.Moved => StudioEndpoints.Problem(ProblemTypes.StateConflict, RequestMovedTitle),
                _ => Results.Ok(await ReadAsync(connection, requestId, applicationId, application, steps: false, user.DisplayName, cancellationToken)),
            };
        }

        StudioAuthoringRequestEngine.Answers? answers = null;
        if (action == Action.Answer)
        {
            if (!HasJsonBody(httpContext.Request))
            {
                return UnsupportedBody();
            }

            if (await ReadBodyAsync(httpContext.Request, cancellationToken) is not { } body || !TryReadAnswers(body, out answers))
            {
                return StudioEndpoints.Problem(ProblemTypes.InvalidRequest, "The body is not a valid answer.");
            }
        }

        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        string? state = null;
        Guid? draftId = null;
        string? document = null;
        long revision = 0;
        var requestAsksAutoAccept = false;
        var client = AuthoringRequest.StudioClient;
        await using (var lockRow = new NpgsqlCommand(
            "SELECT state, draft_id, engine_state::text, engine_revision, auto_accept, client FROM axis.authoring_requests WHERE id = @id FOR UPDATE", connection, transaction))
        {
            lockRow.Parameters.AddWithValue("id", requestId);
            await using var reader = await lockRow.ExecuteReaderAsync(cancellationToken);
            if (await reader.ReadAsync(cancellationToken))
            {
                state = reader.GetString(0);
                draftId = reader.IsDBNull(1) ? null : reader.GetGuid(1);
                document = reader.IsDBNull(2) ? null : reader.GetString(2);
                revision = reader.GetInt64(3);
                requestAsksAutoAccept = reader.GetBoolean(4);
                client = reader.GetString(5);
            }
        }

        Guid? conflictedAccept = null;
        if (action == Action.Retry && state == "ready" && draftId is { } conflictedDraft)
        {
            conflictedAccept = await LastAcceptConflictedAsync(connection, transaction, applicationId, conflictedDraft, cancellationToken);
        }

        var allowed = action switch
        {
            Action.Drop => state is not (null or "accepted" or "dropped"),
            Action.Accept => state == "ready" && draftId is not null,
            Action.Retry => conflictedAccept is not null,
            _ => state == "awaitingApproval",
        };
        if (!allowed)
        {
            await transaction.RollbackAsync(cancellationToken);
            return StudioEndpoints.Problem(ProblemTypes.StateConflict, NotInState);
        }

        if (action == Action.Accept)
        {
            return await AcceptAsync(application, applicationId, draftId!.Value, name: manifest.Name ?? application, user, connection, transaction, cancellationToken);
        }

        if (document is null)
        {
            await transaction.RollbackAsync(cancellationToken);
            return StudioEndpoints.Problem(ProblemTypes.StateConflict, NoEngineState);
        }

        // An answer needs an open question of the work in the document, see docs/reference/authoring-request-engine.md#what-the-engine-adds, and answers that fit it.
        if (action == Action.Answer)
        {
            var open = JsonNode.Parse(document) is JsonObject parsed ? EngineRequestState.OpenQuestions(parsed) : null;
            if (open is null)
            {
                await transaction.RollbackAsync(cancellationToken);
                return StudioEndpoints.Problem(ProblemTypes.StateConflict, NotInState);
            }

            if (!Fits(answers!.Items, open))
            {
                await transaction.RollbackAsync(cancellationToken);
                return StudioEndpoints.Problem(ProblemTypes.InvalidRequest, "The answers do not fit AI's questions.");
            }
        }

        // The document path reads under the lock above and releases it before the engine answers, so the row is free for the agent host meanwhile.
        var applicationAllowsAutoAccept = await StudioSettingsEndpoints.ReadAutoAcceptAsync(connection, transaction, applicationId, cancellationToken);
        await transaction.RollbackAsync(cancellationToken);
        return await ChangeWithEngineAsync(
            action, application, applicationId, requestId, user, comment, answers, document, revision, applicationAllowsAutoAccept, requestAsksAutoAccept, conflictedAccept,
            client, httpContext, connection, engine, engineSettings, time, exchange, values, tenants, cancellationToken);
    }

    // The change of a request that has an engine state document, see docs/reference/authoring-request-engine.md#events. The checks and the lock are
    // done and released. The route sends its events, then commits the engine's answer, fenced by the revision it read, with its step row, its audit record and
    // approved_at in one transaction. The engine's actions stay in the document for the agent host's turns, so the claim and the draft are not touched.
    private static async Task<IResult> ChangeWithEngineAsync(
        Action action,
        string application,
        Guid applicationId,
        Guid requestId,
        CurrentUserResponse user,
        string? comment,
        StudioAuthoringRequestEngine.Answers? answers,
        string document,
        long revision,
        bool applicationAllowsAutoAccept,
        bool requestAsksAutoAccept,
        Guid? conflictedAccept,
        string client,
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
        // The drop of a split request drops its parts, see docs/reference/authoring-requests.md#routes, and sends nothing to its own document.
        if (action == Action.Drop && await StudioAuthoringRequestSplit.HasPartsAsync(connection, requestId, cancellationToken))
        {
            return await StudioAuthoringRequestSplit.DropPartsAsync(
                application, applicationId, requestId, user, applicationAllowsAutoAccept, connection, engine, engineSettings, time, cancellationToken);
        }

        // The approval of an outside app's plan, see docs/reference/authoring-requests.md#routes: the request's client is not studio.
        var outside = action == Action.Approve && client != AuthoringRequest.StudioClient;
        AuthorTokenExchangeResult? token = null;
        if (outside)
        {
            // The checks and the state are done, so a wrong state never calls the realm. The row lock is released, so none is held during the call.
            token = await exchange.ExchangeAsync(httpContext, cancellationToken);
            if (token.Outcome != AuthorTokenOutcome.Exchanged)
            {
                return TokenRefusal(token.Outcome);
            }
        }

        var kind = action switch
        {
            Action.Approve => outside ? StudioAuthoringRequestEngine.Event.Go : StudioAuthoringRequestEngine.Event.Approve,
            Action.ChangePlan => StudioAuthoringRequestEngine.Event.ChangePlan,
            Action.Answer => StudioAuthoringRequestEngine.Event.Answer,
            Action.Retry => StudioAuthoringRequestEngine.Event.Retry,
            _ => StudioAuthoringRequestEngine.Event.Drop,
        };

        string next;
        try
        {
            next = await StudioAuthoringRequestEngine.StepAsync(
                engine, engineSettings, time, kind, requestId, user.Id, document, applicationAllowsAutoAccept, requestAsksAutoAccept, conflictedAccept, answers, cancellationToken);
        }
        catch (EngineCallException)
        {
            return EngineUnavailable();
        }

        // The engine asks for createParts after the approval of a plan that is too large, and no turn carries it out: the route does, with a token for each part, see
        // docs/reference/authoring-request-engine.md#actions. A plan without parts takes the path below.
        if (action == Action.Approve
            && !outside
            && JsonNode.Parse(next) is JsonObject approved
            && EngineRequestState.PendingCreateParts(approved) is { } createParts)
        {
            return await StudioAuthoringRequestSplit.ApproveAsync(
                application, applicationId, requestId, user, next, createParts, revision, applicationAllowsAutoAccept, httpContext, connection, engine, engineSettings, time, exchange, values, tenants, cancellationToken);
        }

        IReadOnlyList<EngineStepRow> steps = action switch
        {
            Action.ChangePlan => [new EngineStepRow("planChange", InputSummary: comment)],
            // The chosen options and the note as JSON text, see docs/reference/authoring-requests.md#steps.
            Action.Answer => [new EngineStepRow("answer", InputSummary: new JsonObject { ["answers"] = answers!.Items.DeepClone(), ["note"] = answers.Note }.ToJsonString())],
            Action.Retry => [new EngineStepRow("retry")],
            _ => [],
        };
        await using var commit = await connection.BeginTransactionAsync(cancellationToken);
        bool committed;
        try
        {
            committed = await AuthoringRequestEngineCommits.CommitAsync(connection, commit, requestId, revision, next, steps, cancellationToken: cancellationToken);
        }
        catch (ArgumentException)
        {
            // The commit throws before it writes, so an answer that cannot be stored changes nothing.
            await commit.RollbackAsync(cancellationToken);
            return EngineUnavailable();
        }

        if (!committed)
        {
            await commit.RollbackAsync(cancellationToken);
            return StudioEndpoints.Problem(ProblemTypes.StateConflict, RequestMovedTitle);
        }

        switch (action)
        {
            case Action.Approve:
                await ExecuteAsync(
                    "UPDATE axis.authoring_requests SET approved_at = now() WHERE id = @id", connection, commit, requestId, cancellationToken);
                if (outside
                    && !await AuthoringRequestTokens.StoreAsync(connection, commit, values, tenants.Current!.TenantId, requestId, token!.RefreshToken!, cancellationToken))
                {
                    await commit.RollbackAsync(cancellationToken);
                    return EngineUnavailable();
                }

                await AppendAuditAsync(commit, user.Id, AuditActions.AuthoringRequestApproved, applicationId, requestId, cancellationToken);
                break;
            case Action.Drop:
                await AppendAuditAsync(commit, user.Id, AuditActions.AuthoringRequestDropped, applicationId, requestId, cancellationToken);
                break;
        }

        await commit.CommitAsync(cancellationToken);
        return Results.Ok(await ReadAsync(connection, requestId, applicationId, application, steps: false, user.DisplayName, cancellationToken));
    }

    /// <summary>The id of the author of the request of the application, or null when the application has no such request.</summary>
    internal static async Task<string?> FindAuthorAsync(NpgsqlConnection connection, Guid requestId, Guid applicationId, CancellationToken cancellationToken)
    {
        await using var find = new NpgsqlCommand(
            "SELECT author FROM axis.authoring_requests WHERE id = @id AND application_id = @application", connection);
        find.Parameters.AddWithValue("id", requestId);
        find.Parameters.AddWithValue("application", applicationId);
        return await find.ExecuteScalarAsync(cancellationToken) as string;
    }

    /// <summary>How <see cref="RequestChangesAsync"/> ended. <see cref="Changed"/> is the only one that stored anything.</summary>
    internal enum RequestChangesOutcome
    {
        NotReady,
        AcceptPending,
        NoEngineState,
        EngineUnavailable,
        Moved,
        Changed,
    }

    // The request-changes path, shared by the route and the MCP server's request_changes tool, see docs/reference/authoring-requests.md#routes (Requesting changes) and
    // docs/reference/mcp-server.md#tools. The caller has checked the request, its author and the comment, in that order. This locks the row and reads it, refuses unless
    // it is ready with no accept pending and with an engine document, and releases the lock before the engine answers, so the row is free for the agent host meanwhile.
    // It then sends changesRequested and commits the engine's answer with a changeRequest step, fenced by the revision it read.
    internal static async Task<RequestChangesOutcome> RequestChangesAsync(
        NpgsqlConnection connection,
        EngineClient engine,
        EngineSettings engineSettings,
        TimeProvider time,
        Guid applicationId,
        Guid requestId,
        string userId,
        string comment,
        CancellationToken cancellationToken)
    {
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        string? state = null;
        Guid? draftId = null;
        string? document = null;
        long revision = 0;
        var requestAsksAutoAccept = false;
        await using (var lockRow = new NpgsqlCommand(
            "SELECT state, draft_id, engine_state::text, engine_revision, auto_accept FROM axis.authoring_requests WHERE id = @id FOR UPDATE", connection, transaction))
        {
            lockRow.Parameters.AddWithValue("id", requestId);
            await using var reader = await lockRow.ExecuteReaderAsync(cancellationToken);
            if (await reader.ReadAsync(cancellationToken))
            {
                state = reader.GetString(0);
                draftId = reader.IsDBNull(1) ? null : reader.GetGuid(1);
                document = reader.IsDBNull(2) ? null : reader.GetString(2);
                revision = reader.GetInt64(3);
                requestAsksAutoAccept = reader.GetBoolean(4);
            }
        }

        if (state != "ready")
        {
            await transaction.RollbackAsync(cancellationToken);
            return RequestChangesOutcome.NotReady;
        }

        if (draftId is { } pendingDraft && await FindPendingAcceptAsync(connection, transaction, pendingDraft, cancellationToken) is not null)
        {
            await transaction.RollbackAsync(cancellationToken);
            return RequestChangesOutcome.AcceptPending;
        }

        if (document is null)
        {
            await transaction.RollbackAsync(cancellationToken);
            return RequestChangesOutcome.NoEngineState;
        }

        var applicationAllowsAutoAccept = await StudioSettingsEndpoints.ReadAutoAcceptAsync(connection, transaction, applicationId, cancellationToken);
        await transaction.RollbackAsync(cancellationToken);

        string next;
        try
        {
            next = await StudioAuthoringRequestEngine.StepAsync(
                engine,
                engineSettings,
                time,
                StudioAuthoringRequestEngine.Event.RequestChanges,
                requestId,
                userId,
                document,
                applicationAllowsAutoAccept,
                requestAsksAutoAccept,
                conflictedAccept: null,
                answers: null,
                cancellationToken);
        }
        catch (EngineCallException)
        {
            return RequestChangesOutcome.EngineUnavailable;
        }

        await using var commit = await connection.BeginTransactionAsync(cancellationToken);
        bool committed;
        try
        {
            committed = await AuthoringRequestEngineCommits.CommitAsync(
                connection, commit, requestId, revision, next, [new EngineStepRow("changeRequest", InputSummary: comment)], cancellationToken: cancellationToken);
        }
        catch (ArgumentException)
        {
            // The commit throws before it writes, so an answer that cannot be stored changes nothing.
            await commit.RollbackAsync(cancellationToken);
            return RequestChangesOutcome.EngineUnavailable;
        }

        if (!committed)
        {
            await commit.RollbackAsync(cancellationToken);
            return RequestChangesOutcome.Moved;
        }

        await commit.CommitAsync(cancellationToken);
        return RequestChangesOutcome.Changed;
    }

    // The engine failed, refused the event or answered what cannot be stored. Nothing was written, and the title quotes nothing from the request.
    internal static IResult EngineUnavailable() =>
        StudioEndpoints.Problem(ProblemTypes.TemporarilyUnavailable, EngineUnavailableTitle);

    // Queues the accept of the request's draft. It changes no authoring request: the publisher moves the request to accepted when the accept succeeds.
    private static async Task<IResult> AcceptAsync(
        string application,
        Guid applicationId,
        Guid draftId,
        string name,
        CurrentUserResponse user,
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        CancellationToken cancellationToken)
    {
        if (await FindPendingAcceptAsync(connection, transaction, draftId, cancellationToken) is not null)
        {
            await transaction.RollbackAsync(cancellationToken);
            return StudioEndpoints.Problem(ProblemTypes.StateConflict, AcceptPendingTitle);
        }

        var id = Guid.CreateVersion7();
        await StudioPublishEndpoints.InsertRequestAsync(
            connection, id, "accept", applicationId, "tenant", snapshot: null, releaseId: null, label: null, note: null, user.Id, scenarioNames: null, draftId,
            folder: application, client: "studio", package: null, operation: null, input: null, cancellationToken);
        await transaction.CommitAsync(cancellationToken);

        var response = await StudioPublishEndpoints.ReadResponseAsync(connection, applicationId, id, name, cancellationToken);
        return Results.Accepted($"/api/studio/apps/{Uri.EscapeDataString(application)}/requests/{id:D}", response);
    }

    /// <summary>The accept of the draft that is queued or running, or null. The route and <c>accept_draft</c> both queue only when there is none.</summary>
    internal static async Task<Guid?> FindPendingAcceptAsync(
        NpgsqlConnection connection, NpgsqlTransaction transaction, Guid draftId, CancellationToken cancellationToken)
    {
        await using var check = new NpgsqlCommand(
            "SELECT id FROM axis.publish_requests WHERE kind = 'accept' AND draft_id = @draft AND status IN ('queued', 'running') LIMIT 1",
            connection,
            transaction);
        check.Parameters.AddWithValue("draft", draftId);
        return await check.ExecuteScalarAsync(cancellationToken) as Guid?;
    }

    // The id of the newest accept of the draft when it failed with AXC0377, else null, see docs/reference/authoring-requests.md#routes.
    private static async Task<Guid?> LastAcceptConflictedAsync(
        NpgsqlConnection connection, NpgsqlTransaction transaction, Guid applicationId, Guid draftId, CancellationToken cancellationToken)
    {
        await using var check = new NpgsqlCommand(
            """
            SELECT id, status = 'failed' AND diagnostics @> jsonb_build_array(jsonb_build_object('code', @code::text))
            FROM axis.publish_requests
            WHERE application_id = @application AND kind = 'accept' AND draft_id = @draft
            ORDER BY requested_at DESC, id DESC
            LIMIT 1
            """,
            connection,
            transaction);
        check.Parameters.AddWithValue("application", applicationId);
        check.Parameters.AddWithValue("draft", draftId);
        check.Parameters.AddWithValue("code", DiagnosticCodes.AcceptConflict);
        await using var reader = await check.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken) && !reader.IsDBNull(1) && reader.GetBoolean(1) ? reader.GetGuid(0) : null;
    }

    private static async Task ExecuteAsync(
        string sql, NpgsqlConnection connection, NpgsqlTransaction transaction, Guid id, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(sql, connection, transaction);
        command.Parameters.AddWithValue("id", id);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    internal static Task AppendAuditAsync(
        NpgsqlTransaction transaction, string actor, string action, Guid applicationId, Guid requestId, CancellationToken cancellationToken) =>
        AuditRecords.AppendAsync(
            transaction,
            new AuditEntry(actor, action, applicationId, null, null, null, new JsonObject { ["requestId"] = requestId.ToString("D") }),
            cancellationToken);

    internal static async Task<AuthoringRequestResponse?> ReadAsync(
        NpgsqlConnection connection, Guid id, Guid applicationId, string application, bool steps, string? fallbackName, CancellationToken cancellationToken)
    {
        Row row;
        await using (var command = new NpgsqlCommand(
            $"SELECT {Columns} FROM axis.authoring_requests WHERE id = @id AND application_id = @application", connection))
        {
            command.Parameters.AddWithValue("id", id);
            command.Parameters.AddWithValue("application", applicationId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            if (!await reader.ReadAsync(cancellationToken))
            {
                return null;
            }

            row = ReadRow(reader);
        }

        var items = new List<AuthoringRequestStepResponse>();
        var models = new List<string?>();
        if (steps)
        {
            await using var command = new NpgsqlCommand(
                """
                SELECT kind, input_summary, outcome, tokens, started_at, finished_at, checks, resource, model
                FROM axis.authoring_request_steps WHERE request_id = @id ORDER BY ordinal
                """,
                connection);
            command.Parameters.AddWithValue("id", id);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                items.Add(new AuthoringRequestStepResponse(
                    reader.GetString(0),
                    reader.IsDBNull(1) ? null : reader.GetString(1),
                    reader.IsDBNull(2) ? null : reader.GetString(2),
                    reader.GetInt64(3),
                    reader.GetFieldValue<DateTimeOffset>(4),
                    reader.IsDBNull(5) ? null : reader.GetFieldValue<DateTimeOffset>(5),
                    reader.IsDBNull(6) ? null : JsonDocument.Parse(reader.GetString(6)).RootElement.Clone(),
                    reader.IsDBNull(7) ? null : JsonDocument.Parse(reader.GetString(7)).RootElement.Clone()));
                models.Add(reader.IsDBNull(8) ? null : reader.GetString(8));
            }
        }

        var names = await UserProfiles.FindDisplayNamesAsync(connection, [row.Author], cancellationToken);
        var response = row.ToResponse(application, names.GetValueOrDefault(row.Author) ?? fallbackName);
        if (!steps)
        {
            return response;
        }

        // Only the read route answers a split request's parts and a part's links, see docs/reference/authoring-requests.md#routes.
        var links = await StudioAuthoringRequestSplit.ReadLinksAsync(connection, id, applicationId, cancellationToken);
        var coAuthors = CoAuthorsOf(row.Client, row.ClientName, models);
        response = response with { Parts = links.Parts, PartOf = links.PartOf, BlockedBy = links.BlockedBy, Blocking = links.Blocking, CoAuthors = coAuthors };

        // Only the read route reads the state document, so a list page loads none. The pause and the diagnosis come from it, see docs/reference/authoring-requests.md#routes.
        string? document;
        await using (var command = new NpgsqlCommand("SELECT engine_state::text FROM axis.authoring_requests WHERE id = @id", connection))
        {
            command.Parameters.AddWithValue("id", id);
            document = await command.ExecuteScalarAsync(cancellationToken) as string;
        }

        return JsonNode.Parse(document ?? "null") is JsonObject state
            ? response with
            {
                Steps = items,
                PausedUntil = EngineRequestState.PausedUntil(state, items.LastOrDefault()?.Outcome),
                Diagnosing = EngineRequestState.Diagnosing(state),
            }
            : response with { Steps = items };
    }

    // The AIs that worked on a request, in the order they first worked, see docs/reference/authoring-requests.md#routes. An outside app comes first, by its registered name or else its client id, because it
    // proposes the plan before any step runs. The models of the steps follow in step order. A name is listed once.
    internal static IReadOnlyList<string> CoAuthorsOf(string client, string? clientName, IEnumerable<string?> models)
    {
        ArgumentNullException.ThrowIfNull(models);

        var names = new List<string>();
        if (client != AuthoringRequest.StudioClient)
        {
            names.Add(clientName ?? client);
        }

        names.AddRange(models.OfType<string>());
        return [.. names.Distinct(StringComparer.Ordinal)];
    }

    private static Row ReadRow(NpgsqlDataReader reader) => new(
        reader.GetGuid(0),
        reader.GetString(1),
        reader.GetString(2),
        reader.IsDBNull(3) ? null : reader.GetString(3),
        reader.GetString(4),
        reader.IsDBNull(5) ? null : reader.GetString(5),
        reader.GetInt32(6),
        reader.GetInt64(7),
        reader.GetBoolean(8),
        reader.GetFieldValue<DateTimeOffset>(9),
        reader.IsDBNull(10) ? null : reader.GetFieldValue<DateTimeOffset>(10),
        reader.IsDBNull(11) ? null : reader.GetFieldValue<DateTimeOffset>(11),
        reader.IsDBNull(12) ? null : reader.GetGuid(12),
        reader.GetString(13),
        reader.IsDBNull(14) ? null : reader.GetString(14));

    private static bool HasJsonBody(HttpRequest request) =>
        MediaTypeHeaderValue.TryParse(request.ContentType, out var mediaType)
        && mediaType.MediaType.Equals("application/json", StringComparison.OrdinalIgnoreCase);

    private static async Task<JsonObject?> ReadBodyAsync(HttpRequest request, CancellationToken cancellationToken)
    {
        try
        {
            return await JsonNode.ParseAsync(request.Body, cancellationToken: cancellationToken) as JsonObject;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>The rule of a request's words: not blank and at most 4000 characters, as the send and <c>propose_plan</c> check them.</summary>
    internal static bool IsValidText(string text) => !string.IsNullOrWhiteSpace(text) && text.Length <= MaxText;

    // Only text, a non-blank string within the limit, and autoAccept, a boolean.
    private static bool TryReadSend(JsonObject body, out string text, out bool autoAccept)
    {
        text = string.Empty;
        autoAccept = false;
        if (body.Any(pair => pair.Key is not ("text" or "autoAccept")))
        {
            return false;
        }

        if (body["text"] is not JsonValue textValue
            || !textValue.TryGetValue<string>(out var value)
            || !IsValidText(value))
        {
            return false;
        }

        text = value;
        if (body.ContainsKey("autoAccept"))
        {
            return body["autoAccept"] is JsonValue flag && flag.TryGetValue(out autoAccept);
        }

        return true;
    }

    // Only comment, a string of 1 to 2000 characters.
    private static bool TryReadComment(JsonObject body, out string? comment)
    {
        comment = null;
        return body.Count == 1 && TryReadWords(body, "comment", out comment);
    }

    // Only answers, a non-empty array of { question, option } with both numbers whole and from 1, and a note of 1 to 2000 characters when it is present.
    private static bool TryReadAnswers(JsonObject body, out StudioAuthoringRequestEngine.Answers? answers)
    {
        answers = null;
        string? note = null;
        if (body.Any(pair => pair.Key is not ("answers" or "note"))
            || body["answers"] is not JsonArray { Count: > 0 } items
            || (body.ContainsKey("note") && !TryReadWords(body, "note", out note)))
        {
            return false;
        }

        var copy = new JsonArray();
        foreach (var item in items)
        {
            if (item is not JsonObject { Count: 2 } answer
                || !TryReadNumber(answer, "question", out var question)
                || !TryReadNumber(answer, "option", out var option))
            {
                return false;
            }

            copy.Add(new JsonObject { ["question"] = question, ["option"] = option });
        }

        answers = new StudioAuthoringRequestEngine.Answers(copy, note);
        return true;
    }

    /// <summary>Whether a comment or a note is 1 to 2,000 characters, see <c>docs/reference/authoring-requests.md#routes</c>. The routes and the MCP server's <c>request_changes</c> share it.</summary>
    internal static bool IsValidComment(string text) => text.Length is > 0 and <= MaxComment;

    // The words of a reply: the named field of the body as a string of 1 to 2000 characters. The comment and the note of an answer share it.
    private static bool TryReadWords(JsonObject body, string name, out string? words)
    {
        words = null;
        if (body[name] is not JsonValue value || !value.TryGetValue<string>(out var text) || !IsValidComment(text))
        {
            return false;
        }

        words = text;
        return true;
    }

    private static bool TryReadNumber(JsonObject node, string name, out int number)
    {
        number = 0;
        return node[name] is JsonValue value && value.TryGetValue(out number) && number >= 1;
    }

    // Whether the answers fit the open questions: each question from 1 to the count once, and each option from 1 to the number of that question's options.
    private static bool Fits(JsonArray answers, JsonArray questions)
    {
        if (answers.Count != questions.Count)
        {
            return false;
        }

        var seen = new HashSet<int>();
        foreach (var answer in answers.OfType<JsonObject>())
        {
            var question = answer["question"]!.GetValue<int>();
            var option = answer["option"]!.GetValue<int>();
            if (question > questions.Count
                || !seen.Add(question)
                || questions[question - 1]?["options"] is not JsonArray options
                || option > options.Count)
            {
                return false;
            }
        }

        return true;
    }

    private static string Location(string application, Guid id) =>
        $"/api/studio/apps/{Uri.EscapeDataString(application)}/authoring-requests/{id:D}";

    private static IResult UnsupportedBody() =>
        StudioEndpoints.Problem(ProblemTypes.UnsupportedMediaType, "The body must be application/json.");

    private static IResult NoRequest() =>
        StudioEndpoints.NotFound(NoRequestTitle);

    private sealed record Row(
        Guid Id,
        string Author,
        string Text,
        string? Title,
        string State,
        string? Plan,
        int Round,
        long Tokens,
        bool AutoAccept,
        DateTimeOffset SentAt,
        DateTimeOffset? ApprovedAt,
        DateTimeOffset? FinishedAt,
        Guid? DraftId,
        string Client,
        string? ClientName)
    {
        public AuthoringRequestResponse ToResponse(string application, string? authorName) => new(
            Id.ToString("D"), application, Author, authorName, Text, Title, State, Plan is null ? null : JsonDocument.Parse(Plan).RootElement.Clone(), Round, Tokens, AutoAccept, SentAt, ApprovedAt, FinishedAt, DraftId?.ToString("D"),
            new AuthoringRequestApp(Client, Client == AuthoringRequest.StudioClient ? null : ClientName), null, false, null);
    }
}

/// <summary>
/// A request to store with <see cref="StudioAuthoringRequestEndpoints.StoreNewAsync"/>: its ids, the author and the words, whether it asks for auto-accept, the
/// <c>state</c> to insert, the client that made it and its registered name, and the plan as JSON text and the title, or null for both when it has none yet.
/// </summary>
internal sealed record NewRequest(
    Guid Id,
    Guid ApplicationId,
    string ApplicationName,
    string Author,
    string Text,
    bool AutoAccept,
    string State,
    string Client,
    string? ClientName,
    string? Plan,
    string? Title);

/// <summary>What <see cref="StudioAuthoringRequestEndpoints.StoreNewAsync"/> did.</summary>
internal enum StoreResult
{
    /// <summary>The request, its document and its audit record were committed.</summary>
    Stored,

    /// <summary>The engine's document could not be stored, and nothing was written.</summary>
    Unavailable,
}

/// <summary>
/// An authoring request as the authoring API shows it. <c>Application</c> is the application name of the route.
/// <c>AuthorName</c> is the name in the author's profile, else the session's name, else null. <c>Title</c> is the title AI gave the request with its
/// plan, null before it, and <c>Plan</c> is the plan's object of <c>docs/reference/authoring-requests.md#states</c>, null before it. <c>Draft</c> is the id
/// of the request's draft, null when it has none. <c>App</c> is the client that made the request, see <see cref="AuthoringRequestApp"/>. <c>PausedUntil</c> is the time a
/// request paused at the usage limit carries on and <c>Diagnosing</c> is true while its pending fix round has checks to diagnose, see
/// <c>docs/reference/authoring-requests.md#routes</c>: null and false except on the read route. <c>Steps</c> is null except on the read route, where it holds the steps in order.
/// <c>Parts</c> (a split request's parts in plan order), <c>PartOf</c> (a part's split request), <c>BlockedBy</c> and <c>Blocking</c> (a part's links, lists that may be empty) are
/// null, and so left out, except on the read route, and then only for a request that is a split request or a part, see <see cref="AuthoringRequestLink"/>.
/// <c>CoAuthors</c> (the names of the AIs that worked on the request, in the order they first worked, a list that may be empty) is null, and so left out, except on the read route.
/// </summary>
internal sealed record AuthoringRequestResponse(
    string Id,
    string Application,
    string Author,
    string? AuthorName,
    string Text,
    string? Title,
    string State,
    JsonElement? Plan,
    int Round,
    long Tokens,
    bool AutoAccept,
    DateTimeOffset SentAt,
    DateTimeOffset? ApprovedAt,
    DateTimeOffset? FinishedAt,
    string? Draft,
    AuthoringRequestApp App,
    DateTimeOffset? PausedUntil,
    bool Diagnosing,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<AuthoringRequestStepResponse>? Steps,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<AuthoringRequestLink>? Parts = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] AuthoringRequestLink? PartOf = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<AuthoringRequestLink>? BlockedBy = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<AuthoringRequestLink>? Blocking = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<string>? CoAuthors = null);

/// <summary>
/// The client that made a request, see <c>docs/reference/authoring-requests.md#routes</c>. <c>Client</c> is <c>studio</c> or an outside app's client id.
/// <c>Name</c> is the app's registered name, always null for <c>studio</c>.
/// </summary>
internal sealed record AuthoringRequestApp(string Client, string? Name);

/// <summary>A request that another request names as a part or as a link, see <c>docs/reference/authoring-requests.md#routes</c>: its id, its title and its current state.</summary>
internal sealed record AuthoringRequestLink(string Id, string? Title, string State);

/// <summary>One step of a request: its kind, the summary of its input, its outcome, its tokens, its times, the checks of a <c>check</c> or <c>review</c> step, null on any other, and the resource of a <c>write</c> step, null on any other.</summary>
internal sealed record AuthoringRequestStepResponse(
    string Kind,
    string? Summary,
    string? Outcome,
    long Tokens,
    DateTimeOffset StartedAt,
    DateTimeOffset? FinishedAt,
    JsonElement? Checks,
    JsonElement? Resource);

/// <summary>
/// One page of the requests of an application, with the number that matched in all. The list pages, sorts, searches and filters, newest
/// first unless <c>sort</c> says otherwise, see <c>docs/reference/authoring-requests.md#routes</c>.
/// </summary>
internal sealed record AuthoringRequestListResponse(IReadOnlyList<AuthoringRequestResponse> Items, int Page, int PageSize, long TotalCount);

/// <summary>One file an accepted request's revision changed, as <see cref="StudioRevisionChange"/> gives it, with the resource's label in each locale, or null when it has none, and its <c>module</c> when it is a layer file.</summary>
internal sealed record AuthoringRequestDiffEntry(
    string File,
    string Change,
    string? Id,
    string? Kind,
    string? Name,
    string? Before,
    string? After,
    string? Target,
    IReadOnlyDictionary<string, string>? Titles,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] AuthoringRequestLayerChange? Module);

/// <summary>One file a draft's diff changed, as <see cref="StudioTitledChange"/> gives it, with the resource's label in each locale, or null when it has none, and its <c>module</c> when it is a layer file.</summary>
internal sealed record AuthoringRequestDraftEntry(
    string File,
    string Change,
    string? Id,
    string? Kind,
    string? Name,
    string? Before,
    string? After,
    string? Target,
    IReadOnlyDictionary<string, string>? Titles,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] AuthoringRequestLayerChange? Module);

/// <summary>A page of a draft's diff, as <see cref="StudioDraftDiff"/> gives it, with the entries of <see cref="AuthoringRequestDraftEntry"/>.</summary>
internal sealed record AuthoringRequestDraftDiff(string Start, string Tip, IReadOnlyList<AuthoringRequestDraftEntry> Resources, string? Cursor);

/// <summary>
/// A layer file's module resource in a request's diff: its id, kind, name and file, its JSON text before and after the change
/// with the layer applied on each side, and the marks and removed elements of the after side. A side is null where the layer's
/// target names no module resource. See <c>docs/reference/authoring-requests.md#routes</c>.
/// </summary>
internal sealed record AuthoringRequestLayerChange(
    string Id,
    string Kind,
    string? Name,
    string File,
    string? Before,
    string? After,
    IReadOnlyList<StudioMark> Marks,
    IReadOnlyList<StudioRemovedElement> Removed);

/// <summary>The changes of the revision an accepted request made: the commit before it as <c>Start</c>, the revision as <c>Tip</c>, and a null <c>Cursor</c>.</summary>
internal sealed record AuthoringRequestRevisionDiff(string Start, string Tip, IReadOnlyList<AuthoringRequestDiffEntry> Resources, string? Cursor);
