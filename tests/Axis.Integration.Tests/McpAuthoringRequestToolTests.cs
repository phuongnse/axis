using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Configuration.Tests;
using Axis.Data.Storage;
using Axis.Processes.Storage;
using Axis.Server.Studio;
using Axis.Studio;
using Axis.Tenancy;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// <c>propose_plan</c>, <c>read_request</c> and <c>request_changes</c> of the MCP server, see docs/reference/mcp-server.md#tools. <c>propose_plan</c> stores a request of the person in
/// <c>awaitingApproval</c> through the calling client, with the engine's <c>created</c> document in <c>new</c> at revision 1, which no agent host turn picks up, see
/// docs/reference/authoring-request-engine.md#states. It refuses an invalid plan, a tenant with AI authoring off and a used-up quota with a tool error that stores nothing.
/// <c>read_request</c> answers the read route's answer plus the page's address, and another application's request is a tool error. <c>request_changes</c> sends the author's
/// <c>ready</c> request back to work with a <c>changeRequest</c> step, as the request-changes route does, and refuses another author, a request that is not <c>ready</c> and a bad comment with
/// a tool error that stores nothing. The server is tenant <c>a</c> on a real
/// PostgreSQL database and Keycloak and the real engine, and the folder holds the purchase-requests sample.
/// </summary>
public sealed class McpAuthoringRequestToolTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine)
    : IClassFixture<PostgreSqlFixture>, IAsyncLifetime
{
    private const string Host = "localhost";
    private const string Version = "2025-11-25";
    private const string Application = "PurchaseRequests";
    private const string PlanReadyNotice = "notices.authoringPlanReady.subject";

    private readonly string _applications = Directory.CreateTempSubdirectory("axis-mcp-request-").FullName;
    private readonly string _revisions = Directory.CreateTempSubdirectory("axis-mcp-request-revisions-").FullName;
    private readonly List<IAsyncDisposable> _disposables = [];
    private Uri? _authority;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    private string Folder => Path.Combine(_applications, "purchase-requests");

    [Fact]
    public async Task A_proposed_plan_is_stored_in_awaiting_approval_through_the_calling_client_and_the_agent_host_never_picks_it_up()
    {
        await using var host = await OpenAsync("mcp_plan");

        var proposed = await host.CallAsync("propose_plan", Arguments(("title", "Add a budget field"), ("plan", ValidPlan()), ("autoAccept", true)));

        Assert.False(proposed.IsError, proposed.Error);
        var id = proposed.Output!["id"]!.GetValue<string>();
        Assert.Equal("awaitingApproval", proposed.Output["state"]!.GetValue<string>());
        Assert.Equal(KeycloakFixture.McpClientId, proposed.Output["app"]!["client"]!.GetValue<string>());
        Assert.Null(proposed.Output["app"]!["name"]);
        Assert.Equal($"https://{Host}/studio?app={Application}&view=requests&request={id}", proposed.Output["address"]!.GetValue<string>());
        var answeredTitle = proposed.Output["title"]!.GetValue<string>();
        Assert.Equal("Add a budget field", answeredTitle);
        Assert.Equal("Add a budget field", proposed.Output["text"]!.GetValue<string>());
        Assert.True(proposed.Output["autoAccept"]!.GetValue<bool>());
        Assert.Equal("Add a budget field.", proposed.Output["plan"]!["summary"]!.GetValue<string>());

        Assert.Equal(
            $"awaitingApproval|{KeycloakFixture.McpClientId}|true|Add a budget field|Add a budget field|{host.Subject}|true",
            await ScalarAsync(
                host.Database,
                $"SELECT state || '|' || client || '|' || (client_name IS NULL) || '|' || title || '|' || text || '|' || author || '|' || auto_accept FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("Add a budget field.", await ScalarAsync(host.Database, $"SELECT plan->>'summary' FROM axis.authoring_requests WHERE id = '{id}'"));

        // The engine's document is the one of created alone: in new at revision 1 with nothing pending, so no turn offers or claims it.
        Assert.Equal("new", await ScalarAsync(host.Database, $"SELECT engine_state->>'state' FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(1L, await ScalarAsync(host.Database, $"SELECT engine_revision FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(0, await ScalarAsync(host.Database, $"SELECT jsonb_array_length(engine_state->'pending') FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Null(await ScalarAsync(host.Database, $"SELECT refresh_token FROM axis.authoring_requests WHERE id = '{id}'"));

        // The send's audit record and the author's Plan ready notice, and no tool record.
        Assert.Equal(
            1L,
            await ScalarAsync(host.Database, $"SELECT count(*) FROM axis.audit_records WHERE action = 'authoringRequest.sent' AND details->>'requestId' = '{id}' AND actor = '{host.Subject}'"));
        Assert.Equal(0L, await ScalarAsync(host.Database, "SELECT count(*) FROM axis.audit_records WHERE action = 'mcp.toolCalled'"));
        Assert.Equal(
            1L,
            await ScalarAsync(
                host.Database,
                $"SELECT count(*) FROM axis.notifications WHERE subject_key = '{PlanReadyNotice}' AND recipient = '{host.Subject}' AND \"values\"->>'request' = '{id}'"));

        // The words the app gives are kept, and the same plan is proposed again as another request.
        var again = await host.CallAsync("propose_plan", Arguments(("title", "Add a budget field"), ("plan", ValidPlan()), ("text", "Budgets need a field.")));
        Assert.False(again.IsError, again.Error);
        Assert.Equal("Budgets need a field.", again.Output!["text"]!.GetValue<string>());
        Assert.False(again.Output["autoAccept"]!.GetValue<bool>());
        Assert.NotEqual(id, again.Output["id"]!.GetValue<string>());
        Assert.Equal(2L, await ScalarAsync(host.Database, "SELECT count(*) FROM axis.authoring_requests"));
    }

    [Fact]
    public async Task A_call_that_breaks_a_rule_is_a_tool_error_that_stores_nothing_and_a_person_without_the_author_role_is_a_403()
    {
        await using var host = await OpenAsync("mcp_refuse");

        var noSummary = ValidPlan();
        noSummary.Remove("summary");
        var invalid = await host.CallAsync("propose_plan", Arguments(("title", "Add a budget field"), ("plan", noSummary)));
        Assert.True(invalid.IsError);
        Assert.Equal("The plan's summary must be a text that is not blank.", invalid.Error);
        var longTitle = await host.CallAsync("propose_plan", Arguments(("title", new string('t', 81)), ("plan", ValidPlan())));
        Assert.Equal("The title must have at most 80 characters.", longTitle.Error);
        var blankText = await host.CallAsync("propose_plan", Arguments(("title", "Add a budget field"), ("plan", ValidPlan()), ("text", " ")));
        Assert.Equal("The text must be 1 to 4000 characters and not blank.", blankText.Error);
        var noApplication = await host.CallAsync("propose_plan", Arguments(("title", "Add a field"), ("plan", ValidPlan())).Replace(Application, "Nothing", StringComparison.Ordinal));
        Assert.True(noApplication.IsError);
        Assert.Equal(0L, await ScalarAsync(host.Database, "SELECT count(*) FROM axis.authoring_requests"));

        // A person without the author role is refused by the route before any tool runs.
        var requester = await McpTestCalls.RequestTokenAsync(_authority!, "requester", KeycloakFixture.McpClientId, KeycloakFixture.McpClientSecret, CancellationToken);
        foreach (var tool in new[] { "propose_plan", "read_request" })
        {
            using var denied = await McpTestCalls.PostAsync(
                host.Client,
                Host,
                requester,
                McpTestCalls.ToolCall(tool, Arguments(("title", "A"), ("plan", ValidPlan()), ("authoringRequest", Guid.NewGuid().ToString("D")))),
                host.Session,
                Version,
                null,
                CancellationToken);
            Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        }

        Assert.Equal(0L, await ScalarAsync(host.Database, "SELECT count(*) FROM axis.authoring_requests"));
    }

    [Fact]
    public async Task A_tenant_with_ai_authoring_off_refuses_the_call_with_the_sends_title_and_stores_nothing()
    {
        await using var host = await OpenAsync(
            "mcp_off",
            builder => builder.ConfigureTestServices(services => ChangedTenantCatalog.Change(services, entry => entry with { AiAuthoring = false })));

        var refused = await host.CallAsync("propose_plan", Arguments(("title", "Add a budget field"), ("plan", ValidPlan())));

        Assert.True(refused.IsError);
        Assert.Equal("AI authoring is off in this tenant.", refused.Error);
        Assert.Equal(0L, await ScalarAsync(host.Database, "SELECT count(*) FROM axis.authoring_requests"));
    }

    [Fact]
    public async Task A_tenant_with_an_authoringRequests_row_of_0_stores_every_proposed_plan_because_axis_counts_no_requests()
    {
        await using var host = await OpenAsync(
            "mcp_quota",
            builder =>
            {
                builder.InCell(1L << 40);
                builder.ConfigureTestServices(services => ChangedTenantCatalog.Change(
                    services, entry => entry with { Quotas = new Dictionary<string, long?> { ["authoringRequests"] = 0 } }));
            });

        var first = await host.CallAsync("propose_plan", Arguments(("title", "Add a budget field"), ("plan", ValidPlan())));
        var second = await host.CallAsync("propose_plan", Arguments(("title", "Add another field"), ("plan", ValidPlan())));

        Assert.False(first.IsError, first.Error);
        Assert.False(second.IsError, second.Error);
        Assert.Equal(2L, await ScalarAsync(host.Database, "SELECT count(*) FROM axis.authoring_requests"));
        Assert.Equal(2L, await ScalarAsync(host.Database, "SELECT count(*) FROM axis.audit_records WHERE action = 'authoringRequest.sent'"));
    }

    [Fact]
    public async Task A_read_request_call_answers_the_read_routes_answer_plus_the_address_and_another_applications_request_is_a_tool_error()
    {
        await using var host = await OpenAsync("mcp_read");
        var proposed = await host.CallAsync("propose_plan", Arguments(("title", "Add a budget field"), ("plan", ValidPlan())));
        var id = proposed.Output!["id"]!.GetValue<string>();

        var read = await host.CallAsync("read_request", Arguments(("authoringRequest", id)));

        Assert.False(read.IsError, read.Error);
        Assert.Equal(proposed.Output.ToJsonString(), read.Output!.ToJsonString());
        Assert.Equal(
            $"https://{Host}/studio?app={Application}&view=requests&request={id}",
            read.Output["address"]!.GetValue<string>());

        // Its body is the read route's answer with its steps, which the route's own reader gives.
        await using var connection = new NpgsqlConnection(host.Database);
        await connection.OpenAsync(CancellationToken);
        var route = await StudioAuthoringRequestEndpoints.ReadAsync(
            connection,
            Guid.Parse(id),
            StudioFolder.ReadManifest(Folder)!.Id!.Value,
            Application,
            steps: true,
            read.Output["authorName"]?.GetValue<string>(),
            CancellationToken);
        var expected = JsonSerializer.SerializeToNode(route, JsonSerializerOptions.Web)!.AsObject();
        var body = JsonNode.Parse(read.Output.ToJsonString())!.AsObject();
        body.Remove("address");
        Assert.Equal(expected.ToJsonString(), body.ToJsonString());
        Assert.Empty(body["steps"]!.AsArray());

        // A fresh proposal names its app by the client id, because the realm gave no name there.
        Assert.Single(body["coAuthors"]!.AsArray());

        // A Studio request answers the models of its steps, the same list as the read route.
        await SetAsync(host.Database, $"UPDATE axis.authoring_requests SET client = 'studio', client_name = NULL WHERE id = '{id}'");
        await SetAsync(
            host.Database,
            $"""
            INSERT INTO axis.authoring_request_steps (id, request_id, ordinal, kind, outcome, model)
            VALUES ('{Guid.NewGuid()}', '{id}', 1, 'plan', NULL, 'model-a'),
                   ('{Guid.NewGuid()}', '{id}', 2, 'check', 'passed', NULL),
                   ('{Guid.NewGuid()}', '{id}', 3, 'review', 'passed', 'model-b'),
                   ('{Guid.NewGuid()}', '{id}', 4, 'fix', NULL, 'model-a')
            """);
        var withModels = await host.CallAsync("read_request", Arguments(("authoringRequest", id)));
        var routeWithModels = await StudioAuthoringRequestEndpoints.ReadAsync(
            connection,
            Guid.Parse(id),
            StudioFolder.ReadManifest(Folder)!.Id!.Value,
            Application,
            steps: true,
            read.Output["authorName"]?.GetValue<string>(),
            CancellationToken);
        Assert.False(withModels.IsError, withModels.Error);
        Assert.Equal(["model-a", "model-b"], withModels.Output!["coAuthors"]!.AsArray().Select(name => name!.GetValue<string>()));
        Assert.Equal(routeWithModels!.CoAuthors, withModels.Output["coAuthors"]!.AsArray().Select(name => name!.GetValue<string>()));

        // Any author reads any request of the application, so a request of another author is read too.
        await SetAsync(host.Database, $"UPDATE axis.authoring_requests SET author = 'someone-else' WHERE id = '{id}'");
        Assert.False((await host.CallAsync("read_request", Arguments(("authoringRequest", id)))).IsError);

        // A request of another application, an unknown id and an id that is not a UUID are tool errors.
        var other = Guid.NewGuid();
        await SetAsync(
            host.Database,
            $"INSERT INTO axis.authoring_requests (id, application_id, author, text, state) VALUES ('{other}', '{Guid.NewGuid()}', 'someone-else', 'Add a field.', 'planning')");
        foreach (var unknown in new[] { other.ToString("D"), Guid.NewGuid().ToString("D"), "not-an-id", other.ToString("N") })
        {
            var refused = await host.CallAsync("read_request", Arguments(("authoringRequest", unknown)));
            Assert.True(refused.IsError);
            Assert.Equal("The application has no authoring request with this id.", refused.Error);
        }
    }

    [Fact]
    public async Task A_request_changes_call_sends_the_callers_ready_request_back_to_work_with_a_change_request_step_and_answers_as_read_request_does()
    {
        await using var host = await OpenAsync("mcp_request_changes");
        var proposed = await host.CallAsync("propose_plan", Arguments(("title", "Add a budget field"), ("plan", ValidPlan())));
        var id = proposed.Output!["id"]!.GetValue<string>();
        var draft = Guid.NewGuid();
        await AuthoringRequestEngineRouteTests.StoreDocumentAsync(host.Database, id, "ready", draft: draft, round: 3);

        var changed = await host.CallAsync("request_changes", Arguments(("authoringRequest", id), ("comment", "Also add it to the form.")));

        Assert.False(changed.IsError, changed.Error);
        Assert.Equal("fixing", changed.Output!["state"]!.GetValue<string>());
        Assert.Equal($"https://{Host}/studio?app={Application}&view=requests&request={id}", changed.Output["address"]!.GetValue<string>());
        var read = await host.CallAsync("read_request", Arguments(("authoringRequest", id)));
        Assert.Equal(read.Output!.ToJsonString(), changed.Output.ToJsonString());
        Assert.Equal("fixing", await ScalarAsync(host.Database, $"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(2L, await ScalarAsync(host.Database, $"SELECT engine_revision FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(draft, await ScalarAsync(host.Database, $"SELECT draft_id FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(1L, await ScalarAsync(host.Database, $"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{id}'"));
        Assert.Equal(
            "changeRequest:Also add it to the form.",
            await ScalarAsync(host.Database, $"SELECT kind || ':' || input_summary FROM axis.authoring_request_steps WHERE request_id = '{id}'"));

        // The request is no longer ready, so a second call is refused and stores nothing more.
        var again = await host.CallAsync("request_changes", Arguments(("authoringRequest", id), ("comment", "Again.")));
        Assert.True(again.IsError);
        Assert.Equal(1L, await ScalarAsync(host.Database, $"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{id}'"));
    }

    [Fact]
    public async Task A_request_changes_call_of_another_author_an_unready_request_or_a_bad_comment_is_a_tool_error_that_stores_nothing()
    {
        await using var host = await OpenAsync("mcp_changes_refused");
        var proposed = await host.CallAsync("propose_plan", Arguments(("title", "Add a budget field"), ("plan", ValidPlan())));
        var id = proposed.Output!["id"]!.GetValue<string>();
        await AuthoringRequestEngineRouteTests.StoreDocumentAsync(host.Database, id, "ready", draft: Guid.NewGuid(), round: 3);

        var empty = await host.CallAsync("request_changes", Arguments(("authoringRequest", id), ("comment", "")));
        Assert.True(empty.IsError);
        Assert.Equal("The comment must be 1 to 2000 characters.", empty.Error);
        var tooLong = await host.CallAsync("request_changes", Arguments(("authoringRequest", id), ("comment", new string('c', 2001))));
        Assert.True(tooLong.IsError);
        Assert.Equal("The comment must be 1 to 2000 characters.", tooLong.Error);
        await AssertUnchangedAsync(host, id);

        var unknown = await host.CallAsync("request_changes", Arguments(("authoringRequest", Guid.NewGuid().ToString("D")), ("comment", "Change it.")));
        Assert.True(unknown.IsError);
        Assert.Equal("The application has no authoring request with this id.", unknown.Error);

        await AuthoringRequestEngineRouteTests.StoreDocumentAsync(host.Database, id, "awaitingApproval");
        var notReady = await host.CallAsync("request_changes", Arguments(("authoringRequest", id), ("comment", "Change it.")));
        Assert.True(notReady.IsError);
        Assert.Equal("The request is not in a state that allows this.", notReady.Error);
        await AssertUnchangedAsync(host, id);

        await AuthoringRequestEngineRouteTests.StoreDocumentAsync(host.Database, id, "ready", draft: Guid.NewGuid(), round: 3);
        await SetAsync(host.Database, $"UPDATE axis.authoring_requests SET author = 'someone-else' WHERE id = '{id}'");
        var other = await host.CallAsync("request_changes", Arguments(("authoringRequest", id), ("comment", "Change it.")));
        Assert.True(other.IsError);
        Assert.Equal("Only the author of the request may do this.", other.Error);
        await AssertUnchangedAsync(host, id);
    }

    private static async Task AssertUnchangedAsync(McpHost host, string id)
    {
        Assert.Equal(0L, await ScalarAsync(host.Database, $"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{id}'"));
        Assert.Equal(1L, await ScalarAsync(host.Database, $"SELECT engine_revision FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    public ValueTask InitializeAsync()
    {
        StudioReleaseHistoryTests.CopyDirectory(Path.Combine(AppContext.BaseDirectory, "Samples", "purchase-requests"), Folder);
        return ValueTask.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var disposable in _disposables)
        {
            await disposable.DisposeAsync();
        }

        Directory.Delete(_applications, recursive: true);
        Directory.Delete(_revisions, recursive: true);
    }

    private static string Arguments(params (string Name, object Value)[] more) =>
        new JsonObject([
            new("application", Application),
            .. more.Select(pair => new KeyValuePair<string, JsonNode?>(
                pair.Name,
                pair.Value is JsonNode node ? node.DeepClone() : JsonValue.Create(pair.Value))),
        ]).ToJsonString();

    // A plan of the shape of docs/reference/authoring-requests.md#states: a summary, one change and Axis's checklist answered item by item.
    internal static JsonObject ValidPlan() => new JsonObject
    {
        ["summary"] = "Add a budget field.",
        ["changes"] = new JsonArray("Add the budget field to the purchase request."),
        ["checklist"] = new JsonArray([.. AuthoringPlans.ChecklistItems.Select(item => (JsonNode)new JsonObject { ["item"] = item, ["how"] = "It does." })]),
    };

    private static async Task<object?> ScalarAsync(string databaseName, string sql) =>
        await PostgreSqlServer.AdminScalarAsync(databaseName, sql, CancellationToken);

    private static async Task SetAsync(string databaseName, string sql) => await ScalarAsync(databaseName, sql);

    // A host on its own database with the real engine, signed in as the author, and the session it opened.
    private async Task<McpHost> OpenAsync(string name, Action<IWebHostBuilder>? more = null)
    {
        var authority = _authority ??= await keycloak.StartAsync();
        var platform = await database.CreateDatabaseAsync($"{name}_platform", CancellationToken);
        var tenant = await database.CreateDatabaseAsync(name, CancellationToken);
        await using (var connection = new NpgsqlConnection(tenant))
        {
            await connection.OpenAsync(CancellationToken);
            await using var configuration = DataDatabaseFixture.CreateConfigurationContext(connection);
            await using var data = DataDatabaseFixture.CreateContext(connection);
            await configuration.Database.MigrateAsync(CancellationToken);
            await data.Database.MigrateAsync(CancellationToken);
        }

        await using (var processes = new ProcessesDbContext(new DbContextOptionsBuilder<ProcessesDbContext>().UseNpgsql(tenant).Options))
        {
            await processes.Database.MigrateAsync(CancellationToken);
        }

        await PostgreSqlServer.GrantRuntimeRoleAsync(tenant, CancellationToken);
        var engineUrl = await engine.BaseAddressAsync();
        var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseTestPlatform(platform);
            builder.UseSetting("Tenants:a:Hosts:0", Host);
            builder.UseSetting("Tenants:a:ConnectionString", PostgreSqlServer.RuntimeConnectionString(tenant));
            builder.UseSetting("Tenants:a:SchemaConnectionString", tenant);
            builder.UseSetting("Tenants:a:Oidc:Authority", authority.ToString());
            builder.UseSetting("Tenants:a:Oidc:ClientId", KeycloakFixture.ClientId);
            builder.UseSetting("Tenants:a:Oidc:ClientSecret", KeycloakFixture.ClientSecret);
            builder.UseSetting("Modules:Path", SampleModules.Path);
            builder.UseSetting("Extensions:Path", SamplePackages.Path);
            builder.UseSetting("Studio:AuthorRole", "author");
            builder.UseSetting("Studio:ApplicationsPath", _applications);
            builder.UseSetting("Studio:RevisionsPath", _revisions);
            builder.UseSetting("Ai:EngineUrl", engineUrl.ToString());
            more?.Invoke(builder);
        });
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri($"https://{Host}"),
            AllowAutoRedirect = false,
            HandleCookies = false,
        });
        var token = await McpTestCalls.RequestTokenAsync(authority, "author", KeycloakFixture.McpClientId, KeycloakFixture.McpClientSecret, CancellationToken);
        using var initialized = await McpTestCalls.PostAsync(client, Host, token, McpTestCalls.Initialize(Version), null, null, null, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, initialized.StatusCode);
        var session = Assert.Single(initialized.Headers.GetValues("Mcp-Session-Id"));
        var host = new McpHost(factory, client, token, session, new JwtSecurityTokenHandler().ReadJwtToken(token).Subject, tenant);
        _disposables.Add(host);
        return host;
    }

    private sealed record ToolAnswer(bool IsError, JsonNode? Output, string? Error);

    private sealed class McpHost(WebApplicationFactory<Program> factory, HttpClient client, string token, string session, string subject, string tenantConnection) : IAsyncDisposable
    {
        public HttpClient Client => client;

        public string Session => session;

        public string Subject => subject;

        public string Database => tenantConnection;

        public async Task<ToolAnswer> CallAsync(string tool, string arguments)
        {
            using var response = await McpTestCalls.PostAsync(
                client, Host, token, McpTestCalls.ToolCall(tool, arguments), session, Version, null, CancellationToken);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var result = JsonNode.Parse(await response.Content.ReadAsStringAsync(CancellationToken))!["result"]!;
            return result["isError"]!.GetValue<bool>()
                ? new ToolAnswer(true, null, result["content"]![0]!["text"]!.GetValue<string>())
                : new ToolAnswer(false, result["structuredContent"], null);
        }

        public async ValueTask DisposeAsync()
        {
            client.Dispose();
            await factory.DisposeAsync();
        }
    }
}
