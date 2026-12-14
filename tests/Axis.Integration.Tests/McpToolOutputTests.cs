using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Configuration.Tests;
using Axis.Data.Engine;
using Axis.Data.Naming;
using Axis.Data.Storage;
using Axis.Server.Mcp;
using Axis.Server.Studio;
using Axis.Server.Tests;
using Axis.Studio;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace Axis.Integration.Tests;

/// <summary>
/// Holds every tool that the MCP server offers to the rule in docs/reference/mcp-server.md#tools, see
/// <see cref="McpToolGuard"/>. The tools are read from <c>tools/list</c>, so a tool added later is called without anyone listing
/// it. The server is tenant <c>a</c> of <see cref="TaskApiFixture"/>, which holds a record, signed in through Keycloak at
/// <c>localhost</c>, with a <c>secret</c> and a <c>url</c> binding and the sign-in client secret set.
/// </summary>
public sealed class McpToolOutputTests(KeycloakFixture keycloak, TaskApiFixture fixture, NexKitEngineFixture engine) : IClassFixture<TaskApiFixture>, IAsyncLifetime
{
    private const string Host = "localhost";
    private const string Version = "2025-11-25";
    private const string BudgetApprovalId = "94f1cc25-6a68-435f-9383-36fc43aae860";

    private const string ReadyPlan =
        """{"summary":"Add a field.","questions":[],"changes":["Add the field."],"decisions":[],"risks":[],"checks":["The form shows it."],"checklist":[],"details":[]}""";

    private Uri? _authority;
    private string? _applications;
    private string? _revisions;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task No_mcp_tool_answers_a_record_value_a_secret_a_binding_value_or_the_sign_in_client_secret()
    {
        var record = await fixture.InsertRequestAsync(TaskApiFixture.TenantA, null);
        var secret = $"guard-secret-{Guid.NewGuid():N}";
        var url = $"https://guard-binding-{Guid.NewGuid():N}.example.test/api";
        var engineUrl = await engine.BaseAddressAsync();
        await using var factory = fixture.Factory.WithWebHostBuilder(builder =>
        {
            builder.UseSetting("Ai:EngineUrl", engineUrl.ToString());
            builder.UseSetting("Tenants:a:Hosts:1", Host);
            builder.UseSetting("Tenants:a:Oidc:Authority", _authority!.ToString());
            builder.UseSetting("Tenants:a:Oidc:ClientId", KeycloakFixture.ClientId);
            builder.UseSetting("Tenants:a:Oidc:ClientSecret", KeycloakFixture.ClientSecret);
            builder.UseSetting("Tenants:a:Bindings:GuardToken:Kind", "secret");
            builder.UseSetting("Tenants:a:Bindings:GuardToken:Value", secret);
            builder.UseSetting("Tenants:a:Bindings:GuardUrl:Kind", "url");
            builder.UseSetting("Tenants:a:Bindings:GuardUrl:Value", url);
            builder.UseSetting("Studio:AuthorRole", "author");

            // The Keycloak author holds the publisher role, which stands in for the developer role the shared realm has no user for.
            builder.UseSetting("Studio:DeveloperRole", "publisher");
            builder.ConfigureTestServices(PackagesOnCatalog.Switch);
            builder.UseSetting("Studio:ApplicationsPath", _applications);
            builder.UseSetting("Studio:RevisionsPath", _revisions);
            builder.UseSetting("Modules:Path", SampleModules.Path);
            builder.UseSetting("Extensions:Path", SamplePackages.Path);
        });
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri($"https://{Host}"),
            AllowAutoRedirect = false,
            HandleCookies = false,
        });
        var token = await McpTestCalls.RequestTokenAsync(_authority!, "author", KeycloakFixture.McpClientId, KeycloakFixture.McpClientSecret, CancellationToken);
        using var initialized = await McpTestCalls.PostAsync(client, Host, token, McpTestCalls.Initialize(Version), null, null, null, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, initialized.StatusCode);
        var session = Assert.Single(initialized.Headers.GetValues("Mcp-Session-Id"));

        async Task<JsonNode> SendAsync(string body)
        {
            using var response = await McpTestCalls.PostAsync(client, Host, token, body, session, Version, null, CancellationToken);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            return JsonNode.Parse(await response.Content.ReadAsStringAsync(CancellationToken))!;
        }

        // A draft of the person who holds the token, which the tools that write and check a draft are given.
        var subject = new JwtSecurityTokenHandler().ReadJwtToken(token).Subject;
        var stepApp = Path.Combine(_applications!, "step-app");
        var drafts = StudioDrafts.For(_revisions, stepApp, subject, subject, factory.Services.GetRequiredService<IStudioWriteLock>())!;
        var draft = (await drafts.CreateAsync(
            StudioRevisions.For(_revisions, stepApp, subject, subject, NullLogger<StudioRevisions>.Instance)!, CancellationToken)).Value!.Id;

        // Two package files of the draft, for the tools that read, write and delete one.
        Assert.Null((await drafts.WritePackageFileAsync(draft, "packages/guard/notes.txt", "guard notes"u8.ToArray(), null, false, CancellationToken)).Refusal);
        Assert.Null((await drafts.WritePackageFileAsync(draft, "packages/guard/old.txt", "guard old"u8.ToArray(), null, false, CancellationToken)).Refusal);

        // The draft's authoring request is working, so the tools that write and check a draft name it. A request holds one draft, so the ready
        // request below holds a second one.
        var workingRequest = Guid.NewGuid();
        await fixture.ExecuteAsync(
            TaskApiFixture.TenantA,
            "INSERT INTO axis.authoring_requests (id, application_id, author, text, state, draft_id) VALUES (@id, @application, @author, 'Add a field.', 'working', @draft)",
            ("id", workingRequest),
            ("application", Guid.Parse(StepAppManifestId())),
            ("author", subject),
            ("draft", Guid.Parse(draft)));
        var acceptDraft = (await drafts.CreateAsync(
            StudioRevisions.For(_revisions, stepApp, subject, subject, NullLogger<StudioRevisions>.Instance)!, CancellationToken)).Value!.Id;

        // The second request is ready and asked for auto-accept, the application allows it, and its last check and review passed,
        // so accept_draft queues an accept instead of refusing.
        var authoringRequest = Guid.NewGuid();
        await fixture.ExecuteAsync(
            TaskApiFixture.TenantA,
            "INSERT INTO axis.application_settings (application_id, auto_accept) VALUES (@application, true)",
            ("application", Guid.Parse(StepAppManifestId())));
        await fixture.ExecuteAsync(
            TaskApiFixture.TenantA,
            "INSERT INTO axis.authoring_requests (id, application_id, author, text, state, draft_id, auto_accept) VALUES (@id, @application, @author, 'Add a field.', 'ready', @draft, true)",
            ("id", authoringRequest),
            ("application", Guid.Parse(StepAppManifestId())),
            ("author", subject),
            ("draft", Guid.Parse(acceptDraft)));
        await fixture.ExecuteAsync(
            TaskApiFixture.TenantA,
            "INSERT INTO axis.authoring_request_steps (id, request_id, ordinal, kind, outcome) VALUES (@check, @id, 1, 'check', 'passed'), (@review, @id, 2, 'review', 'passed')",
            ("check", Guid.NewGuid()),
            ("review", Guid.NewGuid()),
            ("id", authoringRequest));

        // The third request is ready with an engine document and no accept queued, so request_changes sends it back to work instead of refusing.
        var changesRequest = Guid.NewGuid();
        var changesDraft = Guid.NewGuid();
        await fixture.ExecuteAsync(
            TaskApiFixture.TenantA,
            "INSERT INTO axis.authoring_requests (id, application_id, author, text, state, draft_id, plan, engine_state, engine_revision) "
            + "VALUES (@id, @application, @author, 'Add a field.', 'ready', @draft, @plan::jsonb, @document::jsonb, 1)",
            ("id", changesRequest),
            ("application", Guid.Parse(StepAppManifestId())),
            ("author", subject),
            ("draft", changesDraft),
            ("plan", ReadyPlan),
            ("document", EngineStateDocument.FromRequest(new AuthoringRequestToMove(changesRequest, "ready", changesDraft, ReadyPlan, 0, 0, false, 0)).ToJsonString()));

        var written = new JsonObject
        {
            ["id"] = Guid.NewGuid().ToString("D"),
            ["kind"] = "role",
            ["name"] = "guardwriter",
            ["formatVersion"] = 1,
            ["label"] = new JsonObject { ["textKey"] = "role.guardwriter" },
        };

        // A second draft, on the folder whose application pins the module, for the tool that writes a layer. The module's own
        // content is an edit with no difference.
        var purchaseApp = Path.Combine(_applications!, "purchase-requests");
        var purchaseDrafts = StudioDrafts.For(_revisions, purchaseApp, subject, subject, factory.Services.GetRequiredService<IStudioWriteLock>())!;
        var purchaseDraft = (await purchaseDrafts.CreateAsync(
            StudioRevisions.For(_revisions, purchaseApp, subject, subject, NullLogger<StudioRevisions>.Instance)!, CancellationToken)).Value!.Id;
        var purchaseRequest = Guid.NewGuid();
        await fixture.ExecuteAsync(
            TaskApiFixture.TenantA,
            "INSERT INTO axis.authoring_requests (id, application_id, author, text, state, draft_id) VALUES (@id, @application, @author, 'Add a field.', 'working', @draft)",
            ("id", purchaseRequest),
            ("application", StudioFolder.ReadManifest(purchaseApp)!.Id!.Value),
            ("author", subject),
            ("draft", Guid.Parse(purchaseDraft)));
        var moduleResource = await SendAsync(McpTestCalls.ToolCall(
            "read_module_resource",
            $$"""{"application":"PurchaseRequests","module":"department-budgets","id":"{{BudgetApprovalId}}"}"""));
        var moduleContent = moduleResource["result"]!["structuredContent"]!["content"]!.DeepClone();

        var listed = await SendAsync("""{"jsonrpc":"2.0","id":2,"method":"tools/list"}""");
        var tools = listed["result"]!["tools"]!.AsArray().Select(tool => tool!["name"]!.GetValue<string>()).ToList();
        Assert.Equal(McpServer.Tools.Order(StringComparer.Ordinal), tools.Order(StringComparer.Ordinal));

        var failures = await McpToolGuard.LeakFailuresAsync(
            tools,
            new Dictionary<string, string>
            {
                ["list_applications"] = "{}",
                ["read_reference"] = """{"topic":"entity"}""",
                ["list_resources"] = """{"application":"StepApp"}""",
                ["read_resource"] = $$"""{"application":"StepApp","id":"{{StepAppManifestId()}}"}""",
                ["read_module_resource"] = $$"""{"application":"PurchaseRequests","module":"department-budgets","id":"{{BudgetApprovalId}}"}""",
                ["read_names"] = """{"application":"StepApp"}""",
                ["write_resource"] = new JsonObject { ["application"] = "StepApp", ["authoringRequest"] = workingRequest.ToString("D"), ["content"] = written }.ToJsonString(),
                ["delete_resource"] = $$"""{"application":"StepApp","authoringRequest":"{{workingRequest}}","id":"{{FixtureId("roles", "auditor.json")}}"}""",
                ["write_layer"] = new JsonObject
                {
                    ["application"] = "PurchaseRequests",
                    ["authoringRequest"] = purchaseRequest.ToString("D"),
                    ["module"] = "department-budgets",
                    ["id"] = BudgetApprovalId,
                    ["content"] = moduleContent,
                }.ToJsonString(),
                ["check_expression"] = $$"""{"application":"StepApp","draft":"{{draft}}","id":"{{FixtureId("rules", "needs-review.json")}}","path":"/expression","expression":"total >= 500"}""",
                ["validate_draft"] = $$"""{"application":"StepApp","authoringRequest":"{{workingRequest}}"}""",
                ["diff_draft"] = $$"""{"application":"StepApp","draft":"{{draft}}"}""",
                ["run_scenarios"] = $$"""{"application":"StepApp","authoringRequest":"{{workingRequest}}"}""",
                ["accept_draft"] = $$"""{"application":"StepApp","authoringRequest":"{{authoringRequest}}"}""",
                ["list_package_files"] = $$"""{"application":"StepApp","draft":"{{draft}}"}""",
                ["read_package_file"] = $$"""{"application":"StepApp","draft":"{{draft}}","package":"guard","path":"notes.txt"}""",
                ["write_package_file"] = $$"""{"application":"StepApp","authoringRequest":"{{workingRequest}}","package":"guard","path":"notes.txt","content":"guard notes, written"}""",
                ["delete_package_file"] = $$"""{"application":"StepApp","authoringRequest":"{{workingRequest}}","package":"guard","path":"old.txt"}""",
                ["test_package"] = $$"""{"application":"StepApp","draft":"{{draft}}","package":"guard"}""",
                ["propose_plan"] = new JsonObject
                {
                    ["application"] = "StepApp",
                    ["title"] = "Guard a plan",
                    ["plan"] = new JsonObject
                    {
                        ["summary"] = "Guard the plan.",
                        ["changes"] = new JsonArray("Guard a change."),
                        ["checklist"] = new JsonArray([.. AuthoringPlans.ChecklistItems.Select(item => (JsonNode)new JsonObject { ["item"] = item, ["how"] = "It does." })]),
                    },
                }.ToJsonString(),
                ["read_request"] = $$"""{"application":"StepApp","authoringRequest":"{{authoringRequest}}"}""",
                ["request_changes"] = $$"""{"application":"StepApp","authoringRequest":"{{changesRequest}}","comment":"Guard a change."}""",
            },
            (tool, arguments) => SendAsync(McpTestCalls.ToolCall(tool, arguments)),
            [TaskApiFixture.RequestTitle(record), secret, url, KeycloakFixture.ClientSecret],
            CancellationToken);
        Assert.True(failures.Count == 0, string.Join(Environment.NewLine, failures));

        // The seeds are live: the tool reads the applications of the folder, and the database holds the record.
        var applications = await SendAsync(McpTestCalls.ToolCall("list_applications", "{}"));
        Assert.Contains(
            applications["result"]!["structuredContent"]!["items"]!.AsArray(),
            item => item!["name"]!.GetValue<string>() == "StepApp");
        Assert.True(fixture.Model.TryGetEntity("Request", out var request));
        Assert.Equal(
            1L,
            await fixture.ScalarAsync(
                TaskApiFixture.TenantA,
                $"SELECT count(*) FROM {EntityNaming.QualifiedTable(EntityNaming.Table(request.Id))} WHERE {EntityNaming.Quote(EntityNaming.IdColumn)} = @id",
                ("id", record)));
    }

    // The id of the StepApp manifest, which is a resource of the folder.
    private static string StepAppManifestId() => FixtureId("application.json");

    // The id of a resource file of the StepApp fixture, such as roles/auditor.json.
    private static string FixtureId(params string[] path)
    {
        using var resource = JsonDocument.Parse(File.ReadAllBytes(Path.Combine([AppContext.BaseDirectory, "Fixtures", "StepApp", .. path])));
        return resource.RootElement.GetProperty("id").GetString()!;
    }

    public async ValueTask InitializeAsync()
    {
        _authority = await keycloak.StartAsync();
        _applications = Directory.CreateTempSubdirectory("axis-mcp-output-").FullName;
        _revisions = Directory.CreateTempSubdirectory("axis-mcp-output-revisions-").FullName;
        StudioReleaseHistoryTests.CopyDirectory(Path.Combine(AppContext.BaseDirectory, "Fixtures", "StepApp"), Path.Combine(_applications, "step-app"));
        StudioReleaseHistoryTests.CopyDirectory(Path.Combine(AppContext.BaseDirectory, "Samples", "purchase-requests"), Path.Combine(_applications, "purchase-requests"));
    }

    public ValueTask DisposeAsync()
    {
        if (_applications is not null)
        {
            Directory.Delete(_applications, recursive: true);
        }

        if (_revisions is not null)
        {
            Directory.Delete(_revisions, recursive: true);
        }

        return ValueTask.CompletedTask;
    }
}
