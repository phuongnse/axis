using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Core.Tenancy;
using Axis.Data.Engine;
using Axis.Data.Storage;
using Axis.Server.Studio;
using Axis.Server.Tenancy;
using Axis.Studio;
using Axis.Tenancy;

namespace Axis.Server.Mcp;

/// <summary>
/// The authoring request tools of the MCP server, see <c>docs/reference/mcp-server.md#tools</c>. <c>propose_plan</c> without a request stores a new request of the person in
/// <c>awaitingApproval</c> through the calling client, and <c>read_request</c> reads one request of the application. Both answer the authoring request read route's answer, with its
/// steps, and the request's page <c>address</c>. A refusal is a problem title of the send, never text from the call. The agent host never picks up a request that
/// <c>propose_plan</c> stores, because its engine document stays in <c>new</c> with nothing pending, see <c>docs/reference/authoring-request-engine.md#states</c>.
/// </summary>
internal static class McpAuthoringRequestTools
{
    private const string InvalidText = "The text must be 1 to 4000 characters and not blank.";

    /// <summary>
    /// Stores the plan an outside app proposes. The checks run in this order: the tenant's AI authoring switch, the <c>authoringRequests</c> quota, the application, its manifest
    /// id, the plan's shape and the words, and then the engine's <c>created</c> and the store, which counts the quota again under its lock. It does not require the person's own AI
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

        var limit = services.GetRequiredService<TenantQuotas>().Limit(context.TenantId, QuotaKeys.AuthoringRequests);
        var connection = await context.Database.GetConnectionAsync(ct);
        if (limit is { } early)
        {
            var used = await StudioAuthoringRequestEndpoints.CountMonthAsync(connection, null, ct);
            if (used >= early)
            {
                QuotaRefusal.Log(context.Loggers, context.TenantId, QuotaKeys.AuthoringRequests);
                return (null, McpReadTools.Title(QuotaRefusal.Problem(QuotaKeys.AuthoringRequests, early, used)));
            }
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
            limit,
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
            context.Loggers,
            context.TenantId,
            ct);
        if (outcome.Result == StoreResult.QuotaExceeded)
        {
            return (null, McpReadTools.Title(QuotaRefusal.Problem(QuotaKeys.AuthoringRequests, outcome.Limit, outcome.Used)));
        }

        if (outcome.Result != StoreResult.Stored)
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
        answer["address"] = $"{context.Origin}/studio?app={Uri.EscapeDataString(application)}&view=requests&request={requestId:D}";
        return (answer, null);
    }
}
