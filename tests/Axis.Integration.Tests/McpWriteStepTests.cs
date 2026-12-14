using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Text.Json.Nodes;
using Axis.Configuration.Tests;
using Axis.Processes.Storage;
using Axis.Studio;
using LibGit2Sharp;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// Each <c>write_resource</c>, <c>delete_resource</c> and <c>write_layer</c> call of the MCP server stores one finished <c>write</c> step with
/// its outcome and its resource on the person's authoring request that holds the draft, only while that request is <c>working</c> or <c>fixing</c>,
/// see docs/reference/authoring-requests.md#states. A call on any other draft stores none. The server is tenant <c>a</c> on a real PostgreSQL
/// database, and the folder holds the purchase-requests sample. A call that names the person's authoring request through <c>authoringRequest</c>
/// works on the request's draft instead, see docs/reference/mcp-server.md#tools: its first write makes the draft, it is sent to the request's
/// page while the plan awaits approval, and it is refused for another author's request, for a state that does not fit and for naming both or neither of
/// <c>draft</c> and <c>authoringRequest</c>.
/// </summary>
public sealed class McpWriteStepTests(KeycloakFixture keycloak, PostgreSqlFixture database) : IClassFixture<PostgreSqlFixture>, IAsyncLifetime
{
    private const string Host = "localhost";
    private const string Version = "2025-11-25";
    private const string Application = "PurchaseRequests";
    private const string Module = "department-budgets";
    private const string ProcessId = "94f1cc25-6a68-435f-9383-36fc43aae860";

    private readonly string _applications = Directory.CreateTempSubdirectory("axis-mcp-steps-").FullName;
    private readonly string _revisions = Directory.CreateTempSubdirectory("axis-mcp-steps-revisions-").FullName;
    private WebApplicationFactory<Program>? _factory;
    private HttpClient? _client;
    private string? _token;
    private string? _session;
    private string? _subject;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    private string Folder => Path.Combine(_applications, "purchase-requests");

    [Fact]
    public async Task Each_write_tool_call_on_a_working_request_stores_one_write_step_with_its_outcome_and_resource()
    {
        var (_, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _subject!, "working", CancellationToken);
        var role = Guid.NewGuid().ToString("D");

        // A create names its resource in its content, and the saved step holds what the draft wrote.
        Assert.False((await CallAsync("write_resource", Arguments(("authoringRequest", request.ToString("D"))), Content(Role(role, "reviewer")))).IsError);
        Assert.False((await CallAsync("write_layer", Arguments(("authoringRequest", request.ToString("D")), ("module", Module), ("id", ProcessId)), Content(await LayerContentAsync()))).IsError);

        // A refused patch holds the kind and the name the draft has, not the kind the call asked for.
        var kindChange = new JsonObject { ["id"] = role, ["kind"] = "rule", ["name"] = "reviewer", ["formatVersion"] = 1 };
        Assert.True((await CallAsync("write_resource", Arguments(("authoringRequest", request.ToString("D"))), Content(kindChange.ToJsonString()))).IsError);

        // A delete holds the kind and the name the draft had before the call, and a resource the draft lacks holds only the id.
        Assert.False((await CallAsync("delete_resource", Arguments(("authoringRequest", request.ToString("D")), ("id", role)))).IsError);
        var missing = Guid.NewGuid().ToString("D");
        Assert.True((await CallAsync("delete_resource", Arguments(("authoringRequest", request.ToString("D")), ("id", missing)))).IsError);

        Assert.Equal(
            string.Join(
                "\n",
                $"write_resource:saved:role:{role}:reviewer",
                $"write_layer:saved:process:{ProcessId}:BudgetApproval",
                $"write_resource:refused:role:{role}:reviewer",
                $"delete_resource:saved:role:{role}:reviewer",
                $"delete_resource:refused:null:{missing}:null"),
            await StepsAsync(request));
        Assert.Equal("5", await ScalarAsync($"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{request}' AND finished_at IS NOT NULL AND kind = 'write'"));
        Assert.Equal("1,2,3,4,5", await ScalarAsync($"SELECT string_agg(ordinal::text, ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{request}'"));
    }

    [Fact]
    public async Task A_fixing_request_stores_write_steps_after_its_earlier_steps()
    {
        var (_, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _subject!, "fixing", CancellationToken);
        await SetAsync(
            $"INSERT INTO axis.authoring_request_steps (id, request_id, ordinal, kind, outcome) VALUES ('{Guid.NewGuid()}', '{request}', 1, 'check', 'failed')");

        var role = Guid.NewGuid().ToString("D");
        Assert.False((await CallAsync("write_resource", Arguments(("authoringRequest", request.ToString("D"))), Content(Role(role, "reviewer")))).IsError);

        Assert.Equal("1:check,2:write", await ScalarAsync($"SELECT string_agg(ordinal || ':' || kind, ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{request}'"));
    }

    [Theory]
    [InlineData("planning")]
    [InlineData("awaitingApproval")]
    [InlineData("checking")]
    [InlineData("reviewing")]
    [InlineData("ready")]
    [InlineData("accepted")]
    [InlineData("dropped")]
    [InlineData("failed")]
    public async Task A_write_while_the_request_is_in_another_state_stores_no_step(string state)
    {
        var (draft, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _subject!, state, CancellationToken);

        Assert.False((await CallAsync("write_resource", Arguments(("draft", draft)), Content(Role(Guid.NewGuid().ToString("D"), "reviewer")))).IsError);

        Assert.Equal("0", await ScalarAsync($"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{request}'"));
    }

    [Fact]
    public async Task A_write_on_the_draft_of_another_author_or_on_a_draft_no_request_holds_stores_no_step()
    {
        var before = await ScalarAsync("SELECT count(*) FROM axis.authoring_request_steps");
        var (draft, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _subject!, "working", CancellationToken);
        await SetAsync($"UPDATE axis.authoring_requests SET author = 'someone-else' WHERE id = '{request}'");

        Assert.False((await CallAsync("write_resource", Arguments(("draft", draft)), Content(Role(Guid.NewGuid().ToString("D"), "reviewer")))).IsError);

        // A draft that no request holds, and a draft id that is not one.
        var lonely = (await CallAsync("create_draft", Arguments())).Output!["id"]!.GetValue<string>();
        Assert.False((await CallAsync("write_resource", Arguments(("draft", lonely)), Content(Role(Guid.NewGuid().ToString("D"), "approver")))).IsError);
        Assert.True((await CallAsync("write_resource", Arguments(("draft", "not-a-draft")), Content(Role(Guid.NewGuid().ToString("D"), "approver")))).IsError);
        Assert.Equal(before, await ScalarAsync("SELECT count(*) FROM axis.authoring_request_steps"));
    }

    [Fact]
    public async Task The_first_write_through_a_working_request_makes_its_draft_and_every_write_after_it_goes_to_the_same_draft()
    {
        var request = await SeedOwnRequestAsync("working");
        Assert.Equal("", await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{request}'"));
        var role = Guid.NewGuid().ToString("D");

        Assert.False((await CallAsync("write_resource", Arguments(("authoringRequest", request.ToString("D"))), Content(Role(role, "reviewer")))).IsError);

        var draft = await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{request}'");
        Assert.NotEqual("", draft);
        var found = await Drafts().FindAsync(draft, CancellationToken);
        Assert.Null(found.Refusal);
        Assert.Equal(request, found.Value!.Request);
        Assert.Equal(1, DraftCount());

        Assert.False((await CallAsync("write_layer", Arguments(("authoringRequest", request.ToString("D")), ("module", Module), ("id", ProcessId)), Content(await LayerContentAsync()))).IsError);
        Assert.False((await CallAsync("delete_resource", Arguments(("authoringRequest", request.ToString("D")), ("id", role)))).IsError);

        Assert.Equal(draft, await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{request}'"));
        Assert.Equal(1, DraftCount());
        Assert.Equal(
            string.Join(
                "\n",
                $"write_resource:saved:role:{role}:reviewer",
                $"write_layer:saved:process:{ProcessId}:BudgetApproval",
                $"delete_resource:saved:role:{role}:reviewer"),
            await StepsAsync(request));

        // The request's draft is what validate_draft checks, through the request.
        Assert.False((await CallAsync("validate_draft", Arguments(("authoringRequest", request.ToString("D"))))).IsError);
        Assert.Equal(1, DraftCount());
    }

    [Fact]
    public async Task The_first_write_through_a_fixing_request_makes_its_draft_and_stores_its_step_after_the_earlier_steps()
    {
        var request = await SeedOwnRequestAsync("fixing");
        await SetAsync(
            $"INSERT INTO axis.authoring_request_steps (id, request_id, ordinal, kind, outcome) VALUES ('{Guid.NewGuid()}', '{request}', 1, 'check', 'failed')");

        Assert.False((await CallAsync("write_resource", Arguments(("authoringRequest", request.ToString("D"))), Content(Role(Guid.NewGuid().ToString("D"), "reviewer")))).IsError);

        Assert.NotEqual("", await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{request}'"));
        Assert.Equal("1:check,2:write", await ScalarAsync($"SELECT string_agg(ordinal || ':' || kind, ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{request}'"));
        Assert.Equal(1, DraftCount());
    }

    [Fact]
    public async Task A_write_on_a_request_that_awaits_approval_answers_32042_with_the_pages_address_or_a_tool_error_and_stores_nothing()
    {
        var request = await SeedOwnRequestAsync("awaitingApproval");
        var address = $"https://{Host}/studio?app={Application}&view=requests&request={request:D}";
        using var initialized = await McpTestCalls.PostAsync(
            _client!, Host, _token, McpTestCalls.Initialize(Version, urlElicitation: true), null, null, null, CancellationToken);
        var session = Assert.Single(initialized.Headers.GetValues("Mcp-Session-Id"));
        var arguments = Arguments(("authoringRequest", request.ToString("D")));
        var content = JsonNode.Parse(Role(Guid.NewGuid().ToString("D"), "reviewer"));

        foreach (var (tool, input) in new[]
        {
            ("write_resource", With(arguments, ("content", content))),
            ("write_layer", With(arguments, ("module", Module), ("id", ProcessId), ("content", content))),
            ("delete_resource", With(arguments, ("id", Guid.NewGuid().ToString("D")))),
            ("write_package_file", With(arguments, ("package", "pkg"), ("path", "a.py"), ("content", "x"))),
            ("delete_package_file", With(arguments, ("package", "pkg"), ("path", "a.py"))),
            ("validate_draft", arguments),
            ("run_scenarios", arguments),
            ("accept_draft", arguments),
        })
        {
            using var response = await McpTestCalls.PostAsync(
                _client!, Host, _token, McpTestCalls.ToolCall(tool, input), session, Version, null, CancellationToken);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var body = JsonNode.Parse(await response.Content.ReadAsStringAsync(CancellationToken))!;
            Assert.Null(body["result"]);
            Assert.Equal(-32042, body["error"]!["code"]!.GetValue<int>());
            var elicitation = Assert.Single(body["error"]!["data"]!["elicitations"]!.AsArray())!;
            Assert.Equal("url", elicitation["mode"]!.GetValue<string>());
            Assert.Equal(address, elicitation["url"]!.GetValue<string>());
        }

        // A client that did not declare url elicitation gets a tool error that ends with the address.
        var refused = await CallAsync("write_resource", arguments, Content(content!.ToJsonString()));
        Assert.True(refused.IsError);
        Assert.EndsWith($"Approve it on the request's page: {address}", refused.Error);

        Assert.Equal("", await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{request}'"));
        Assert.Equal("0", await ScalarAsync($"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{request}'"));
        Assert.Equal(0, DraftCount());
    }

    [Theory]
    [InlineData("other", "working")]
    [InlineData("own", "ready")]
    [InlineData("own", "planning")]
    [InlineData("own", "checking")]
    [InlineData("own", "dropped")]
    public async Task A_write_that_names_another_authors_request_or_a_request_in_a_state_that_does_not_fit_is_a_tool_error_that_stores_nothing(string whose, string state)
    {
        var request = await SeedOwnRequestAsync(state, whose == "own" ? _subject! : "someone-else");

        var refused = await CallAsync("write_resource", Arguments(("authoringRequest", request.ToString("D"))), Content(Role(Guid.NewGuid().ToString("D"), "reviewer")));

        Assert.True(refused.IsError);
        Assert.Equal(whose == "own" ? "The authoring request is not in its change." : "No authoring request of yours has this id.", refused.Error);
        Assert.Equal("", await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{request}'"));
        Assert.Equal("0", await ScalarAsync($"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{request}'"));
        Assert.Equal(0, DraftCount());
    }

    [Fact]
    public async Task An_unknown_request_and_a_request_of_another_application_are_refused_as_one_not_found_error()
    {
        var other = await SeedOwnRequestAsync("working");
        await SetAsync($"UPDATE axis.authoring_requests SET application_id = '{Guid.NewGuid()}' WHERE id = '{other}'");

        foreach (var id in new[] { Guid.NewGuid().ToString("D"), other.ToString("D"), "not-an-id" })
        {
            var refused = await CallAsync("delete_resource", Arguments(("authoringRequest", id), ("id", Guid.NewGuid().ToString("D"))));
            Assert.True(refused.IsError);
            Assert.Equal("No authoring request of yours has this id.", refused.Error);
        }

        Assert.Equal(0, DraftCount());
    }

    [Fact]
    public async Task A_call_that_names_both_the_draft_and_the_request_or_neither_is_a_tool_error_that_stores_nothing()
    {
        var (draft, held) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _subject!, "working", CancellationToken);
        var request = await SeedOwnRequestAsync("working");
        var content = Content(Role(Guid.NewGuid().ToString("D"), "reviewer"));
        const string Text = "Name the draft or the authoring request, not both.";

        var both = await CallAsync("write_resource", Arguments(("draft", draft), ("authoringRequest", request.ToString("D"))), content);
        var neither = await CallAsync("write_resource", Arguments(), content);
        var validate = await CallAsync("validate_draft", Arguments());
        var delete = await CallAsync("delete_resource", Arguments(("id", Guid.NewGuid().ToString("D"))));

        Assert.All(new[] { both, neither, validate, delete }, answer =>
        {
            Assert.True(answer.IsError);
            Assert.Equal(Text, answer.Error);
        });
        Assert.Equal("", await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{request}'"));
        Assert.Equal("0", await ScalarAsync($"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id IN ('{request}', '{held}')"));
    }

    [Fact]
    public async Task A_request_in_checking_answers_validate_draft_and_run_scenarios_through_the_request_and_refuses_a_write_and_an_accept_that_store_nothing()
    {
        var request = await SeedOwnRequestAsync("working");
        var id = request.ToString("D");
        Assert.False((await CallAsync("write_resource", Arguments(("authoringRequest", id)), Content(Role(Guid.NewGuid().ToString("D"), "reviewer")))).IsError);
        await SetAsync($"UPDATE axis.authoring_requests SET state = 'checking' WHERE id = '{request}'");
        var draft = await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{request}'");
        var steps = await ScalarAsync($"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{request}'");

        // The agent host runs its checks while the request is in checking.
        var validated = await CallAsync("validate_draft", Arguments(("authoringRequest", id)));
        Assert.False(validated.IsError, validated.Error);
        Assert.NotNull(validated.Output!["diagnostics"]?.AsArray());
        var run = await CallAsync("run_scenarios", Arguments(("authoringRequest", id)));
        Assert.False(run.IsError, run.Error);
        Assert.NotNull(run.Output!["request"]);

        // A write and an accept keep their states and store nothing.
        var write = await CallAsync("write_resource", Arguments(("authoringRequest", id)), Content(Role(Guid.NewGuid().ToString("D"), "approver")));
        Assert.True(write.IsError);
        Assert.Equal("The authoring request is not in its change.", write.Error);
        var accept = await CallAsync("accept_draft", Arguments(("authoringRequest", id)));
        Assert.True(accept.IsError);
        Assert.Equal("The authoring request is not ready.", accept.Error);

        Assert.Equal(steps, await ScalarAsync($"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{request}'"));
        Assert.Equal(draft, await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{request}'"));
        Assert.Equal(1, DraftCount());
    }

    [Fact]
    public async Task A_read_or_an_accept_through_a_request_with_no_draft_is_a_tool_error_that_makes_no_draft_and_accept_needs_a_ready_request()
    {
        var working = await SeedOwnRequestAsync("working");
        var ready = await SeedOwnRequestAsync("ready");

        foreach (var tool in new[] { "validate_draft", "run_scenarios" })
        {
            var refused = await CallAsync(tool, Arguments(("authoringRequest", working.ToString("D"))));
            Assert.True(refused.IsError);
            Assert.Equal("The authoring request has no draft yet.", refused.Error);
        }

        var notReady = await CallAsync("accept_draft", Arguments(("authoringRequest", working.ToString("D"))));
        Assert.True(notReady.IsError);
        Assert.Equal("The authoring request is not ready.", notReady.Error);

        var noDraft = await CallAsync("accept_draft", Arguments(("authoringRequest", ready.ToString("D"))));
        Assert.True(noDraft.IsError);
        Assert.Equal("The authoring request has no draft yet.", noDraft.Error);
        Assert.Equal(0, DraftCount());
    }

    [Fact]
    public async Task The_draft_input_validates_the_draft_that_a_working_request_of_the_person_holds_and_answers_no_draft_for_another_author()
    {
        var (draft, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _subject!, "working", CancellationToken);
        var (theirs, _) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, "someone-else", "working", CancellationToken);

        Assert.False((await CallAsync("validate_draft", Arguments(("draft", draft)))).IsError);
        Assert.Equal("The application has no draft with this id.", (await CallAsync("validate_draft", Arguments(("draft", theirs)))).Error);
        Assert.Equal("0", await ScalarAsync($"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{request}'"));
    }

    public async ValueTask InitializeAsync()
    {
        var authority = await keycloak.StartAsync();
        StudioReleaseHistoryTests.CopyDirectory(Path.Combine(AppContext.BaseDirectory, "Samples", "purchase-requests"), Folder);
        var platform = await database.CreateDatabaseAsync("mcp_write_steps", CancellationToken);
        await using (var connection = new NpgsqlConnection(database.ConnectionString))
        {
            await connection.OpenAsync(CancellationToken);
            await using var configuration = DataDatabaseFixture.CreateConfigurationContext(connection);
            await using var data = DataDatabaseFixture.CreateContext(connection);
            await configuration.Database.MigrateAsync(CancellationToken);
            await data.Database.MigrateAsync(CancellationToken);
        }

        await using (var processes = new ProcessesDbContext(new DbContextOptionsBuilder<ProcessesDbContext>().UseNpgsql(database.ConnectionString).Options))
        {
            await processes.Database.MigrateAsync(CancellationToken);
        }

        await PostgreSqlServer.GrantRuntimeRoleAsync(database.ConnectionString, CancellationToken);
        _factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseTestPlatform(platform);
            builder.UseSetting("Tenants:a:Hosts:0", Host);
            builder.UseSetting("Tenants:a:ConnectionString", PostgreSqlServer.RuntimeConnectionString(database.ConnectionString));
            builder.UseSetting("Tenants:a:SchemaConnectionString", database.ConnectionString);
            builder.UseSetting("Tenants:a:Oidc:Authority", authority.ToString());
            builder.UseSetting("Tenants:a:Oidc:ClientId", KeycloakFixture.ClientId);
            builder.UseSetting("Tenants:a:Oidc:ClientSecret", KeycloakFixture.ClientSecret);
            builder.UseSetting("Modules:Path", SampleModules.Path);
            builder.UseSetting("Extensions:Path", SamplePackages.Path);
            builder.UseSetting("Studio:AuthorRole", "author");
            builder.UseSetting("Studio:ApplicationsPath", _applications);
            builder.UseSetting("Studio:RevisionsPath", _revisions);
        });
        _client = _factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri($"https://{Host}"),
            AllowAutoRedirect = false,
            HandleCookies = false,
        });
        _token = await McpTestCalls.RequestTokenAsync(authority, "author", KeycloakFixture.McpClientId, KeycloakFixture.McpClientSecret, CancellationToken);
        using var initialized = await McpTestCalls.PostAsync(_client, Host, _token, McpTestCalls.Initialize(Version), null, null, null, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, initialized.StatusCode);
        _session = Assert.Single(initialized.Headers.GetValues("Mcp-Session-Id"));
        _subject = new JwtSecurityTokenHandler().ReadJwtToken(_token).Subject;
    }

    public async ValueTask DisposeAsync()
    {
        _client?.Dispose();
        if (_factory is not null)
        {
            await _factory.DisposeAsync();
        }

        Directory.Delete(_applications, recursive: true);
        Directory.Delete(_revisions, recursive: true);
    }

    // An authoring request of the given author in the given state that holds no draft, as an outside app's request is before its first write.
    private async Task<Guid> SeedOwnRequestAsync(string state, string? author = null)
    {
        var request = Guid.NewGuid();
        await SetAsync(
            $"INSERT INTO axis.authoring_requests (id, application_id, author, text, state) VALUES ('{request}', '{StudioFolder.ReadManifest(Folder)!.Id}', '{author ?? _subject}', 'Add a field.', '{state}')");
        return request;
    }

    private StudioDrafts Drafts() =>
        StudioDrafts.For(_revisions, Folder, _subject!, _subject!, _factory!.Services.GetRequiredService<IStudioWriteLock>())!;

    // The number of drafts the folder's repository holds.
    private int DraftCount()
    {
        var path = StudioRevisions.RepositoryPath(_revisions, Folder)!;
        if (!Repository.IsValid(path))
        {
            return 0;
        }

        using var git = new Repository(path);
        return git.Refs.FromGlob("refs/axis/drafts/*").Count();
    }

    private static string With(string arguments, params (string Name, object? Value)[] more)
    {
        var node = JsonNode.Parse(arguments)!.AsObject();
        foreach (var (name, value) in more)
        {
            node[name] = value is JsonNode json ? json.DeepClone() : JsonValue.Create(value?.ToString());
        }

        return node.ToJsonString();
    }

    // The write steps in order as tool:outcome:kind:id:name, a part the step lacks as null.
    private Task<string> StepsAsync(Guid request) =>
        ScalarAsync(
            $"SELECT string_agg(input_summary || ':' || outcome || ':' || coalesce(resource->>'kind', 'null') || ':' || coalesce(resource->>'id', 'null') || ':' || coalesce(resource->>'name', 'null'), E'\\n' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{request}' AND kind = 'write'");

    // The module process with one step added, as the layer tool takes it.
    private async Task<string> LayerContentAsync()
    {
        var edited = (await CallAsync("read_module_resource", Arguments(("module", Module), ("id", ProcessId)))).Output!["content"]!.DeepClone();
        ((JsonArray)edited["steps"]!).Add(JsonNode.Parse(
            """
            {
              "name": "financeReview",
              "type": "task",
              "assignee": { "role": "approver" },
              "form": "BudgetReview",
              "outcomes": [
                { "name": "approve", "next": "markApproved" },
                { "name": "reject", "next": "markRejected" }
              ]
            }
            """));
        return edited.ToJsonString();
    }

    private async Task SetAsync(string sql) => await ScalarAsync(sql);

    private async Task<string> ScalarAsync(string sql) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(database.ConnectionString, sql, CancellationToken), System.Globalization.CultureInfo.InvariantCulture) ?? "";

    private static (string Name, string Value) Content(string json) => ("content", json);

    private static string Role(string id, string name) =>
        new JsonObject { ["id"] = id, ["kind"] = "role", ["name"] = name, ["formatVersion"] = 1, ["label"] = new JsonObject { ["textKey"] = "role.employee" } }.ToJsonString();

    private static string Arguments(params (string Name, string Value)[] more) =>
        new JsonObject([
            new("application", Application),
            .. more.Select(pair => new KeyValuePair<string, JsonNode?>(pair.Name, pair.Value)),
        ]).ToJsonString();

    // A tool call whose arguments are the application and the properties given. An argument given as JSON, the content, is sent as that JSON.
    private async Task<ToolAnswer> CallAsync(string tool, string arguments, (string Name, string Value)? json = null)
    {
        if (json is { } given)
        {
            var node = JsonNode.Parse(arguments)!.AsObject();
            node[given.Name] = JsonNode.Parse(given.Value);
            arguments = node.ToJsonString();
        }

        using var response = await McpTestCalls.PostAsync(
            _client!, Host, _token, McpTestCalls.ToolCall(tool, arguments), _session, Version, null, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var result = JsonNode.Parse(await response.Content.ReadAsStringAsync(CancellationToken))!["result"]!;
        return result["isError"]!.GetValue<bool>()
            ? new ToolAnswer(true, null, result["content"]![0]!["text"]!.GetValue<string>())
            : new ToolAnswer(false, result["structuredContent"], null);
    }

    private sealed record ToolAnswer(bool IsError, JsonNode? Output, string? Error);
}
