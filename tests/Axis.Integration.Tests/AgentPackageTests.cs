using System.Runtime.Versioning;
using System.Text.Json.Nodes;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Configuration.Tests;
using Axis.Data.Storage;
using Axis.Processes.Storage;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using static Axis.Integration.Tests.AgentPlanningTests;
using static Axis.Integration.Tests.AgentWorkingTests;
using static Axis.Integration.Tests.AuthoringRealm;

namespace Axis.Integration.Tests;

/// <summary>
/// A request that the agent host's engine turn works writes an application's package, the engine's checks test it and a failing test moves the request to <c>fixing</c>, see
/// <c>docs/reference/authoring-requests.md#states</c>. Each test sends the request through the send route, plans it on the engine turn and approves it through the approve route, see
/// <c>docs/reference/authoring-requests.md#routes</c>, and runs the turns one at a time up to the step it tests. The host is built and not started. The tools act for the author, so an author without the developer role is refused by the MCP
/// server and the model gets the refusal as a tool error. The Keycloak user of <see cref="AuthoringRealm"/> holds only the author role, so a test makes
/// it the developer role with <c>Studio:DeveloperRole</c> to allow the tools, and another role name to refuse them. The model is the scripted adapter.
/// The tests use a stub shell script for Trivy, so they are skipped on Windows.
/// </summary>
[Collection(PackageBuilds.Name)]
[UnsupportedOSPlatform("windows")]
public sealed class AgentPackageTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    private readonly string _revisions = Directory.CreateTempSubdirectory("axis-agent-package-revisions-").FullName;
    private AuthoringRealm? _realm;
    private Uri _engineAddress = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    private AuthoringRealm Realm => _realm ?? throw new InvalidOperationException("The realm is not started.");

    [Fact]
    public async Task A_request_that_writes_a_package_with_a_failing_test_stores_the_package_check_as_failed_and_moves_to_fixing()
    {
        await StartAsync(developerRole: "author");
        using var client = await Realm.SignInAsync();
        var script = new ScriptedModelAdapter(
        [
            Plan("Add a tools package."),
            new ModelAnswer(
                [
                    PackageFile("manifest-1", "axis-package.json", McpTestPackageTests.Manifest),
                    PackageFile("adapter-1", "adapter.py", "import sys\n"),
                    PackageFile("lock-1", "requirements.txt", McpTestPackageTests.NoDependencies),
                    PackageFile("tests-1", "test_tools.py", McpTestPackageTests.ToolsTests),
                ],
                ModelStopReason.ToolUse,
                new ModelTokens(100, 20)),
            new ModelAnswer([new ModelText("Done.")], ModelStopReason.EndTurn, new ModelTokens(30, 10)),
        ]);
        using var trivy = new StubTrivy(StubTrivy.NoFindings);
        using var extensions = new TemporaryFolder();
        await using var packageHost = await TestPackageHost.StartAsync(
            extensions.Path, settings: new Dictionary<string, string?> { ["PackageBuild:Trivy"] = trivy.Command });
        await using var host = await BuildEngineAgentAsync(script, new RecordingHandler(Realm.Factory.Server.CreateHandler()));
        await using var publisher = StudioPublishTests.RunPublisher(
            Tenant,
            Host,
            Realm.SchemaConnection,
            extra: new Dictionary<string, string?>
            {
                ["Extensions:ApplicationPackages"] = "true",
                ["Extensions:Runners:Application"] = packageHost.Address,
                ["PackageBuild:Python"] = "axis-no-such-python-9183746520",
            });
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await PlanAndApproveAsync(client, turn);
        await TurnsUntilStepAsync(turn, Realm.SchemaConnection, id, "check", most: 4);

        // The scenario outcome is not asserted: the scenario run may also try to build the package.
        Assert.True(await StateAsync(id) == "fixing", await ChecksAsync(id));
        Assert.Equal("failed", await ScalarAsync($"SELECT outcome FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'check'"));
        Assert.Equal("failed", await CheckAsync(id, "->'packages'->>'outcome'"));
        var items = JsonNode.Parse(await CheckAsync(id, "->'packages'->'items'"))!.AsArray();
        var tested = Assert.Single(items)!;
        Assert.Equal("tools", tested["package"]!.GetValue<string>());
        Assert.Equal("failed", tested["status"]!.GetValue<string>());
        var failing = Assert.Single(tested["tests"]!.AsArray(), test => test!["name"]!.GetValue<string>() == "test_tools.ToolsCase.test_fails")!;
        Assert.Equal("failed", failing["outcome"]!.GetValue<string>());
        var draft = await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{id}'");
        Assert.Equal(
            "4",
            await ScalarAsync($"SELECT count(*) FROM axis.audit_records WHERE action = 'mcp.toolCalled' AND details->>'tool' = 'write_package_file' AND details->>'draftId' = '{draft}'"));
    }

    [Fact]
    public async Task An_author_without_the_developer_role_gets_the_refusal_of_the_server_as_a_tool_error_and_no_package_file_is_written()
    {
        await StartAsync(developerRole: "developer");
        using var client = await Realm.SignInAsync();
        var script = new ScriptedModelAdapter(
        [
            Plan("Add a tools package."),
            new ModelAnswer([PackageFile("manifest-1", "axis-package.json", McpTestPackageTests.Manifest)], ModelStopReason.ToolUse, new ModelTokens(10, 5)),
            new ModelAnswer([new ModelText("Done.")], ModelStopReason.EndTurn, new ModelTokens(10, 5)),
        ]);
        var server = new RecordingHandler(Realm.Factory.Server.CreateHandler());
        await using var host = await BuildEngineAgentAsync(script, server);
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await PlanAndApproveAsync(client, turn);
        await TurnsUntilStepAsync(turn, Realm.SchemaConnection, id, "work");

        // The call that holds the tool results is the work session's call after its first, found by its content: the plan session made the first call of the script.
        var result = Assert.Single(
            script.Calls.SelectMany(call => call.Messages[^1].Content.OfType<ModelToolResult>()),
            found => found.CallId == "manifest-1");
        Assert.Equal("manifest-1", result.CallId);
        Assert.True(result.IsError);
        Assert.Equal("You do not hold the developer role.", result.Content);
        Assert.Contains("write_package_file", server.ToolCalls);
        Assert.Equal(
            "0",
            await ScalarAsync("SELECT count(*) FROM axis.audit_records WHERE action = 'mcp.toolCalled' AND details->>'tool' = 'write_package_file'"));
    }

    public ValueTask InitializeAsync() => ValueTask.CompletedTask;

    public async ValueTask DisposeAsync()
    {
        if (_realm is not null)
        {
            await _realm.DisposeAsync();
        }

        Directory.Delete(_revisions, recursive: true);
    }

    // Builds the realm of the test: its server allows application packages for the tenant, and its developer role is the Keycloak role developerRole.
    private async Task StartAsync(string developerRole)
    {
        _engineAddress = await engine.BaseAddressAsync();
        _realm = new AuthoringRealm(keycloak, database, engine, configure: (builder, _) => Configure(builder, developerRole));
        await _realm.InitializeAsync();

        // The publisher serves a tenant only when its database holds every migration, the processes module's too.
        await using (var processes = new ProcessesDbContext(new DbContextOptionsBuilder<ProcessesDbContext>().UseNpgsql(_realm.SchemaConnection).Options))
        {
            await processes.Database.MigrateAsync(CancellationToken);
        }

        await PostgreSqlServer.GrantRuntimeRoleAsync(_realm.SchemaConnection, CancellationToken);
    }

    // The draft needs the history of the application's folder, as AgentCheckingTests sets it.
    private void Configure(IWebHostBuilder builder, string developerRole)
    {
        builder.UseSetting("Studio:RevisionsPath", _revisions);
        builder.UseSetting("Modules:Path", SampleModules.Path);
        builder.UseSetting("Extensions:Path", SamplePackages.Path);
        builder.UseSetting("Studio:DeveloperRole", developerRole);

        // The server also reaches the engine, which the approve route needs.
        builder.UseSetting("Ai:EngineUrl", _engineAddress.ToString());

        // The configuration source has no switch, so the host turns it on for every tenant.
        builder.ConfigureTestServices(PackagesOnCatalog.Switch);
    }

    // The model leaves out the draft, so the agent host fills in the request's.
    private static ModelToolCall PackageFile(string callId, string path, string content) =>
        new(
            callId,
            "write_package_file",
            AgentPlanningTests.Json(new JsonObject { ["application"] = "PurchaseRequests", ["package"] = "tools", ["path"] = path, ["content"] = content }.ToJsonString()));

    // The host of a test whose sessions run on the real engine. The host is built and not started, so only the test's turns run.
    private async Task<WebApplication> BuildEngineAgentAsync(ScriptedModelAdapter script, RecordingHandler server) =>
        BuildAgent(Realm, script, server, new Dictionary<string, string?> { ["Ai:EngineUrl"] = (await engine.BaseAddressAsync()).ToString() });

    // A part of the check step's checks, such as "->'packages'->>'outcome'".
    private Task<string> CheckAsync(Guid id, string part) =>
        ScalarAsync($"SELECT checks{part} FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'check'");

    // The stored checks, as the message of an assertion that fails.
    private Task<string> ChecksAsync(Guid id) =>
        ScalarAsync($"SELECT 'state ' || (SELECT state FROM axis.authoring_requests WHERE id = '{id}') || ': ' || coalesce(string_agg(outcome || ' ' || coalesce(checks::text, ''), '; '), '') FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'check'");

    private async Task<string> ScalarAsync(string sql) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(Realm.SchemaConnection, sql, CancellationToken), System.Globalization.CultureInfo.InvariantCulture) ?? "";

    private Task<string> StateAsync(Guid id) => ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'");
}
