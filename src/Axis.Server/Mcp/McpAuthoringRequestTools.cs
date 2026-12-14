using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Core.Tenancy;
using Axis.Data.Engine;
using Axis.Data.Storage;
using Axis.Server.Studio;
using Axis.Studio;
using Axis.Tenancy;

namespace Axis.Server.Mcp;

/// <summary>
/// The authoring request tools of the MCP server, see <c>docs/reference/mcp-server.md#tools</c>. <c>propose_plan</c> without a request stores a new request of the person in
/// <c>awaitingApproval</c> through the calling client, and <c>read_request</c> reads one request of the application. Both answer the authoring request read route's answer, with its
/// steps, and the request's page <c>address</c>. <c>request_changes</c> sends the author's <c>ready</c> request back to work through the request-changes route's core and answers the
/// same way. A refusal is a problem title of the send, never text from the call. The agent host never picks up a request that
/// <c>propose_plan</c> stores, because its engine document stays in <c>new</c> with nothing pending, see <c>docs/reference/authoring-request-engine.md#states</c>.
/// </summary>
internal static class McpAuthoringRequestTools
{
    private const string InvalidText = "The text must be 1 to 4000 characters and not blank.";

    private const string InvalidComment = "The comment must be 1 to 2000 characters.";

    /// <summary>
    /// Stores the plan an outside app proposes. The checks run in this order: the tenant's AI authoring switch, the application, its manifest
    /// id, the plan's shape and the words, and then the engine's <c>created</c> and the store. It checks and counts no quota. It does not require the person's own AI
    /// connection, because the app runs on its own subscription. It writes the send's <c>authoringRequest.sent</c> audit record and no tool record.
    /// </summary>
    public static async Task<(object? Output, string? Error)> ProposePlanAsync(
        McpToolContext context, string application, string title, string planJson, string? text, bool autoAccept, CancellationToken ct)
    {
        var services = context.Services;
        if (!AiReadiness.AiAuthoringOn(services.GetRequiredService<ITenantCatalog>(), services.GetRequiredService<ITenantContextAccessor>()))
        {
            return (null, StudioAuthoringRequestEndpoints.AiAuthoringOff);
        }

        var (folder, refusal) = StudioEndpoints.FindFolder(context.Options, application);
        if (folder is null)
        {
            return (null, McpReadTools.Title(refusal));
        }

        if (StudioFolder.ReadManifest(folder) is not { Id: { } applicationId } manifest)
        {
            return (null, StudioAuthoringRequestEndpoints.NoManifestId);
        }

        if (!AuthoringPlans.TryRead(JsonValue.Create(title), JsonNode.Parse(planJson), out var builtTitle, out var builtPlan, out var shapeError))
        {
            return (null, shapeError);
        }

        var words = text ?? builtTitle!;
        if (!StudioAuthoringRequestEndpoints.IsValidText(words))
        {
            return (null, InvalidText);
        }

        var clientId = context.Caller.ClientId!;
        string? name;
        using (var http = services.GetRequiredService<IHttpClientFactory>().CreateClient(nameof(McpAppNames)))
        {
            name = await McpAppNames.FindAsync(
                services.GetRequiredService<ITenantCatalog>().Find(context.TenantId)?.Realm,
                http,
                clientId,
                context.Loggers.CreateLogger(typeof(McpAppNames).FullName!),
                ct);
        }

        var id = Guid.CreateVersion7();
        var connection = await context.Database.GetConnectionAsync(ct);
        var applicationAllowsAutoAccept = await StudioSettingsEndpoints.ReadAutoAcceptAsync(connection, null, applicationId, ct);
        string document;
        try
        {
            document = await StudioAuthoringRequestEngine.CreateAsync(
                services.GetRequiredService<EngineClient>(),
                services.GetRequiredService<EngineSettings>(),
                services.GetRequiredService<TimeProvider>(),
                id,
                words,
                applicationAllowsAutoAccept,
                autoAccept,
                ct);
        }
        catch (EngineCallException)
        {
            return (null, StudioAuthoringRequestEndpoints.SendUnavailableTitle);
        }

        var outcome = await StudioAuthoringRequestEndpoints.StoreNewAsync(
            connection,
            new NewRequest(
                id,
                applicationId,
                manifest.Name ?? application,
                context.Caller.Id,
                words,
                autoAccept,
                StudioAuthoringRequestEndpoints.AwaitingApprovalState,
                clientId,
                name,
                builtPlan!.ToJsonString(),
                builtTitle),
            document,
            inTransaction: null,
            ct);
        if (outcome != StoreResult.Stored)
        {
            return (null, StudioAuthoringRequestEndpoints.SendUnavailableTitle);
        }

        return await AnswerAsync(context, connection, id, applicationId, application, ct);
    }

    /// <summary>One request of the application, as <c>GET .../authoring-requests/{id}</c> reads it, with its page address. Any author may read any request of the application.</summary>
    public static async Task<(object? Output, string? Error)> ReadRequestAsync(McpToolContext context, string application, string id, CancellationToken ct)
    {
        var (folder, refusal) = StudioEndpoints.FindFolder(context.Options, application);
        if (folder is null)
        {
            return (null, McpReadTools.Title(refusal));
        }

        if (!Guid.TryParseExact(id, "D", out var requestId) || StudioFolder.ReadManifest(folder) is not { Id: { } applicationId })
        {
            return (null, StudioAuthoringRequestEndpoints.NoRequestTitle);
        }

        return await AnswerAsync(context, await context.Database.GetConnectionAsync(ct), requestId, applicationId, application, ct);
    }

    /// <summary>
    /// Sends the caller's own <c>ready</c> request back to work with a comment, as the request-changes route does, see <c>docs/reference/mcp-server.md#tools</c> and
    /// <c>docs/reference/authoring-requests.md#routes</c> (Requesting changes). The checks run in the route's order: the application, the request, its author, the comment, and then
    /// the state, the accept and the engine in the shared core. It tells a person who is not the author nothing about the comment or the state. A refusal stores nothing.
    /// It writes no audit record, as the route writes none.
    /// </summary>
    public static async Task<(object? Output, string? Error)> RequestChangesAsync(
        McpToolContext context, string application, string id, string comment, CancellationToken ct)
    {
        var (folder, refusal) = StudioEndpoints.FindFolder(context.Options, application);
        if (folder is null)
        {
            return (null, McpReadTools.Title(refusal));
        }

        if (!Guid.TryParseExact(id, "D", out var requestId) || StudioFolder.ReadManifest(folder) is not { Id: { } applicationId })
        {
            return (null, StudioAuthoringRequestEndpoints.NoRequestTitle);
        }

        var connection = await context.Database.GetConnectionAsync(ct);
        if (await StudioAuthoringRequestEndpoints.FindAuthorAsync(connection, requestId, applicationId, ct) is not { } author)
        {
            return (null, StudioAuthoringRequestEndpoints.NoRequestTitle);
        }

        if (!string.Equals(author, context.Caller.Id, StringComparison.Ordinal))
        {
            return (null, StudioAuthoringRequestEndpoints.NotTheAuthor);
        }

        if (!StudioAuthoringRequestEndpoints.IsValidComment(comment))
        {
            return (null, InvalidComment);
        }

        var services = context.Services;
        var outcome = await StudioAuthoringRequestEndpoints.RequestChangesAsync(
            connection,
            services.GetRequiredService<EngineClient>(),
            services.GetRequiredService<EngineSettings>(),
            services.GetRequiredService<TimeProvider>(),
            applicationId,
            requestId,
            context.Caller.Id,
            comment,
            ct);
        return outcome switch
        {
            StudioAuthoringRequestEndpoints.RequestChangesOutcome.NotReady => (null, StudioAuthoringRequestEndpoints.NotInState),
            StudioAuthoringRequestEndpoints.RequestChangesOutcome.AcceptPending => (null, StudioAuthoringRequestEndpoints.AcceptPendingTitle),
            StudioAuthoringRequestEndpoints.RequestChangesOutcome.NoEngineState => (null, StudioAuthoringRequestEndpoints.NoEngineState),
            StudioAuthoringRequestEndpoints.RequestChangesOutcome.EngineUnavailable => (null, StudioAuthoringRequestEndpoints.EngineUnavailableTitle),
            StudioAuthoringRequestEndpoints.RequestChangesOutcome.Moved => (null, StudioAuthoringRequestEndpoints.RequestMovedTitle),
            _ => await AnswerAsync(context, connection, requestId, applicationId, application, ct),
        };
    }

    // The read route's answer with the request's steps, plus the address of its page on the host's own origin.
    private static async Task<(object? Output, string? Error)> AnswerAsync(
        McpToolContext context, Npgsql.NpgsqlConnection connection, Guid requestId, Guid applicationId, string application, CancellationToken ct)
    {
        if (await StudioAuthoringRequestEndpoints.ReadAsync(
            connection, requestId, applicationId, application, steps: true, context.Caller.DisplayName, ct) is not { } response)
        {
            return (null, StudioAuthoringRequestEndpoints.NoRequestTitle);
        }

        var answer = JsonSerializer.SerializeToNode(response, JsonSerializerOptions.Web)!.AsObject();
        answer["address"] = Address(context, application, requestId);
        return (answer, null);
    }

    /// <summary>The address of a request's page on the host's own origin, see <c>docs/reference/mcp-server.md#tools</c> (the page's address).</summary>
    internal static string Address(McpToolContext context, string application, Guid requestId) =>
        $"{context.Origin}/studio?app={Uri.EscapeDataString(application)}&view=requests&request={requestId:D}";
}
