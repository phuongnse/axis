using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Configuration.Modules;
using Axis.Configuration.Packages;
using Axis.Core.Tenancy;
using Axis.Data.Storage;
using Axis.Hosting.Problems;
using Axis.Server.Authentication;
using Axis.Server.Http;
using Axis.Server.Studio;
using Axis.Server.Tenancy;
using Axis.Studio;
using Axis.Tenancy;
using Axis.Tenancy.Realms;
using Microsoft.AspNetCore.Mvc;

namespace Axis.Server.Mcp;

/// <summary>
/// The MCP server of a tenant host, at <c>/mcp</c>. It speaks the Streamable HTTP transport as a server that offers no
/// server-sent stream, so <c>GET /mcp</c> is a <c>405</c>, and it takes <c>initialize</c>, <c>notifications/*</c>,
/// <c>ping</c>, <c>tools/list</c> and <c>tools/call</c>, see <c>docs/reference/mcp-server.md#tools</c>. The tools are
/// <c>list_applications</c>, <c>read_reference</c> of <see cref="McpReference"/>, the read tools of <see cref="McpReadTools"/> and the
/// tools of <see cref="McpWriteTools"/> that change a draft, check an expression, validate a draft, diff a draft, run its scenarios and accept it, and the
/// package file tools of <see cref="McpPackageFileTools"/>, and <c>propose_plan</c> and <c>read_request</c> of <see cref="McpAuthoringRequestTools"/>. The route takes only a bearer token that was issued for the host's own <c>/mcp</c> URL (see
/// <see cref="McpCaller"/>), and only from a person with the author role. A request is checked in order: token (401),
/// author role (403), a body of at most 1 MiB (413), JSON body (400), and then by method. <c>initialize</c> opens a session when the protocol version is
/// <see cref="ProtocolVersion"/>, and answers its id in <c>Mcp-Session-Id</c>. Every other call needs that id (400 when missing, 404
/// when it is not this person's session on this tenant) and the same <c>MCP-Protocol-Version</c> (400).
/// </summary>
internal static partial class McpServer
{
    /// <summary>The one protocol version the server speaks, which its client in the agent host asks for too.</summary>
    public const string ProtocolVersion = McpProtocol.Version;

    public const string Path = McpProtocol.Path;

    public const string MetadataPath = "/.well-known/oauth-protected-resource/mcp";

    /// <summary>The scope that the metadata names, which the author role's person asks the identity provider for.</summary>
    public const string Scope = RealmSync.AuthoringScope;

    private const string SessionHeader = "Mcp-Session-Id";
    private const string VersionHeader = "MCP-Protocol-Version";
    private const int MaxBodyBytes = 1024 * 1024;
    private const string ListApplicationsTool = "list_applications";
    private const string ReadReferenceTool = "read_reference";
    private const string ListResourcesTool = "list_resources";
    private const string ReadResourceTool = "read_resource";
    private const string ReadModuleResourceTool = "read_module_resource";
    private const string ReadNamesTool = "read_names";
    private const string CreateDraftTool = "create_draft";
    private const string WriteResourceTool = "write_resource";
    private const string DeleteResourceTool = "delete_resource";
    private const string WriteLayerTool = "write_layer";
    private const string CheckExpressionTool = "check_expression";
    private const string ValidateDraftTool = "validate_draft";
    private const string DiffDraftTool = "diff_draft";
    private const string RunScenariosTool = "run_scenarios";
    private const string AcceptDraftTool = "accept_draft";
    private const string ListPackageFilesTool = "list_package_files";
    private const string ReadPackageFileTool = "read_package_file";
    private const string WritePackageFileTool = "write_package_file";
    private const string DeletePackageFileTool = "delete_package_file";
    private const string TestPackageTool = "test_package";
    private const string ProposePlanTool = "propose_plan";
    private const string ReadRequestTool = "read_request";
    private const string InputMismatch = "The input does not match the tool's input schema.";
    private const string UnknownTool = "unknown";

    private const int ParseError = -32700;
    private const int InvalidRequest = -32600;
    private const int MethodNotFound = -32601;
    private const int InvalidParams = -32602;
    private const int UrlElicitationRequired = -32042;

    private static readonly ToolProperty _applicationInput = new("application", "The name of the application.", true);
    private static readonly ToolProperty _topicInput = new(
        "topic", $"The topic: a resource kind, one of {string.Join(", ", McpReference.Pages.Keys)}.", true);
    private static readonly ToolProperty _draftInput = new("draft", "The id of one of your drafts of the application. Leave it out to read the working folder.", false);
    private static readonly ToolProperty _writeDraftInput = new("draft", "The id of one of your drafts of the application.", true);
    private static readonly ToolProperty _eitherDraftInput = new(
        "draft", "The id of one of your drafts of the application. Give it or authoringRequest, not both.", false);
    private static readonly ToolProperty _requestWriteInput = new(
        "authoringRequest",
        "The id of your authoring request whose draft the call works on. The first write on it makes its draft. Give it or draft, not both.",
        false);
    private static readonly ToolProperty _idInput = new("id", "The id of the resource.", true);
    private static readonly ToolProperty _contentInput = new("content", "The full content of the resource, a JSON object with its id and kind.", true, "object");
    private static readonly ToolProperty _pathInput = new("path", "The JSON Pointer of the string in the resource that holds the expression, such as /condition.", true);
    private static readonly ToolProperty _expressionInput = new("expression", "The expression text to check at the path.", true);
    internal static readonly ToolProperty PageCursor = new(
        "cursor",
        "The cursor that the previous page of this tool's output answered, sent with the same input. Leave it out to read the first page.",
        false);
    private static readonly ToolProperty _cursorInput = new(
        "cursor", "The cursor that the previous page of the diff answered. Leave it out to read the first page.", false);
    private static readonly ToolProperty _namesInput = new(
        "names",
        "The names of the scenarios to run, a module's as <module id>/<name>. Leave it out to run every scenario.",
        false,
        "array");
    private static readonly ToolProperty _requestInput = new(
        "request", "The id of a request this tool answered for the same draft. Leave it out to start a new run.", false);
    private static readonly ToolProperty _acceptRequestInput = new(
        "request", "The id of an accept this tool answered for the same draft. Leave it out to ask for the accept.", false);
    private static readonly ToolProperty _moduleInput = new("module", "The id of a module the application pins.", true);
    private static readonly ToolProperty _layerContentInput = new(
        "content", "The edited module resource whole, a JSON object, as read_module_resource answers its content.", true, "object");

    private static readonly ToolProperty _packageInput = new("package", "The id of one of the application's packages, its folder under packages/.", true);
    private static readonly ToolProperty _packageRequestInput = new(
        "request", "The id of a package test this tool answered for the same draft and package. Leave it out to start a new test.", false);
    private static readonly ToolProperty _filePathInput = new("path", "The path of the file inside the package, such as adapter.py.", true);
    private static readonly ToolProperty _fileContentInput = new("content", "The full text of the file, written as UTF-8 exactly as given.", true);

    private static readonly ToolProperty _titleInput = new(
        "title", $"What the request does, in a few words, at most {AuthoringPlans.MaxTitle} characters.", true);
    private static readonly ToolProperty _planInput = new(
        "plan",
        "The plan, a JSON object: summary (required), changes (at least one unless noChange is given), noChange, questions, decisions, risks, checks, details, "
        + $"and checklist (required), one entry {{ item, how }} for each of Axis's checklist items, in order and word for word: {string.Join(" ", AuthoringPlans.ChecklistItems.Select((item, index) => $"{index + 1}. {item}"))}",
        true,
        "object");
    private static readonly ToolProperty _textInput = new(
        "text", "What the request asks for, in words, at most 4000 characters. Leave it out to use the title.", false);
    private static readonly ToolProperty _autoAcceptInput = new(
        "autoAccept", "Whether the request asks to be accepted without the author's review once its checks pass. Leave it out for false.", false, "boolean");
    private static readonly ToolProperty _authoringRequestInput = new("authoringRequest", "The id of the authoring request.", true);

    private static readonly ToolDefinition[] _definitions =
    [
        new(ListApplicationsTool, "Lists the applications you may author.", [], Paged: true),
        new(
            ReadReferenceTool,
            "Answers the JSON Schema of a resource kind and the text of the reference pages that describe it, from the installed version of Axis. "
            + $"The topics are the resource kinds: {string.Join(", ", McpReference.Pages.Keys)}.",
            [_topicInput],
            Paged: true),
        new(
            ListResourcesTool,
            "Lists the resources of an application: each one's id, kind, name, file, version, titles and how many references use it. "
            + "Reads the working folder, or your draft when you name one.",
            [_applicationInput, _draftInput],
            Paged: true),
        new(
            ReadResourceTool,
            "Reads one resource of an application by its id: its content and version. Reads the working folder, or your draft when you name one.",
            [_applicationInput, _idInput, _draftInput],
            Paged: true),
        new(
            ReadModuleResourceTool,
            "Reads one resource of the module version the application pins, with the application's customization layer applied, "
            + "and tells which layer applied and what it added, changed and removed.",
            [_applicationInput, _moduleInput, _idInput],
            Paged: true),
        new(
            ReadNamesTool,
            "Lists every name the application defines, module names included. Reads the working folder, or your draft when you name one.",
            [_applicationInput, _draftInput],
            Paged: true),
        new(
            CreateDraftTool,
            "Creates a draft of the application for you, at the tip of its working folder's history. Answers the draft's id and the commit it starts from. "
            + "The working folder does not change.",
            [_applicationInput]),
        new(
            WriteResourceTool,
            "Creates or replaces one resource in your draft, or the draft of your authoring request, by the checks of the authoring API. Answers the resource's id, kind, name, file and version, "
            + "and the draft's diagnostics. A resource with diagnostics is still saved. A write may not change the kind of a resource the draft has.",
            [_applicationInput, _eitherDraftInput, _requestWriteInput, _contentInput]),
        new(
            DeleteResourceTool,
            "Removes one resource from your draft, or the draft of your authoring request, by its id, and answers the draft's diagnostics. The manifest cannot be removed.",
            [_applicationInput, _eitherDraftInput, _requestWriteInput, _idInput]),
        new(
            WriteLayerTool,
            "Writes, in your draft or the draft of your authoring request, the customization layer that holds only the difference between the edited module resource and the pinned module version. "
            + "An edit with no difference removes the layer the draft has for that resource. Answers the layer's file and version, "
            + "both null when no layer is left, and the draft's diagnostics.",
            [_applicationInput, _eitherDraftInput, _requestWriteInput, _moduleInput, _idInput, _layerContentInput]),
        new(
            CheckExpressionTool,
            "Checks an expression at a path of one resource of your draft, in the draft's context, and answers its type, diagnostics and reading. Writes nothing.",
            [_applicationInput, _writeDraftInput, _idInput, _pathInput, _expressionInput],
            Paged: true),
        new(
            ValidateDraftTool,
            "Answers the compile diagnostics of your draft or the draft of your authoring request, the module contract checks included, as the diagnostics route answers them for the working folder. "
            + "Writes nothing.",
            [_applicationInput, _eitherDraftInput, _requestWriteInput],
            Paged: true),
        new(
            DiffDraftTool,
            "Answers one page of at most 1 MiB of the changes of your draft since the commit it started from, resource by resource. "
            + "Each page's cursor reads the next page, and the last page's cursor is null. Writes nothing.",
            [_applicationInput, _writeDraftInput, _cursorInput]),
        new(
            RunScenariosTool,
            "Runs the scenarios of your draft or the draft of your authoring request through the publisher. Without request it starts a run and answers its request id at once. "
            + "With request it answers that run's status, diagnostics and scenario results. The working folder is not used.",
            [_applicationInput, _eitherDraftInput, _requestWriteInput, _namesInput, _requestInput]),
        new(
            AcceptDraftTool,
            "Asks the publisher to move your draft, or the draft of your authoring request, into the working folder. It does so only when the application allows auto-accept, "
            + "the authoring request of the draft asked for it and its last checks and review passed. Without request it answers the accept it queued, "
            + "or the one already queued or running for the draft. With request it answers that accept's status and diagnostics. Nothing goes live.",
            [_applicationInput, _eitherDraftInput, _requestWriteInput, _acceptRequestInput]),
        new(
            ListPackageFilesTool,
            "Lists the files of the application's packages, the files under packages/: each one's package, path and version. "
            + "Reads the working folder, or your draft when you name one.",
            [_applicationInput, _draftInput],
            Paged: true),
        new(
            ReadPackageFileTool,
            "Reads one package file of the application: its text and version. Reads the working folder, or your draft when you name one.",
            [_applicationInput, _packageInput, _filePathInput, _draftInput],
            Paged: true),
        new(
            WritePackageFileTool,
            "Creates or replaces one package file in your draft, or the draft of your authoring request, by the checks of the authoring API, and answers its version and the draft's diagnostics. "
            + "Needs the developer role and the tenant's application packages switch on. Makes one commit on the draft's branch. The working folder does not change.",
            [_applicationInput, _eitherDraftInput, _requestWriteInput, _packageInput, _filePathInput, _fileContentInput]),
        new(
            DeletePackageFileTool,
            "Removes one package file from your draft, or the draft of your authoring request, and answers the draft's diagnostics. "
            + "Needs the developer role and the tenant's application packages switch on. Makes one commit on the draft's branch.",
            [_applicationInput, _eitherDraftInput, _requestWriteInput, _packageInput, _filePathInput]),
        new(
            TestPackageTool,
            "Tests one package of your draft through the publisher, which sends its files to application-package-host to build and run its tests. "
            + "Without request it starts a test and answers its request id at once. "
            + "With request it answers that test's status, diagnostics and the outcome of each test. "
            + "Needs the developer role and the tenant's application packages switch on. The working folder is not used.",
            [_applicationInput, _writeDraftInput, _packageInput, _packageRequestInput]),
        new(
            ProposePlanTool,
            "Proposes a plan for a change to the application. Stores a new authoring request of yours that waits for your approval, "
            + "with its title, plan, words and auto-accept choice, and answers it with its page address. A plan that does not fit the shape is refused and nothing is stored. "
            + "Refused when AI authoring is off in the tenant.",
            [_applicationInput, _titleInput, _planInput, _textInput, _autoAcceptInput]),
        new(
            ReadRequestTool,
            "Reads one authoring request of the application with its steps, and answers its page address.",
            [_applicationInput, _authoringRequestInput]),
    ];

    /// <summary>The names of the tools the server serves, which the tools table of docs/reference/mcp-server.md lists without a planned marker.</summary>
    internal static readonly IReadOnlyList<string> Tools = [.. _definitions.Select(definition => definition.Name)];

    private static readonly string _serverVersion =
        typeof(McpServer).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion.Split('+')[0] ?? "0";

    public static void MapMcpEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet(Path, (HttpContext context) =>
        {
            context.Response.Headers.Allow = "POST";
            return Results.StatusCode(StatusCodes.Status405MethodNotAllowed);
        });
        endpoints.MapPost(Path, PostAsync).WithMetadata(new RequestSizeLimitAttribute(MaxBodyBytes));
    }

    /// <summary>
    /// Refuses a request before any MCP method runs. On a preview tenant's host both MCP routes answer <c>404</c>, so a
    /// preview serves no MCP server. On the MCP route a request whose <c>Origin</c> is not the host's own origin is a <c>403</c>,
    /// which keeps a web page of another site from driving a person's client. A request without an <c>Origin</c> passes.
    /// Runs before authentication, so a refused request does no sign-in work.
    /// </summary>
    public static IApplicationBuilder UseMcpGuard(this IApplicationBuilder app) =>
        app.Use(async (context, next) =>
        {
            var metadata = context.GetEndpoint()?.Metadata;
            var route = metadata?.GetMetadata<McpRoute>() is not null;
            if (route || metadata?.GetMetadata<McpMetadataRoute>() is not null)
            {
                var tenant = context.RequestServices.GetRequiredService<ITenantContextAccessor>().Current;
                if (tenant is not null && StudioPreview.IsPreview(context.RequestServices.GetRequiredService<ITenantCatalog>(), tenant.TenantId))
                {
                    await ProblemAnswer.Of(ProblemTypes.NotFound, "Nothing is served at this path on this host.")
                        .ExecuteAsync(context);
                    return;
                }
            }

            if (route
                && context.Request.Headers.Origin.ToString() is { Length: > 0 } origin
                && !string.Equals(origin, $"{context.Request.Scheme}://{context.Request.Host}", StringComparison.OrdinalIgnoreCase))
            {
                await ProblemAnswer.Of(ProblemTypes.OriginNotAllowed, "The request comes from another origin.")
                    .ExecuteAsync(context);
                return;
            }

            await next(context);
        });

    /// <summary>
    /// Maps the protected-resource metadata of RFC 9728. It names the tenant's identity provider as the authorization
    /// server, so a client finds where to get a token. A tenant with no authority has none to name and answers <c>404</c>.
    /// </summary>
    public static void MapMcpMetadata(this IEndpointRouteBuilder endpoints) =>
        endpoints.MapGet(MetadataPath, (HttpContext context, ITenantContextAccessor tenants, TenantSignInSettings settings) =>
        {
            var authority = tenants.Current is { } tenant ? settings.Find(tenant.TenantId)?.Authority : null;
            return string.IsNullOrWhiteSpace(authority)
                ? ProblemAnswer.Of(ProblemTypes.NotFound, "This tenant has no identity provider.")
                : Results.Json(new JsonObject
                {
                    ["resource"] = McpCaller.Resource(context.Request),
                    ["authorization_servers"] = new JsonArray(authority),
                    ["scopes_supported"] = new JsonArray(Scope),
                    ["bearer_methods_supported"] = new JsonArray("header"),
                });
        }).WithMetadata(McpMetadataRoute.Instance);

    private static async Task<IResult> PostAsync(
        HttpContext context,
        ITenantContextAccessor tenants,
        StudioOptions studio,
        McpSession sessions,
        ILoggerFactory loggers,
        PackageCatalog packages,
        ModuleCatalog modules,
        IStudioWriteLock writeLock,
        TenantDatabase database,
        ITenantCatalog catalog)
    {
        var tenantId = tenants.Current?.TenantId ?? throw new InvalidOperationException("No tenant context is set.");
        if (EndpointCaller.Read(context.User) is not { } caller || !studio.ForTenant(tenantId).Allows(caller.Roles))
        {
            return Grants.Forbidden();
        }

        var (body, tooLarge) = await ReadBodyAsync(context.Request);
        if (tooLarge)
        {
            return ProblemAnswer.Of(ProblemTypes.ContentTooLarge, "The request body is larger than 1 MiB.");
        }

        if (body is null)
        {
            return Error(StatusCodes.Status400BadRequest, null, ParseError, "The body is not JSON.");
        }

        if (body is not JsonObject message || message["method"] is not JsonValue method || !method.TryGetValue<string>(out var name))
        {
            return Error(StatusCodes.Status400BadRequest, null, InvalidRequest, "The body is not one JSON-RPC request or notification.");
        }

        var id = message["id"]?.DeepClone();
        if (name == "initialize")
        {
            var requested = message["params"] is JsonObject parameters && parameters["protocolVersion"] is JsonValue value && value.TryGetValue<string>(out var text)
                ? text
                : null;
            if (requested != ProtocolVersion)
            {
                return Error(
                    StatusCodes.Status400BadRequest,
                    id,
                    InvalidParams,
                    "The protocol version is not supported.",
                    new JsonObject { ["supported"] = new JsonArray(ProtocolVersion), ["requested"] = requested });
            }

            // Only a client that declared the url mode gets a gate as -32042. `elicitation: {}` alone means the form mode only.
            var urlElicitation = message["params"]?["capabilities"]?["elicitation"]?["url"] is JsonObject;
            context.Response.Headers[SessionHeader] = sessions.Create(
                tenantId, new McpSessionData(caller.Id, caller.ClientId, ProtocolVersion, urlElicitation));
            return Result(id, new JsonObject
            {
                ["protocolVersion"] = ProtocolVersion,
                ["capabilities"] = new JsonObject { ["tools"] = new JsonObject() },
                ["serverInfo"] = new JsonObject { ["name"] = "Axis", ["version"] = _serverVersion },
            });
        }

        var sessionId = context.Request.Headers[SessionHeader].ToString();
        if (sessionId.Length == 0)
        {
            return Error(StatusCodes.Status400BadRequest, id, InvalidRequest, $"The {SessionHeader} header is missing.");
        }

        if (sessions.TryRead(tenantId, sessionId) is not { } session
            || session.Subject != caller.Id
            || session.ClientId != caller.ClientId)
        {
            return Error(StatusCodes.Status404NotFound, id, InvalidRequest, "The session does not exist.");
        }

        if (context.Request.Headers[VersionHeader].ToString() != session.Version)
        {
            return Error(StatusCodes.Status400BadRequest, id, InvalidRequest, $"The {VersionHeader} header is missing or is not the session's version.");
        }

        if (name.StartsWith("notifications/", StringComparison.Ordinal))
        {
            return Results.StatusCode(StatusCodes.Status202Accepted);
        }

        return name switch
        {
            "ping" => Result(id, new JsonObject()),
            "tools/list" => Result(id, ListTools()),
            "tools/call" => await CallToolAsync(
                message["params"],
                id,
                new McpToolContext(
                    studio.ForTenant(tenantId),
                    caller,
                    packages,
                    modules,
                    writeLock,
                    database,
                    loggers,
                    catalog.Find(tenantId) is { ApplicationPackages: true },
                    tenantId,
                    $"{context.Request.Scheme}://{context.Request.Host}",
                    context.RequestServices)
                {
                    UrlElicitation = session.UrlElicitation,
                },
                loggers.CreateLogger(typeof(McpServer).FullName!),
                context.RequestAborted),
            _ => Error(StatusCodes.Status200OK, id, MethodNotFound, "The method is not supported."),
        };
    }

    /// <summary>The <c>tools/list</c> answer, which offers each tool the server serves.</summary>
    internal static JsonObject ListTools() =>
        new() { ["tools"] = new JsonArray([.. _definitions.Select(definition => (JsonNode)definition.Describe())]) };

    /// <summary>
    /// Runs one tool. A call that names no tool is the JSON-RPC error <c>-32602</c>. An unknown tool, input that breaks the tool's
    /// input schema, a refused call and a cursor that a paged tool's output did not give are a tool error, a result marked
    /// <c>isError</c> whose text is a problem title of the authoring API or a fixed one. A tool that answers an <see cref="McpGate"/> sends the person to a page:
    /// a client that declared <c>elicitation.url</c> gets the JSON-RPC error <c>-32042</c> with one URL elicitation, any other client a tool error that names the
    /// address, see <see href="docs/reference/mcp-server.md#tools">tools</see>. The output of a paged tool over 1 MiB is
    /// answered as one page, see <see href="docs/reference/mcp-server.md#limits">limits</see>. Each call writes one log entry, which
    /// names the tool only when it is known, never the input or the output.
    /// </summary>
    private static async Task<IResult> CallToolAsync(JsonNode? parameters, JsonNode? id, McpToolContext context, ILogger logger, CancellationToken ct)
    {
        var clientId = context.Caller.ClientId;
        if (parameters is not JsonObject call || call["name"] is not JsonValue nameValue || !nameValue.TryGetValue<string>(out var tool))
        {
            LogToolCall(logger, UnknownTool, clientId, "invalid params");
            return Error(StatusCodes.Status200OK, id, InvalidParams, "The call names no tool.");
        }

        if (_definitions.FirstOrDefault(definition => definition.Name == tool) is not { } definition)
        {
            LogToolCall(logger, UnknownTool, clientId, "tool error");
            return ToolError(id, "The tool does not exist.");
        }

        if (definition.Read(call["arguments"]) is not { } arguments)
        {
            LogToolCall(logger, tool, clientId, "tool error");
            return ToolError(id, InputMismatch);
        }

        var (output, error) = await RunAsync(tool, arguments, context, ct);
        if (error is not null)
        {
            LogToolCall(logger, tool, clientId, "tool error");
            return ToolError(id, error);
        }

        if (output is McpGate gate)
        {
            LogToolCall(logger, tool, clientId, "needs a person");
            return context.UrlElicitation
                ? Error(
                    StatusCodes.Status200OK,
                    id,
                    UrlElicitationRequired,
                    "The call needs its author on the request's page.",
                    new JsonObject
                    {
                        ["elicitations"] = new JsonArray(new JsonObject
                        {
                            ["mode"] = "url",
                            ["elicitationId"] = Guid.NewGuid().ToString("D"),
                            ["message"] = gate.Message,
                            ["url"] = gate.Address,
                        }),
                    })
                : ToolError(id, $"{gate.Message} {gate.Ask}: {gate.Address}");
        }

        var node = JsonSerializer.SerializeToNode(output, JsonSerializerOptions.Web);
        if (definition.Paged)
        {
            var (page, pageError) = McpOutputPages.Page(node!.ToJsonString(), arguments.GetValueOrDefault(PageCursor.Name));
            if (pageError is not null)
            {
                LogToolCall(logger, tool, clientId, "tool error");
                return ToolError(id, pageError);
            }

            node = page ?? node;
        }

        LogToolCall(logger, tool, clientId, "succeeded");
        return Result(id, new JsonObject
        {
            ["content"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = node!.ToJsonString() }),
            ["structuredContent"] = node,
            ["isError"] = false,
        });
    }

    // The tool's output, which is a JSON object, or the text of its tool error. The arguments are checked against the tool's properties.
    private static async Task<(object? Output, string? Error)> RunAsync(
        string tool, IReadOnlyDictionary<string, string> arguments, McpToolContext context, CancellationToken ct)
    {
        arguments.TryGetValue(_draftInput.Name, out var draft);
        return tool switch
        {
            ListApplicationsTool => (StudioEndpoints.ListApplications(context.Options), null),
            ReadReferenceTool => McpReference.Read(arguments[_topicInput.Name]),
            ListResourcesTool => await McpReadTools.ListResourcesAsync(context, arguments[_applicationInput.Name], draft, ct),
            ReadResourceTool => await McpReadTools.ReadResourceAsync(context, arguments[_applicationInput.Name], arguments[_idInput.Name], draft, ct),
            ReadModuleResourceTool => McpReadTools.ReadModuleResource(context, arguments[_applicationInput.Name], arguments[_moduleInput.Name], arguments[_idInput.Name]),
            ReadNamesTool => await McpReadTools.ReadNamesAsync(context, arguments[_applicationInput.Name], draft, ct),
            CreateDraftTool => await McpWriteTools.CreateDraftAsync(context, arguments[_applicationInput.Name], ct),
            WriteResourceTool => await OnDraftAsync(
                context,
                arguments,
                McpWriteTools.RequestUse.Write,
                (target, authoring) => McpWriteTools.WriteResourceAsync(
                    context, arguments[_applicationInput.Name], target, arguments[_contentInput.Name], authoring, ct),
                ct),
            DeleteResourceTool => await OnDraftAsync(
                context,
                arguments,
                McpWriteTools.RequestUse.Write,
                (target, authoring) => McpWriteTools.DeleteResourceAsync(
                    context, arguments[_applicationInput.Name], target, arguments[_idInput.Name], authoring, ct),
                ct),
            WriteLayerTool => await OnDraftAsync(
                context,
                arguments,
                McpWriteTools.RequestUse.Write,
                (target, authoring) => McpWriteTools.WriteLayerAsync(
                    context,
                    arguments[_applicationInput.Name],
                    target,
                    arguments[_moduleInput.Name],
                    arguments[_idInput.Name],
                    arguments[_layerContentInput.Name],
                    authoring,
                    ct),
                ct),
            CheckExpressionTool => await McpWriteTools.CheckExpressionAsync(
                context,
                arguments[_applicationInput.Name],
                arguments[_writeDraftInput.Name],
                arguments[_idInput.Name],
                arguments[_pathInput.Name],
                arguments[_expressionInput.Name],
                ct),
            ValidateDraftTool => await OnDraftAsync(
                context,
                arguments,
                McpWriteTools.RequestUse.Read,
                (target, _) => McpWriteTools.ValidateDraftAsync(context, arguments[_applicationInput.Name], target, ct),
                ct),
            DiffDraftTool => await McpWriteTools.DiffDraftAsync(
                context,
                arguments[_applicationInput.Name],
                arguments[_writeDraftInput.Name],
                arguments.TryGetValue(_cursorInput.Name, out var cursor) ? cursor : null,
                ct),
            RunScenariosTool => await OnDraftAsync(
                context,
                arguments,
                arguments.ContainsKey(_requestInput.Name) ? McpWriteTools.RequestUse.ReadBack : McpWriteTools.RequestUse.Read,
                (target, _) => McpWriteTools.RunScenariosAsync(
                    context,
                    arguments[_applicationInput.Name],
                    target,
                    arguments.TryGetValue(_namesInput.Name, out var names) ? names : null,
                    arguments.TryGetValue(_requestInput.Name, out var request) ? request : null,
                    ct),
                ct),
            AcceptDraftTool => await OnDraftAsync(
                context,
                arguments,
                arguments.ContainsKey(_acceptRequestInput.Name) ? McpWriteTools.RequestUse.ReadBack : McpWriteTools.RequestUse.Accept,
                (target, _) => McpWriteTools.AcceptDraftAsync(
                    context,
                    arguments[_applicationInput.Name],
                    target,
                    arguments.TryGetValue(_acceptRequestInput.Name, out var accept) ? accept : null,
                    ct),
                ct),
            ListPackageFilesTool => await McpPackageFileTools.ListAsync(context, arguments[_applicationInput.Name], draft, ct),
            ReadPackageFileTool => await McpPackageFileTools.ReadAsync(
                context, arguments[_applicationInput.Name], arguments[_packageInput.Name], arguments[_filePathInput.Name], draft, ct),
            WritePackageFileTool => await OnDraftAsync(
                context,
                arguments,
                McpWriteTools.RequestUse.Write,
                (draft, _) => McpPackageFileTools.WriteAsync(
                    context,
                    arguments[_applicationInput.Name],
                    draft,
                    arguments[_packageInput.Name],
                    arguments[_filePathInput.Name],
                    arguments[_fileContentInput.Name],
                    ct),
                ct),
            DeletePackageFileTool => await OnDraftAsync(
                context,
                arguments,
                McpWriteTools.RequestUse.Write,
                (draft, _) => McpPackageFileTools.DeleteAsync(
                    context, arguments[_applicationInput.Name], draft, arguments[_packageInput.Name], arguments[_filePathInput.Name], ct),
                ct),
            TestPackageTool => await McpPackageFileTools.TestAsync(
                context,
                arguments[_applicationInput.Name],
                arguments[_writeDraftInput.Name],
                arguments[_packageInput.Name],
                arguments.TryGetValue(_packageRequestInput.Name, out var packageRequest) ? packageRequest : null,
                ct),
            ProposePlanTool => await McpAuthoringRequestTools.ProposePlanAsync(
                context,
                arguments[_applicationInput.Name],
                arguments[_titleInput.Name],
                arguments[_planInput.Name],
                arguments.TryGetValue(_textInput.Name, out var words) ? words : null,
                arguments.TryGetValue(_autoAcceptInput.Name, out var autoAccept) && bool.Parse(autoAccept),
                ct),
            ReadRequestTool => await McpAuthoringRequestTools.ReadRequestAsync(
                context, arguments[_applicationInput.Name], arguments[_authoringRequestInput.Name], ct),
            _ => throw new InvalidOperationException("The tool has no implementation."),
        };
    }

    // Runs a tool of the eight that work on a draft. A call names its draft or its authoring request, never both and never neither. A call
    // that names the request works on the request's draft, which the first write makes, and may be sent to the request's page instead.
    private static async Task<(object? Output, string? Error)> OnDraftAsync(
        McpToolContext context,
        IReadOnlyDictionary<string, string> arguments,
        McpWriteTools.RequestUse use,
        Func<string, Guid?, Task<(object? Output, string? Error)>> run,
        CancellationToken ct)
    {
        var named = arguments.TryGetValue(_eitherDraftInput.Name, out var draft);
        var namedRequest = arguments.TryGetValue(_requestWriteInput.Name, out var authoringRequest);
        if (named == namedRequest)
        {
            return (null, "Name the draft or the authoring request, not both.");
        }

        if (!namedRequest)
        {
            return await run(draft!, null);
        }

        var (resolved, request, gate, error) = await McpWriteTools.ResolveRequestAsync(
            context, arguments[_applicationInput.Name], authoringRequest!, use, ct);
        return gate is not null ? (gate, null) : resolved is null ? (null, error) : await run(resolved, request);
    }

    private static IResult ToolError(JsonNode? id, string title) =>
        Result(id, new JsonObject
        {
            ["content"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = title }),
            ["isError"] = true,
        });

    [LoggerMessage(LogLevel.Information, "MCP tool {Tool} was called by client {ClientId}: {Outcome}.")]
    private static partial void LogToolCall(ILogger logger, string tool, string? clientId, string outcome);

    /// <summary>The body as JSON, which is null when it is empty or not JSON, and whether it is larger than the limit.</summary>
    private static async Task<(JsonNode? Body, bool TooLarge)> ReadBodyAsync(HttpRequest request)
    {
        using var buffer = new MemoryStream();
        var chunk = new byte[4096];
        try
        {
            int read;
            while ((read = await request.Body.ReadAsync(chunk, request.HttpContext.RequestAborted)) > 0)
            {
                if (buffer.Length + read > MaxBodyBytes)
                {
                    return (null, true);
                }

                buffer.Write(chunk, 0, read);
            }
        }
        catch (BadHttpRequestException exception) when (exception.StatusCode == StatusCodes.Status413PayloadTooLarge)
        {
            return (null, true);
        }

        try
        {
            return (JsonNode.Parse(buffer.ToArray()), false);
        }
        catch (JsonException)
        {
            return (null, false);
        }
    }

    private static IResult Result(JsonNode? id, JsonNode result) =>
        Results.Json(new JsonObject { ["jsonrpc"] = "2.0", ["id"] = id, ["result"] = result });

    private static IResult Error(int status, JsonNode? id, int code, string text, JsonNode? data = null)
    {
        var error = new JsonObject { ["code"] = code, ["message"] = text };
        if (data is not null)
        {
            error["data"] = data;
        }

        return Results.Json(new JsonObject { ["jsonrpc"] = "2.0", ["id"] = id, ["error"] = error }, statusCode: status);
    }
}

/// <summary>
/// What a tool answers when a rule sends the person to the request's page instead of refusing outright, see
/// <c>docs/reference/mcp-server.md#tools</c> (the page's address and the accept gate). <paramref name="Message"/> is the rule's text and
/// <paramref name="Address"/> the page's address, and <paramref name="Ask"/> says what the person does there, such as "Accept it on the request's page". The server turns it into <c>-32042</c> or a tool error, so a tool never builds a JSON-RPC error itself.
/// </summary>
internal sealed record McpGate(string Message, string Address, string Ask);

/// <summary>The endpoint metadata of the protected-resource metadata route, which the guard reads to keep a preview tenant off it.</summary>
internal sealed class McpMetadataRoute
{
    public static readonly McpMetadataRoute Instance = new();

    private McpMetadataRoute()
    {
    }
}

/// <summary>
/// One property of a tool's input: its name, what it holds, whether a call must give it and its JSON type, <c>string</c>,
/// <c>object</c>, <c>boolean</c> or <c>array</c>, a list of strings.
/// </summary>
internal sealed record ToolProperty(string Name, string Description, bool Required, string Type = "string");

/// <summary>
/// A tool of the MCP server: its name, its description and the properties of its input. A <paramref name="Paged"/> tool answers an
/// output over 1 MiB in pages, see <see href="docs/reference/mcp-server.md#limits">limits</see>, so it also takes the optional
/// <c>cursor</c> input that its description explains.
/// </summary>
internal sealed record ToolDefinition(string Name, string Description, IReadOnlyList<ToolProperty> Properties, bool Paged = false)
{
    private const string PagedDescription =
        " An output over 1 MiB comes in pages of part and cursor: join the parts in order, and call again with the same input and the cursor for the next page. "
        + "The last page's cursor is null.";

    /// <summary>The properties of the tool's input: its own and, for a paged tool, the <c>cursor</c>.</summary>
    public IReadOnlyList<ToolProperty> Inputs => Paged ? [.. Properties, McpServer.PageCursor] : Properties;

    /// <summary>The <c>tools/list</c> entry: the name, the description and an input schema that lists exactly the inputs.</summary>
    public JsonObject Describe()
    {
        var properties = new JsonObject();
        foreach (var property in Inputs)
        {
            var described = new JsonObject { ["type"] = property.Type, ["description"] = property.Description };
            if (property.Type == "array")
            {
                described["items"] = new JsonObject { ["type"] = "string" };
            }

            properties[property.Name] = described;
        }

        return new JsonObject
        {
            ["name"] = Name,
            ["description"] = Paged ? Description + PagedDescription : Description,
            ["inputSchema"] = new JsonObject
            {
                ["type"] = "object",
                ["properties"] = properties,
                ["required"] = new JsonArray([.. Inputs.Where(property => property.Required).Select(property => (JsonNode)property.Name)]),
                ["additionalProperties"] = false,
            },
        };
    }

    /// <summary>
    /// The arguments by property name, or null when they break the input schema: a key that is not a property, a required
    /// property that is missing or a value that is not of the property's type. An <c>object</c> value and an <c>array</c> value, which must be a list of strings, are kept as their JSON text, and a <c>boolean</c> value, which must be <c>true</c> or <c>false</c> and not a text or a number, as <c>true</c> or <c>false</c>.
    /// A missing <c>arguments</c> is none.
    /// </summary>
    public IReadOnlyDictionary<string, string>? Read(JsonNode? arguments)
    {
        if (arguments is not null and not JsonObject)
        {
            return null;
        }

        var values = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var (key, value) in arguments?.AsObject() ?? [])
        {
            if (Inputs.FirstOrDefault(property => property.Name == key) is not { } property || ReadValue(property, value) is not { } content)
            {
                return null;
            }

            values[key] = content;
        }

        return Inputs.All(property => !property.Required || values.ContainsKey(property.Name)) ? values : null;
    }

    private static string? ReadValue(ToolProperty property, JsonNode? value) => property.Type switch
    {
        "object" => (value as JsonObject)?.ToJsonString(),
        "boolean" => value is JsonValue flag && flag.TryGetValue<bool>(out var on) ? (on ? "true" : "false") : null,
        "array" => value is JsonArray list && list.All(item => item is JsonValue text && text.TryGetValue<string>(out _)) ? list.ToJsonString() : null,
        _ => value is JsonValue text && text.TryGetValue<string>(out var content) ? content : null,
    };
}
