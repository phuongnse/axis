using System.Collections.Concurrent;
using System.Net;
using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Configuration.Tests;
using Axis.Data.Engine;
using Axis.Data.Storage;
using Axis.Processes.Storage;
using Axis.Server.Studio;
using Axis.Studio;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using static Axis.Integration.Tests.AgentPlanningTests;
using static Axis.Integration.Tests.AgentWorkingTests;
using static Axis.Integration.Tests.AuthoringRealm;
using static Axis.Integration.Tests.EngineTurnRunAgentTests;
using static Axis.Server.Tests.Polling;

namespace Axis.Integration.Tests;

/// <summary>
/// An outside app's change ends when its own check passes, see <c>docs/reference/mcp-server.md#tools</c> and <c>docs/reference/authoring-requests.md#states</c>. The request is stored as
/// <c>propose_plan</c> stores it and approved through the route, and the app calls the MCP server as the author in a real Keycloak. A <c>validate_draft</c> with no error diagnostic, or a
/// <c>run_scenarios</c> read-back of a succeeded run, on a draft with a change moves the request to <c>checking</c> with a <c>work</c> step of 0 tokens, where the engine asks for the checks.
/// The agent host's turns then run the checks and the review on the author's own connection, so the request's tokens are the review's. A check with an error diagnostic and a Studio request end nothing.
/// </summary>
public sealed class OutsideAppChangeEndTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    private const string OutsideClient = "outside-app";
    private const string Version = "2025-11-25";
    private const string Scenario = "FinanceReviewAdded";
    private const string Words = "Add a budget field";

    private readonly string _revisions = Directory.CreateTempSubdirectory("axis-outside-change-revisions-").FullName;
    private readonly string _keyFile = Path.Combine(Path.GetTempPath(), $"axis-outside-change-key-{Guid.NewGuid():N}.txt");
    private AuthoringRealm _realm = null!;
    private string _folder = null!;
    private Uri _engineAddress = null!;
    private HttpClient? _mcp;
    private string? _token;
    private string? _session;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_passing_validate_draft_ends_an_outside_apps_change_and_the_agent_host_reviews_it_on_the_authors_key_so_the_requests_tokens_are_the_reviews()
    {
        using var client = await _realm.SignInAsync();
        var id = await ProposeAsync(_realm.UserId);
        await ApproveRouteAsync(client, id);
        await OpenMcpAsync(id);
        await WriteScenarioAsync(id);

        var validated = await CallAsync("validate_draft", Arguments(("authoringRequest", id.ToString("D"))));

        // The tool answers its diagnostics as before, and the request waits in checking for the agent host's checks.
        Assert.False(validated.IsError, validated.Error);
        Assert.DoesNotContain(validated.Output!["diagnostics"]!.AsArray(), diagnostic => diagnostic!["severity"]!.GetValue<string>() == "error");
        Assert.Equal("checking", await StateAsync(id));
        Assert.Equal("write,work", await KindsAsync(id));
        Assert.Equal("0", await ScalarAsync($"SELECT tokens FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'work'"));
        Assert.Equal("runChecks", await ScalarAsync($"SELECT engine_state->'pending'->0->>'kind' FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("0", await ScalarAsync($"SELECT tokens FROM axis.authoring_requests WHERE id = '{id}'"));

        // The agent host runs the checks, then the review on a binding that needs a key, which only the author's connection gives.
        var keys = new RecordingKeys();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        var script = new ScriptedModelAdapter([ReviewAnswer(inputTokens: 50, outputTokens: 7)]);
        await using var host = BuildAgent(
            _realm, script, new RecordingHandler(_realm.Factory.Server.CreateHandler()), HostSettings(), configure: services => services.AddSingleton<IAuthorKeys>(keys));
        var turn = host.Services.GetRequiredService<EngineTurn>();

        await RunTurnsAsync(turn);

        Assert.Equal("ready", await StateAsync(id));
        Assert.Equal("write,work,check,review", await KindsAsync(id));
        Assert.Equal("passed", await ScalarAsync($"SELECT outcome FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'check'"));
        Assert.Equal("passed", await ScalarAsync($"SELECT outcome FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'review'"));
        var review = long.Parse(await ScalarAsync($"SELECT tokens FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'review'"), System.Globalization.CultureInfo.InvariantCulture);
        Assert.True(review > 0);
        Assert.Equal(review.ToString(System.Globalization.CultureInfo.InvariantCulture), await ScalarAsync($"SELECT tokens FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Single(script.Calls);
        Assert.NotEmpty(keys.Reads);
        Assert.All(keys.Reads, read => Assert.Equal((Tenant, _realm.UserId), read));
    }

    [Fact]
    public async Task An_outside_apps_review_is_not_reviewed_when_its_author_has_no_ai_so_the_request_is_ready_for_its_author_alone_even_when_auto_accept_is_on()
    {
        using var client = await _realm.SignInAsync();
        var id = await ProposeAsync(_realm.UserId, autoAccept: true);
        // The application and the request both allow auto-accept, which a passed review would use.
        await EngineTurnRunAgentTests.SetAutoAcceptAsync(_realm.SchemaConnection, id, on: true);
        await ApproveRouteAsync(client, id);
        await OpenMcpAsync(id);
        await WriteScenarioAsync(id);
        var validated = await CallAsync("validate_draft", Arguments(("authoringRequest", id.ToString("D"))));
        Assert.False(validated.IsError, validated.Error);
        Assert.Equal("checking", await StateAsync(id));

        // The agent host's binding needs a key, and the author has no connection: the review makes no model call.
        var keys = new NoKeys();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        var script = new ScriptedModelAdapter([]);
        await using var host = BuildAgent(
            _realm, script, new RecordingHandler(_realm.Factory.Server.CreateHandler()), HostSettings(), configure: services => services.AddSingleton<IAuthorKeys>(keys));

        await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>());

        Assert.Equal("ready", await StateAsync(id));
        Assert.Equal("write,work,check,review", await KindsAsync(id));
        Assert.Equal("notReviewed", await ScalarAsync($"SELECT outcome FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'review'"));
        Assert.Equal("true", await ScalarAsync($"SELECT (checks IS NULL)::text FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'review'"));
        Assert.Equal("0", await ScalarAsync($"SELECT tokens FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'review'"));
        Assert.Equal("0", await ScalarAsync($"SELECT tokens FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Empty(script.Calls);
        Assert.NotEmpty(keys.Reads);

        // The engine waits for the author: it asks for no accept, and the app's accept_draft stops at the gate and stores nothing.
        Assert.Equal("0", await ScalarAsync($"SELECT count(*) FROM axis.authoring_requests r, jsonb_array_elements(r.engine_state->'pending') p WHERE r.id = '{id}' AND p->>'kind' = 'accept'"));
        var draft = await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{id}'");
        var accepted = await CallAsync("accept_draft", Arguments(("authoringRequest", id.ToString("D"))));
        Assert.True(accepted.IsError);
        Assert.StartsWith("The last check and review of the authoring request did not both pass.", accepted.Error, StringComparison.Ordinal);
        Assert.Contains($"request={id:D}", accepted.Error, StringComparison.Ordinal);
        Assert.Equal("0", await ScalarAsync($"SELECT count(*) FROM axis.publish_requests WHERE kind = 'accept' AND draft_id = '{draft}'"));
        Assert.Equal("write,work,check,review", await KindsAsync(id));
        Assert.Equal("ready", await StateAsync(id));
    }

    [Fact]
    public async Task A_validate_draft_with_an_error_diagnostic_leaves_an_outside_apps_request_working_and_its_engine_revision_unchanged()
    {
        using var client = await _realm.SignInAsync();
        var id = await ProposeAsync(_realm.UserId);
        await ApproveRouteAsync(client, id);
        await OpenMcpAsync(id);
        var broken = new JsonObject
        {
            ["id"] = Guid.NewGuid().ToString("D"),
            ["kind"] = "entity",
            ["name"] = "BrokenThing",
            ["formatVersion"] = 1,
            ["fields"] = new JsonArray(new JsonObject { ["name"] = "title", ["type"] = "nonsense" }),
        };
        Assert.False((await CallAsync("write_resource", Arguments(("authoringRequest", id.ToString("D"))), ("content", broken.ToJsonString()))).IsError);
        var before = await ScalarAsync($"SELECT engine_revision FROM axis.authoring_requests WHERE id = '{id}'");

        var validated = await CallAsync("validate_draft", Arguments(("authoringRequest", id.ToString("D"))));

        Assert.False(validated.IsError, validated.Error);
        Assert.Contains(validated.Output!["diagnostics"]!.AsArray(), diagnostic => diagnostic!["severity"]!.GetValue<string>() == "error");
        Assert.Equal("working", await StateAsync(id));
        Assert.Equal("write", await KindsAsync(id));
        Assert.Equal(before, await ScalarAsync($"SELECT engine_revision FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    [Fact]
    public async Task A_passing_validate_draft_on_a_studio_request_leaves_it_working_with_no_work_step()
    {
        using var client = await _realm.SignInAsync();
        var script = new ScriptedModelAdapter([Plan("Add a finance review step.")]);
        await using var host = BuildAgent(
            _realm, script, new RecordingHandler(_realm.Factory.Server.CreateHandler()), new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var id = await SendAndPlanAsync(client, host.Services.GetRequiredService<EngineTurn>());
        await ApproveRouteAsync(client, id);
        Assert.Equal("studio", await ScalarAsync($"SELECT client FROM axis.authoring_requests WHERE id = '{id}'"));
        await OpenMcpAsync(id);
        await WriteScenarioAsync(id);
        var before = await ScalarAsync($"SELECT engine_revision FROM axis.authoring_requests WHERE id = '{id}'");

        var validated = await CallAsync("validate_draft", Arguments(("authoringRequest", id.ToString("D"))));

        Assert.False(validated.IsError, validated.Error);
        Assert.DoesNotContain(validated.Output!["diagnostics"]!.AsArray(), diagnostic => diagnostic!["severity"]!.GetValue<string>() == "error");
        Assert.Equal("working", await StateAsync(id));
        Assert.Equal("plan,write", await KindsAsync(id));
        Assert.Equal(before, await ScalarAsync($"SELECT engine_revision FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    [Fact]
    public async Task A_run_scenarios_read_back_of_a_succeeded_run_ends_an_outside_apps_change_and_the_call_that_starts_the_run_ends_nothing()
    {
        using var client = await _realm.SignInAsync();
        var id = await ProposeAsync(_realm.UserId);
        await ApproveRouteAsync(client, id);
        await OpenMcpAsync(id);
        await WriteScenarioAsync(id);
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));

        var started = await CallAsync("run_scenarios", Arguments(("authoringRequest", id.ToString("D"))), ("names", $"""["{Scenario}"]"""));

        Assert.False(started.IsError, started.Error);
        Assert.Equal("queued", started.Output!["status"]!.GetValue<string>());
        Assert.Equal("working", await StateAsync(id));
        Assert.Equal("write", await KindsAsync(id));
        var run = started.Output["request"]!.GetValue<string>();

        var status = await WaitForAsync(
            async () =>
            {
                var read = await CallAsync("run_scenarios", Arguments(("authoringRequest", id.ToString("D")), ("request", run)));
                Assert.False(read.IsError, read.Error);
                return read.Output!["status"]!.GetValue<string>();
            },
            status => status is "succeeded" or "failed",
            "The run did not end. Is the publisher running?",
            TimeSpan.FromSeconds(180));

        Assert.Equal("succeeded", status);
        Assert.Equal("checking", await StateAsync(id));
        Assert.Equal("write,work", await KindsAsync(id));
        Assert.Equal("0", await ScalarAsync($"SELECT tokens FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'work'"));
        Assert.Equal("runChecks", await ScalarAsync($"SELECT engine_state->'pending'->0->>'kind' FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    public async ValueTask InitializeAsync()
    {
        _engineAddress = await engine.BaseAddressAsync();
        _realm = new AuthoringRealm(keycloak, database, engine, configure: Configure);
        await _realm.InitializeAsync();
        await File.WriteAllTextAsync(_keyFile, "sk-placeholder-never-sent", CancellationToken);

        // The Plan ready notice that the proposal stores needs the notifications table, which the processes migrations make.
        await using (var processes = new ProcessesDbContext(new DbContextOptionsBuilder<ProcessesDbContext>().UseNpgsql(_realm.SchemaConnection).Options))
        {
            await processes.Database.MigrateAsync(CancellationToken);
        }

        await PostgreSqlServer.GrantRuntimeRoleAsync(_realm.SchemaConnection, CancellationToken);
    }

    public async ValueTask DisposeAsync()
    {
        _mcp?.Dispose();
        await _realm.DisposeAsync();
        Directory.Delete(_revisions, recursive: true);
        File.Delete(_keyFile);
    }

    // The draft needs the history of the application's folder, and the checks need the modules and packages the application pins.
    private void Configure(IWebHostBuilder builder, string folder)
    {
        _folder = folder;
        builder.UseSetting("Studio:RevisionsPath", _revisions);
        builder.UseSetting("Modules:Path", SampleModules.Path);
        builder.UseSetting("Extensions:Path", SamplePackages.Path);
        builder.UseSetting("Ai:EngineUrl", _engineAddress.ToString());
    }

    // The agent host's binding needs a key, so its sessions run on the author's connection, which the test's recording reader answers.
    private Dictionary<string, string?> HostSettings() => new()
    {
        ["Ai:EngineUrl"] = _engineAddress.ToString(),
        ["Ai:Bindings:main:KeyFile"] = _keyFile,
    };

    // Stores the request as propose_plan does: the engine's created document in new, and the row in awaitingApproval for the outside app's client.
    private async Task<Guid> ProposeAsync(string author, bool autoAccept = false)
    {
        var services = _realm.Factory.Services;
        var id = Guid.CreateVersion7();
        var applicationId = StudioFolder.ReadManifest(_realm.FolderPath)!.Id!.Value;
        var plan = McpAuthoringRequestToolTests.ValidPlan();
        var document = await StudioAuthoringRequestEngine.CreateAsync(
            services.GetRequiredService<EngineClient>(),
            services.GetRequiredService<EngineSettings>(),
            services.GetRequiredService<TimeProvider>(),
            id,
            Words,
            applicationAllowsAutoAccept: autoAccept,
            requestAsksAutoAccept: autoAccept,
            CancellationToken);

        await using var connection = new NpgsqlConnection(PostgreSqlServer.RuntimeConnectionString(_realm.SchemaConnection));
        await connection.OpenAsync(CancellationToken);
        var outcome = await StudioAuthoringRequestEndpoints.StoreNewAsync(
            connection,
            new NewRequest(
                id, applicationId, "PurchaseRequests", author, Words, autoAccept, StudioAuthoringRequestEndpoints.AwaitingApprovalState, OutsideClient, "Outside app", plan.ToJsonString(), Words),
            document,
            null,
            CancellationToken);
        Assert.Equal(StoreResult.Stored, outcome);
        return id;
    }

    // Opens an MCP session as the author. The access token comes from the request's stored refresh token, which the realm rotates, so the new one is stored back for the agent host.
    private async Task OpenMcpAsync(Guid id)
    {
        var stored = (byte[]?)await PostgreSqlServer.AdminScalarAsync(_realm.SchemaConnection, $"SELECT refresh_token FROM axis.authoring_requests WHERE id = '{id}'", CancellationToken);
        Assert.NotNull(stored);
        var refreshToken = await AuthoringRequestTokens.DecryptAsync(_realm.Values(), Tenant, id, stored, CancellationToken);
        var (status, refreshed) = await _realm.RefreshAsync(refreshToken);
        Assert.True(status == HttpStatusCode.OK, refreshed.GetRawText());
        _token = refreshed.GetProperty("access_token").GetString()!;
        await using (var connection = new NpgsqlConnection(PostgreSqlServer.RuntimeConnectionString(_realm.SchemaConnection)))
        {
            await connection.OpenAsync(CancellationToken);
            Assert.True(await AuthoringRequestTokens.StoreAsync(connection, null, _realm.Values(), Tenant, id, refreshed.GetProperty("refresh_token").GetString()!, CancellationToken));
        }

        _mcp = _realm.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost"), AllowAutoRedirect = false, HandleCookies = false });
        using var initialized = await McpTestCalls.PostAsync(_mcp, Host, _token, McpTestCalls.Initialize(Version), null, null, null, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, initialized.StatusCode);
        _session = Assert.Single(initialized.Headers.GetValues("Mcp-Session-Id"));
    }

    // A scenario that the sample's own scenario passes as, written through the request, which makes the request's draft.
    private async Task WriteScenarioAsync(Guid id)
    {
        var scenario = JsonNode.Parse(ScenarioInput())!["content"]!.ToJsonString();
        var written = await CallAsync("write_resource", Arguments(("authoringRequest", id.ToString("D"))), ("content", scenario));
        Assert.False(written.IsError, written.Error);
    }

    private static string Arguments(params (string Name, string Value)[] more) =>
        new JsonObject([
            new("application", "PurchaseRequests"),
            .. more.Select(pair => new KeyValuePair<string, JsonNode?>(pair.Name, pair.Value)),
        ]).ToJsonString();

    // A tool call whose arguments are the application and the properties given. An argument given as JSON, the content and the names, is sent as that JSON.
    private async Task<ToolAnswer> CallAsync(string tool, string arguments, (string Name, string Value)? json = null)
    {
        if (json is { } given)
        {
            var node = JsonNode.Parse(arguments)!.AsObject();
            node[given.Name] = JsonNode.Parse(given.Value);
            arguments = node.ToJsonString();
        }

        using var response = await McpTestCalls.PostAsync(_mcp!, Host, _token, McpTestCalls.ToolCall(tool, arguments), _session, Version, null, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = JsonNode.Parse(await response.Content.ReadAsStringAsync(CancellationToken))!["result"]!;
        return result["isError"]!.GetValue<bool>()
            ? new ToolAnswer(true, null, result["content"]![0]!["text"]!.GetValue<string>())
            : new ToolAnswer(false, result["structuredContent"], null);
    }

    private async Task<string> ScalarAsync(string sql) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(_realm.SchemaConnection, sql, CancellationToken), System.Globalization.CultureInfo.InvariantCulture) ?? "";

    private Task<string> StateAsync(Guid id) => ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'");

    private Task<string> KindsAsync(Guid id) =>
        ScalarAsync($"SELECT coalesce(string_agg(kind, ',' ORDER BY ordinal), '') FROM axis.authoring_request_steps WHERE request_id = '{id}'");

    private sealed record ToolAnswer(bool IsError, JsonNode? Output, string? Error);

    // An author with no AI connection: every read answers no key, and records who it was asked for.
    private sealed class NoKeys : IAuthorKeys
    {
        private readonly ConcurrentQueue<(string Tenant, string User)> _reads = new();

        public IReadOnlyList<(string Tenant, string User)> Reads => [.. _reads];

        public Task<AuthorKey?> ReadAsync(string tenantId, string userId, ModelBindingKind preferred, CancellationToken cancellationToken)
        {
            _reads.Enqueue((tenantId, userId));
            return Task.FromResult<AuthorKey?>(null);
        }
    }

    // The author's connection, which a binding with a key file needs. It answers every read and records who it was asked for.
    private sealed class RecordingKeys : IAuthorKeys
    {
        private readonly ConcurrentQueue<(string Tenant, string User)> _reads = new();

        public IReadOnlyList<(string Tenant, string User)> Reads => [.. _reads];

        public Task<AuthorKey?> ReadAsync(string tenantId, string userId, ModelBindingKind preferred, CancellationToken cancellationToken)
        {
            _reads.Enqueue((tenantId, userId));
            return Task.FromResult<AuthorKey?>(new AuthorKey(preferred, null, "sk-author-test-key"));
        }
    }
}
