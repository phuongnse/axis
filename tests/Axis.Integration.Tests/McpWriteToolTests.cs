using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Axis.Configuration.Tests;
using Axis.Server.Studio;
using Axis.Studio;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// The tools of the MCP server that change a draft, <c>write_resource</c>, <c>delete_resource</c> and <c>write_layer</c>, and
/// <c>check_expression</c>, <c>validate_draft</c> and <c>diff_draft</c>, which write nothing, see docs/reference/mcp-server.md#tools. The server is tenant <c>a</c> on a real PostgreSQL database,
/// because a draft holds the folder's write lock, which lives in the platform database, and each write call writes an audit
/// record to the tenant database. The folder holds the purchase-requests sample. Each test reaches its draft through an authoring request of the
/// person, seeded by <see cref="McpTestCalls.SeedRequestAsync"/>, and passes <c>authoringRequest</c> to the tools that change the draft. A call that
/// passes <c>draft</c> to one of them is refused as input that does not match the tool's schema, and stores nothing.
/// </summary>
public sealed class McpWriteToolTests(KeycloakFixture keycloak, PostgreSqlFixture database) : IClassFixture<PostgreSqlFixture>, IAsyncLifetime
{
    private const string Host = "localhost";
    private const string Version = "2025-11-25";
    private const string Application = "PurchaseRequests";
    private const string ManifestId = "219102bc-864f-42ed-874a-c19eaee0d1ba";
    private const string InputMismatch = "The input does not match the tool's input schema.";
    private const string NoDraft = "The application has no draft with this id.";
    private const string NoRequest = "The application has no publish request with this id.";
    private const string NoResource = "The application has no resource with this id.";
    private const string McpForeignCursor = "The cursor is not one this output gave.";
    private const string KindChange = "A patch may not change id or kind.";
    private const string Module = "department-budgets";
    private const string ProcessId = "94f1cc25-6a68-435f-9383-36fc43aae860";
    private const string LayerFile = "customizations/department-budgets/BudgetApproval.json";

    private readonly List<string> _bodies = [];
    private readonly string _applications = Directory.CreateTempSubdirectory("axis-mcp-write-").FullName;
    private readonly string _revisions = Directory.CreateTempSubdirectory("axis-mcp-write-revisions-").FullName;
    private WebApplicationFactory<Program>? _factory;
    private HttpClient? _client;
    private string? _token;
    private string? _session;
    private string? _user;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    private string Folder => Path.Combine(_applications, "purchase-requests");

    [Fact]
    public async Task An_invalid_resource_is_saved_in_the_draft_with_its_diagnostics_and_the_working_folder_does_not_change()
    {
        var before = FolderState();
        var (draft, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _user!, "working", CancellationToken);

        var id = Guid.NewGuid().ToString("D");
        var written = await CallAsync("write_resource", Arguments(("authoringRequest", request.ToString("D"))), Content(Entity(id, "BrokenThing", "nonsense")));

        Assert.False(written.IsError, written.Error);
        Assert.Equal(id, written.Output!["id"]!.GetValue<string>());
        Assert.Equal("entity", written.Output["kind"]!.GetValue<string>());
        Assert.Equal("BrokenThing", written.Output["name"]!.GetValue<string>());
        Assert.Equal("entities/broken-thing.json", written.Output["file"]!.GetValue<string>());
        Assert.NotEmpty(written.Output["version"]!.GetValue<string>());
        Assert.Contains(
            written.Output["diagnostics"]!.AsArray(),
            diagnostic => diagnostic!["resourceId"]?.GetValue<string>() == id && diagnostic["severity"]!.GetValue<string>() == "error");

        var read = await CallAsync("read_resource", Arguments(("id", id), ("draft", draft)));
        Assert.Equal("BrokenThing", read.Output!["name"]!.GetValue<string>());
        Assert.Equal("nonsense", read.Output["content"]!["fields"]![0]!["type"]!.GetValue<string>());
        Assert.Equal(NoResource, (await CallAsync("read_resource", Arguments(("id", id)))).Error);
        Assert.Equal(before, FolderState());
        Assert.False(File.Exists(Path.Combine(Folder, "entities", "broken-thing.json")));

        // A second write to the same id replaces the file.
        var replaced = await CallAsync("write_resource", Arguments(("authoringRequest", request.ToString("D"))), Content(Entity(id, "BrokenThing", "text")));
        Assert.Equal("entities/broken-thing.json", replaced.Output!["file"]!.GetValue<string>());
        Assert.DoesNotContain(
            replaced.Output["diagnostics"]!.AsArray(),
            diagnostic => diagnostic!["resourceId"]?.GetValue<string>() == id && diagnostic["severity"]!.GetValue<string>() == "error");
        Assert.Equal(before, FolderState());
    }

    [Fact]
    public async Task A_write_that_the_authoring_api_refuses_answers_its_title_and_changes_nothing()
    {
        var (draft, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _user!, "working", CancellationToken);
        var role = Guid.NewGuid().ToString("D");
        Assert.False((await CallAsync("write_resource", Arguments(("authoringRequest", request.ToString("D"))), Content(Role(role, "reviewer")))).IsError);

        var kindChange = new JsonObject { ["id"] = role, ["kind"] = "rule", ["name"] = "reviewer", ["formatVersion"] = 1 };
        Assert.Equal(KindChange, (await CallAsync("write_resource", Arguments(("authoringRequest", request.ToString("D"))), Content(kindChange.ToJsonString()))).Error);
        Assert.Equal("role", (await CallAsync("read_resource", Arguments(("id", role), ("draft", draft)))).Output!["content"]!["kind"]!.GetValue<string>());

        Assert.Equal(
            "The name must be letters and digits, start with a letter and have at most 60 characters.",
            (await CallAsync("write_resource", Arguments(("authoringRequest", request.ToString("D"))), Content(Entity(Guid.NewGuid().ToString("D"), "bad name!", "text")))).Error);
        Assert.Equal(
            "The resource needs an id in the 8-4-4-4-12 hex form.",
            (await CallAsync("write_resource", Arguments(("authoringRequest", request.ToString("D"))), Content("""{ "kind": "entity", "name": "Thing" }"""))).Error);
        Assert.Equal(
            "The manifest cannot be created or deleted.",
            (await CallAsync("delete_resource", Arguments(("authoringRequest", request.ToString("D")), ("id", ManifestId)))).Error);
        Assert.Equal(NoResource, (await CallAsync("delete_resource", Arguments(("authoringRequest", request.ToString("D")), ("id", Guid.NewGuid().ToString("D"))))).Error);
        Assert.Equal(NoResource, (await CallAsync("delete_resource", Arguments(("authoringRequest", request.ToString("D")), ("id", "not-a-guid")))).Error);
        Assert.Equal(
            "The body is not a valid expression check.",
            (await CallAsync("check_expression", Arguments(("draft", draft), ("id", "not-a-guid"), ("path", "/expression"), ("expression", "1")))).Error);
        Assert.Equal(
            "The body is not a valid expression check.",
            (await CallAsync("check_expression", Arguments(("draft", draft), ("id", role), ("path", "expression"), ("expression", "1")))).Error);
        Assert.Equal(
            "The path holds no expression.",
            (await CallAsync("check_expression", Arguments(("draft", draft), ("id", role), ("path", "/name"), ("expression", "1")))).Error);

        // Only the one successful write was audited.
        Assert.Equal(1L, await AuditCountAsync(draft, "write_resource"));
        Assert.Equal(0L, await AuditCountAsync(draft, "delete_resource"));
        Assert.Equal(0L, await AuditCountAsync(draft, "check_expression"));
        Assert.NotEmpty(_bodies);
        Assert.All(_bodies, body =>
        {
            Assert.DoesNotContain(_applications, body, StringComparison.Ordinal);
            Assert.DoesNotContain(_revisions, body, StringComparison.Ordinal);
        });
    }

    [Fact]
    public async Task A_resource_is_removed_from_the_draft_and_the_working_folder_keeps_it()
    {
        var before = FolderState();
        var (draft, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _user!, "working", CancellationToken);
        var role = StudioFolder.List(Folder).First(file => file.Kind == "role" && file.Name == "operator").Id.ToString("D");

        var deleted = await CallAsync("delete_resource", Arguments(("authoringRequest", request.ToString("D")), ("id", role)));

        Assert.False(deleted.IsError, deleted.Error);
        Assert.NotNull(deleted.Output!["diagnostics"]);
        Assert.Equal(NoResource, (await CallAsync("read_resource", Arguments(("id", role), ("draft", draft)))).Error);
        Assert.Equal("operator", (await CallAsync("read_resource", Arguments(("id", role)))).Output!["name"]!.GetValue<string>());
        Assert.Equal(before, FolderState());
    }

    [Fact]
    public async Task An_expression_is_checked_in_a_resource_that_only_the_draft_holds_and_a_broken_one_has_a_diagnostic()
    {
        var before = FolderState();
        var (draft, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _user!, "working", CancellationToken);
        var rule = Guid.NewGuid().ToString("D");
        var content = new JsonObject
        {
            ["id"] = rule,
            ["kind"] = "rule",
            ["name"] = "DraftOnlyRule",
            ["formatVersion"] = 1,
            ["parameters"] = new JsonArray(),
            ["resultType"] = "decimal",
            ["expression"] = "1",
        };
        Assert.False((await CallAsync("write_resource", Arguments(("authoringRequest", request.ToString("D"))), Content(content.ToJsonString()))).IsError);
        var audits = await AuditCountAsync(draft, null);

        var typed = await CallAsync("check_expression", Arguments(("draft", draft), ("id", rule), ("path", "/expression"), ("expression", "1.5 * 2")));
        Assert.False(typed.IsError, typed.Error);
        Assert.Equal("decimal", typed.Output!["type"]!.GetValue<string>());
        Assert.Empty(typed.Output["diagnostics"]!.AsArray());
        var reading = typed.Output["reading"]!;
        Assert.Equal("phrase", reading["kind"]!.GetValue<string>());
        Assert.Equal("multiply", reading["words"]!.GetValue<string>());
        Assert.Equal("decimal", reading["slots"]![0]![0]!["type"]!.GetValue<string>());
        Assert.Equal(1.5m, reading["slots"]![0]![0]!["value"]!.GetValue<decimal>());
        Assert.Equal("integer", reading["slots"]![1]![0]!["type"]!.GetValue<string>());
        Assert.Equal(2, reading["slots"]![1]![0]!["value"]!.GetValue<int>());

        var broken = await CallAsync("check_expression", Arguments(("draft", draft), ("id", rule), ("path", "/expression"), ("expression", "1 +")));
        Assert.False(broken.IsError, broken.Error);
        Assert.Null(broken.Output!["type"]);
        Assert.Null(broken.Output["reading"]);
        var diagnostic = Assert.Single(broken.Output["diagnostics"]!.AsArray())!;
        Assert.NotEmpty(diagnostic["code"]!.GetValue<string>());
        Assert.NotEmpty(diagnostic["message"]!.GetValue<string>());
        Assert.InRange(diagnostic["start"]!.GetValue<int>(), 0, 3);

        // The check writes nothing: the draft still holds the saved expression, the folder is as it was and no audit record is added.
        Assert.Equal("1", (await CallAsync("read_resource", Arguments(("id", rule), ("draft", draft)))).Output!["content"]!["expression"]!.GetValue<string>());
        Assert.Equal(NoResource, (await CallAsync("check_expression", Arguments(("draft", draft), ("id", Guid.NewGuid().ToString("D")), ("path", "/expression"), ("expression", "1")))).Error);
        Assert.Equal(audits, await AuditCountAsync(draft, null));
        Assert.Equal(before, FolderState());
    }

    [Fact]
    public async Task Each_write_call_writes_one_audit_record_that_holds_ids_only()
    {
        var (draft, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _user!, "working", CancellationToken);
        Assert.Equal(0L, await AuditCountAsync(draft, null));

        var id = Guid.NewGuid().ToString("D");
        Assert.False((await CallAsync("write_resource", Arguments(("authoringRequest", request.ToString("D"))), Content(Entity(id, "AuditedThing", "text")))).IsError);
        Assert.Equal(1L, await AuditCountAsync(draft, "write_resource"));
        Assert.Equal(1L, await AuditCountAsync(draft, null));

        Assert.False((await CallAsync("delete_resource", Arguments(("authoringRequest", request.ToString("D")), ("id", id)))).IsError);
        Assert.Equal(1L, await AuditCountAsync(draft, "delete_resource"));
        Assert.Equal(2L, await AuditCountAsync(draft, null));

        await AssertOneAuditRecordAsync(draft, "write_resource", id);
        await AssertOneAuditRecordAsync(draft, "delete_resource", id);
    }

    [Fact]
    public async Task Each_draft_tool_called_with_draft_is_refused_as_input_that_does_not_match_its_schema_and_stores_nothing()
    {
        var (draft, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _user!, "working", CancellationToken);
        var role = StudioFolder.List(Folder).First(file => file.Kind == "role").Id.ToString("D");
        var before = FolderState();
        var records = await PersonsAuditCountAsync();
        var requests = await CountAsync("SELECT count(*) FROM axis.publish_requests");
        var files = (await Drafts(_user!).FilesAsync(draft, CancellationToken)).Value!.Select(file => file.File).ToList();

        // Each call is valid but for the draft. The first also names the request, which does not make the draft acceptable.
        foreach (var (tool, arguments, content) in new (string, string, (string, string)?)[]
        {
            ("write_resource", Arguments(("authoringRequest", request.ToString("D")), ("draft", draft)), Content(Entity(Guid.NewGuid().ToString("D"), "DraftInput", "text"))),
            ("write_resource", Arguments(("draft", draft)), Content(Entity(Guid.NewGuid().ToString("D"), "DraftInput", "text"))),
            ("delete_resource", Arguments(("draft", draft), ("id", role)), null),
            ("write_layer", Arguments(("draft", draft), ("module", Module), ("id", ProcessId)), Content("""{ "id": "x" }""")),
            ("write_package_file", Arguments(("draft", draft), ("package", "p"), ("path", "a.txt")), ("content", "\"text\"")),
            ("delete_package_file", Arguments(("draft", draft), ("package", "p"), ("path", "a.txt")), null),
            ("validate_draft", Arguments(("draft", draft)), null),
            ("run_scenarios", Arguments(("draft", draft)), null),
            ("run_scenarios", Arguments(("draft", draft), ("request", Guid.NewGuid().ToString("D"))), null),
            ("accept_draft", Arguments(("draft", draft)), null),
            ("accept_draft", Arguments(("draft", draft), ("request", Guid.NewGuid().ToString("D"))), null),
        })
        {
            Assert.Equal(InputMismatch, (await CallAsync(tool, arguments, content)).Error);
        }

        Assert.Equal("The tool does not exist.", (await CallAsync("create_draft", Arguments())).Error);
        Assert.Equal(0L, await CountAsync($"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{request}'"));
        Assert.Equal(draft, (await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{request}'"))!.ToString());
        Assert.Equal(0L, await AuditCountAsync(draft, null));
        Assert.Equal(records, await PersonsAuditCountAsync());
        Assert.Equal(requests, await CountAsync("SELECT count(*) FROM axis.publish_requests"));
        Assert.Equal(files, (await Drafts(_user!).FilesAsync(draft, CancellationToken)).Value!.Select(file => file.File).ToList());
        Assert.Empty((await Drafts(_user!).DiffAsync(draft, null, CancellationToken)).Value!.Resources);
        Assert.Equal(before, FolderState());
    }

    // The one mcp.toolCalled record of a call of the tool on the draft: it holds the ids of the client, the draft, the resource and the tool only.
    private async Task AssertOneAuditRecordAsync(string draft, string tool, string? resource)
    {
        var where = $"action = 'mcp.toolCalled' AND details->>'draftId' = '{draft}' AND details->>'tool' = '{tool}'";
        Assert.Equal(
            "clientId,draftId,resourceId,tool",
            await ScalarAsync($"SELECT string_agg(key, ',' ORDER BY key) FROM axis.audit_records, jsonb_object_keys(details) AS key WHERE {where}"));
        Assert.Equal(
            1L,
            await CountAsync(
                $"SELECT count(*) FROM axis.audit_records WHERE {where} AND actor = '{_user}' AND application_id = '{ManifestId}'"
                + $" AND details->>'clientId' = '{KeycloakFixture.McpClientId}'"
                + (resource is null ? " AND details->'resourceId' = 'null'::jsonb" : $" AND details->>'resourceId' = '{resource}'")
                + " AND entity_id IS NULL AND record_id IS NULL AND process_instance_id IS NULL"));
        Assert.Equal(
            0L,
            await CountAsync($"SELECT count(*) FROM axis.audit_records WHERE {where} AND details::text LIKE '%AuditedThing%'"));
    }

    [Fact]
    public async Task Adding_a_step_to_a_module_process_writes_a_layer_in_the_draft_that_holds_only_that_step()
    {
        var before = FolderState();
        var (draft, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _user!, "working", CancellationToken);
        var edited = (await CallAsync("read_module_resource", Arguments(("module", Module), ("id", ProcessId)))).Output!["content"]!.DeepClone();
        var step = JsonNode.Parse("""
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
            """)!;
        ((JsonArray)edited["steps"]!).Add(step.DeepClone());

        var written = await CallAsync("write_layer", Arguments(("authoringRequest", request.ToString("D")), ("module", Module), ("id", ProcessId)), Content(edited.ToJsonString()));

        Assert.False(written.IsError, written.Error);
        Assert.Equal(LayerFile, written.Output!["file"]!.GetValue<string>());
        Assert.NotEmpty(written.Output["version"]!.GetValue<string>());
        Assert.NotNull(written.Output["diagnostics"]);
        var change = Assert.Single((await Drafts(_user!).DiffAsync(draft, null, CancellationToken)).Value!.Resources);
        Assert.Equal(LayerFile, change.File);
        Assert.Equal("added", change.Change);
        var bytes = (await Drafts(_user!).FilesAsync(draft, CancellationToken)).Value!.Single(file => file.File == LayerFile).Bytes;
        var layer = JsonNode.Parse(bytes)!;
        Assert.Equal("layer", layer["kind"]!.GetValue<string>());
        Assert.Equal("department-budgets/BudgetApproval", layer["target"]!.GetValue<string>());
        Assert.Equal(written.Output["version"]!.GetValue<string>(), Convert.ToHexStringLower(SHA256.HashData(bytes)));
        var expected = new JsonObject { ["steps"] = new JsonArray(step.DeepClone()) };
        JsonAssert.Equal(expected, layer["changes"]);
        Assert.Equal(before, FolderState());
        Assert.False(File.Exists(Path.Combine(Folder, LayerFile)));
        Assert.Equal(1L, await CountAsync(
            $"SELECT count(*) FROM axis.audit_records WHERE action = 'mcp.toolCalled' AND details->>'draftId' = '{draft}'"
            + $" AND details->>'tool' = 'write_layer' AND details->>'resourceId' = '{ProcessId}'"));
    }

    [Fact]
    public async Task Module_content_that_changes_nothing_writes_no_layer_and_removes_the_draft_layer_it_had()
    {
        var (draft, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _user!, "working", CancellationToken);
        var unchanged = (await CallAsync("read_module_resource", Arguments(("module", Module), ("id", ProcessId)))).Output!["content"]!.ToJsonString();
        var arguments = Arguments(("authoringRequest", request.ToString("D")), ("module", Module), ("id", ProcessId));

        var nothing = await CallAsync("write_layer", arguments, Content(unchanged));

        Assert.False(nothing.IsError, nothing.Error);
        Assert.Null(nothing.Output!["file"]);
        Assert.Null(nothing.Output["version"]);
        Assert.NotNull(nothing.Output["diagnostics"]);
        Assert.Empty((await Drafts(_user!).DiffAsync(draft, null, CancellationToken)).Value!.Resources);

        var edited = JsonNode.Parse(unchanged)!;
        edited["steps"]![0]!["outcomes"]![0]!["next"] = "markRejected";
        Assert.Equal(LayerFile, (await CallAsync("write_layer", arguments, Content(edited.ToJsonString()))).Output!["file"]!.GetValue<string>());
        Assert.Single((await Drafts(_user!).DiffAsync(draft, null, CancellationToken)).Value!.Resources);

        var removed = await CallAsync("write_layer", arguments, Content(unchanged));

        Assert.False(removed.IsError, removed.Error);
        Assert.Null(removed.Output!["file"]);
        Assert.Null(removed.Output["version"]);
        Assert.Empty((await Drafts(_user!).DiffAsync(draft, null, CancellationToken)).Value!.Resources);
    }

    [Fact]
    public async Task A_layer_write_that_the_save_route_refuses_answers_its_title_and_changes_nothing()
    {
        var before = FolderState();
        var (draft, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _user!, "working", CancellationToken);
        var edited = (await CallAsync("read_module_resource", Arguments(("module", Module), ("id", ProcessId)))).Output!["content"]!.DeepClone();
        edited["name"] = "Renamed";

        Assert.Equal(
            "The edit cannot be saved as a layer.",
            (await CallAsync("write_layer", Arguments(("authoringRequest", request.ToString("D")), ("module", Module), ("id", ProcessId)), Content(edited.ToJsonString()))).Error);
        Assert.Equal(
            "The application uses no module with this id.",
            (await CallAsync("write_layer", Arguments(("authoringRequest", request.ToString("D")), ("module", "no-module"), ("id", ProcessId)), Content(edited.ToJsonString()))).Error);
        Assert.Equal(
            "The module has no resource with this id.",
            (await CallAsync("write_layer", Arguments(("authoringRequest", request.ToString("D")), ("module", Module), ("id", Guid.NewGuid().ToString("D"))), Content(edited.ToJsonString()))).Error);
        Assert.Empty((await Drafts(_user!).DiffAsync(draft, null, CancellationToken)).Value!.Resources);
        Assert.Equal(0L, await AuditCountAsync(draft, "write_layer"));
        Assert.Equal(before, FolderState());
    }

    [Fact]
    public async Task A_grant_past_a_modules_ceiling_is_a_diagnostic_of_validate_draft_that_writes_nothing()
    {
        var before = FolderState();
        var (draft, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _user!, "working", CancellationToken);
        var clean = await CallAsync("validate_draft", Arguments(("authoringRequest", request.ToString("D"))));
        Assert.False(clean.IsError, clean.Error);
        Assert.DoesNotContain(clean.Output!["diagnostics"]!.AsArray(), diagnostic => diagnostic!["code"]!.GetValue<string>() == "AXC0334");

        // The department manager is the module's approver, whose ceiling allows read, create and update.
        var policy = Guid.NewGuid().ToString("D");
        var content = new JsonObject
        {
            ["id"] = policy,
            ["kind"] = "policy",
            ["name"] = "BudgetDeleteAccess",
            ["formatVersion"] = 1,
            ["roles"] = new JsonArray("department-manager"),
            ["grants"] = new JsonArray(new JsonObject
            {
                ["name"] = "budgetDelete",
                ["entity"] = "department-budgets/Budget",
                ["actions"] = new JsonArray("delete"),
            }),
        };
        Assert.False((await CallAsync("write_resource", Arguments(("authoringRequest", request.ToString("D"))), Content(content.ToJsonString()))).IsError);
        var records = await AuditCountAsync(draft, null);

        var validated = await CallAsync("validate_draft", Arguments(("authoringRequest", request.ToString("D"))));

        Assert.False(validated.IsError, validated.Error);
        Assert.Contains(
            validated.Output!["diagnostics"]!.AsArray(),
            diagnostic => diagnostic!["code"]!.GetValue<string>() == "AXC0334" && diagnostic["resourceId"]?.GetValue<string>() == policy);
        Assert.Equal(0L, await AuditCountAsync(draft, "validate_draft"));
        Assert.Equal(records, await AuditCountAsync(draft, null));
        Assert.Equal(before, FolderState());
    }

    [Fact]
    public async Task A_validate_draft_over_one_mebibyte_is_read_page_by_page()
    {
        var (draft, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _user!, "working", CancellationToken);

        // A policy names roles that do not exist, and each one is a diagnostic of the policy, so the output passes 1 MiB.
        var policy = Guid.NewGuid().ToString("D");
        var roles = new JsonArray(Enumerable.Range(1, 7_000).Select(number => (JsonNode)$"missing-role-{number:D5}").ToArray());
        var content = new JsonObject
        {
            ["id"] = policy,
            ["kind"] = "policy",
            ["name"] = "MissingRoles",
            ["formatVersion"] = 1,
            ["roles"] = roles,
            ["grants"] = new JsonArray(new JsonObject { ["name"] = "purchaseRequestRead", ["entity"] = "PurchaseRequest", ["actions"] = new JsonArray("read") }),
        };
        Assert.Null((await Drafts(_user!).WriteAsync(draft, content, CancellationToken)).Refusal);

        var validated = await ReadPagesAsync("validate_draft", Arguments(("authoringRequest", request.ToString("D"))));

        var diagnostics = validated["diagnostics"]!.AsArray()
            .Where(diagnostic => diagnostic!["resourceId"]?.GetValue<string>() == policy)
            .ToList();
        Assert.Equal(7_000, diagnostics.Count);
        Assert.All(diagnostics, diagnostic => Assert.Equal("AXC0090", diagnostic!["code"]!.GetValue<string>()));
        await AssertForeignCursorAsync("validate_draft", Arguments(("authoringRequest", request.ToString("D"))));
    }

    [Fact]
    public async Task A_diff_over_one_mebibyte_comes_in_pages_that_the_cursor_reads_and_writes_nothing()
    {
        var before = FolderState();
        var (draft, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _user!, "working", CancellationToken);
        var expected = new List<string>();
        for (var number = 1; number <= 6; number++)
        {
            var big = new JsonObject
            {
                ["id"] = Guid.NewGuid().ToString("D"),
                ["kind"] = "policy",
                ["name"] = "Big" + number,
                ["description"] = new string('x', 300_000),
            };
            Assert.Null((await Drafts(_user!).WriteAsync(draft, big, CancellationToken)).Refusal);
            expected.Add($"policies/big{number}.json");
        }

        var pages = new List<JsonNode> { (await CallAsync("diff_draft", Arguments(("draft", draft)))).Output! };
        while (pages[^1]["cursor"] is { } cursor)
        {
            var next = await CallAsync("diff_draft", Arguments(("draft", draft), ("cursor", cursor.GetValue<string>())));
            Assert.False(next.IsError, next.Error);
            pages.Add(next.Output!);
            Assert.True(pages.Count < 10, "The pages do not end.");
        }

        Assert.True(pages.Count > 1);
        Assert.All(pages, page => Assert.True(page.ToJsonString().Length <= StudioDiffPages.PageBytes));
        Assert.All(pages, page => Assert.Equal(pages[0]["tip"]!.GetValue<string>(), page["tip"]!.GetValue<string>()));
        Assert.Null(pages[^1]["cursor"]);
        Assert.Equal(expected, pages.SelectMany(page => page["resources"]!.AsArray()).Select(entry => entry!["file"]!.GetValue<string>()));
        Assert.All(pages.SelectMany(page => page["resources"]!.AsArray()), entry => Assert.Null(entry!["titles"]));
        Assert.Equal("The cursor is not one this draft gave.", (await CallAsync("diff_draft", Arguments(("draft", draft), ("cursor", "garbage")))).Error);
        Assert.Equal(0L, await AuditCountAsync(draft, "diff_draft"));
        Assert.Equal(0L, await AuditCountAsync(draft, null));
        Assert.Equal(before, FolderState());
    }

    [Fact]
    public async Task Another_persons_draft_and_an_unknown_one_answer_no_draft_and_change_nothing_and_write_no_audit_record()
    {
        var theirs = (await Drafts("someone-else").CreateAsync(Revisions("someone-else"), CancellationToken)).Value!;
        var role = StudioFolder.List(Folder).First(file => file.Kind == "role").Id.ToString("D");
        var before = FolderState();
        var records = await PersonsAuditCountAsync();
        var requests = await CountAsync("SELECT count(*) FROM axis.publish_requests");
        var theirFiles = (await Drafts("someone-else").FilesAsync(theirs.Id, CancellationToken)).Value!.Select(file => file.File).ToList();
        var unknown = Guid.NewGuid().ToString("D");

        foreach (var draft in new[] { theirs.Id, unknown, "not-a-guid" })
        {
            Assert.Equal(NoDraft, (await CallAsync("check_expression", Arguments(("draft", draft), ("id", role), ("path", "/expression"), ("expression", "1")))).Error);
            Assert.Equal(NoDraft, (await CallAsync("diff_draft", Arguments(("draft", draft)))).Error);
        }

        Assert.Equal(0L, await CountAsync($"SELECT count(*) FROM axis.publish_requests WHERE draft_id = '{theirs.Id}'"));
        Assert.Equal(requests, await CountAsync("SELECT count(*) FROM axis.publish_requests"));

        Assert.Equal(theirFiles, (await Drafts("someone-else").FilesAsync(theirs.Id, CancellationToken)).Value!.Select(file => file.File).ToList());
        Assert.Empty((await Drafts("someone-else").DiffAsync(theirs.Id, null, CancellationToken)).Value!.Resources);
        Assert.Equal(before, FolderState());
        Assert.Equal(0L, await AuditCountAsync(theirs.Id, null));
        Assert.Equal(0L, await AuditCountAsync(unknown, null));
        Assert.Equal(records, await PersonsAuditCountAsync());
    }

    [Fact]
    public async Task A_run_is_answered_only_to_the_person_and_the_draft_it_was_stored_for()
    {
        var (draft, request) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _user!, "working", CancellationToken);
        var (_, otherRequest) = await McpTestCalls.SeedRequestAsync(_factory!.Services, database.ConnectionString, _revisions, Folder, _user!, "working", CancellationToken);
        var stored = await CallAsync("run_scenarios", Arguments(("authoringRequest", request.ToString("D"))));
        Assert.False(stored.IsError, stored.Error);
        var own = stored.Output!["request"]!.GetValue<string>();
        Assert.Equal("queued", stored.Output["status"]!.GetValue<string>());
        Assert.Equal("queued", (await CallAsync("run_scenarios", Arguments(("authoringRequest", request.ToString("D")), ("request", own)))).Output!["status"]!.GetValue<string>());

        var theirs = Guid.CreateVersion7().ToString("D");
        var withoutDraft = Guid.CreateVersion7().ToString("D");
        var publish = Guid.CreateVersion7().ToString("D");
        foreach (var (id, kind, by, forDraft) in new[]
        {
            (theirs, "test", "someone-else", $"'{draft}'"),
            (withoutDraft, "test", _user!, "NULL"),
            (publish, "validate", _user!, $"'{draft}'"),
        })
        {
            await ScalarAsync(
                $"""
                INSERT INTO axis.publish_requests (id, application_id, kind, target, status, requested_by, requested_at, draft_id)
                VALUES ('{id}', '{ManifestId}', '{kind}', 'tenant', 'queued', '{by}', now(), {forDraft})
                """);
        }

        // The draft is the person's, but the request is not a test of it by them, or is a test of another draft of theirs.
        foreach (var candidate in new[] { theirs, withoutDraft, publish, Guid.NewGuid().ToString("D"), "not-a-guid" })
        {
            Assert.Equal(NoRequest, (await CallAsync("run_scenarios", Arguments(("authoringRequest", request.ToString("D")), ("request", candidate)))).Error);
        }

        Assert.Equal(NoRequest, (await CallAsync("run_scenarios", Arguments(("authoringRequest", otherRequest.ToString("D")), ("request", own)))).Error);
    }

    [Fact]
    public async Task Input_that_breaks_the_input_schema_answers_a_tool_error_that_does_not_echo_the_input()
    {
        // The schema check runs before the request is looked up, so a random id stands for the request.
        var secret = $"echo-{Guid.NewGuid():N}";
        var draft = Guid.NewGuid().ToString("D");
        var records = await PersonsAuditCountAsync();
        foreach (var (tool, arguments) in new[]
        {
            ("write_resource", $$"""{"application":"{{Application}}","authoringRequest":"{{draft}}"}"""),
            ("write_resource", $$"""{"application":"{{Application}}","authoringRequest":"{{draft}}","content":"{{secret}}"}"""),
            ("write_resource", $$"""{"application":"{{Application}}","authoringRequest":"{{draft}}","content":["{{secret}}"]}"""),
            ("delete_resource", $$"""{"application":"{{Application}}","authoringRequest":"{{draft}}"}"""),
            ("check_expression", $$"""{"application":"{{Application}}","draft":"{{draft}}","id":"{{draft}}","path":1,"expression":"{{secret}}"}"""),
            ("run_scenarios", $$"""{"application":"{{Application}}","authoringRequest":"{{draft}}","names":"{{secret}}"}"""),
            ("run_scenarios", $$"""{"application":"{{Application}}","authoringRequest":"{{draft}}","names":[1]}"""),
            ("run_scenarios", $$"""{"application":"{{Application}}","authoringRequest":"{{draft}}","names":["{{secret}}",{"a":"{{secret}}"}]}"""),
        })
        {
            Assert.Equal("The input does not match the tool's input schema.", (await CallAsync(tool, arguments)).Error);
        }

        Assert.All(_bodies, body => Assert.DoesNotContain(secret, body, StringComparison.Ordinal));
        Assert.Equal(records, await PersonsAuditCountAsync());
    }

    public async ValueTask InitializeAsync()
    {
        var authority = await keycloak.StartAsync();
        StudioReleaseHistoryTests.CopyDirectory(Path.Combine(AppContext.BaseDirectory, "Samples", "purchase-requests"), Folder);
        var platform = await database.CreateDatabaseAsync("mcp_write_tools", CancellationToken);
        await MigrateTenantDatabaseAsync();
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
        _user = new JwtSecurityTokenHandler().ReadJwtToken(_token).Subject;
        using var initialized = await McpTestCalls.PostAsync(_client, Host, _token, McpTestCalls.Initialize(Version), null, null, null, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, initialized.StatusCode);
        _session = Assert.Single(initialized.Headers.GetValues("Mcp-Session-Id"));
    }

    // The tenant database holds the audit records, so it has the data schema, and the runtime role may write to it.
    private async Task MigrateTenantDatabaseAsync()
    {
        await using (var connection = new NpgsqlConnection(database.ConnectionString))
        {
            await connection.OpenAsync(CancellationToken);
            await using var configuration = DataDatabaseFixture.CreateConfigurationContext(connection);
            await using var data = DataDatabaseFixture.CreateContext(connection);
            await configuration.Database.MigrateAsync(CancellationToken);
            await data.Database.MigrateAsync(CancellationToken);
        }

        await PostgreSqlServer.GrantRuntimeRoleAsync(database.ConnectionString, CancellationToken);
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

    private static string Arguments(params (string Name, string Value)[] more) =>
        new JsonObject([
            new("application", Application),
            .. more.Select(pair => new KeyValuePair<string, JsonNode?>(pair.Name, pair.Value)),
        ]).ToJsonString();

    // The pages of a tool call joined, see McpTestCalls.ReadPagesAsync.
    private Task<JsonNode> ReadPagesAsync(string tool, string arguments) =>
        McpTestCalls.ReadPagesAsync(async cursor =>
        {
            var page = await CallAsync(tool, cursor is null ? arguments : McpTestCalls.WithCursor(arguments, cursor));
            Assert.False(page.IsError, page.Error);
            return page.Output!;
        });

    // A cursor that the output did not give is refused, as the tool's own error.
    private async Task AssertForeignCursorAsync(string tool, string arguments)
    {
        Assert.Equal(McpForeignCursor, (await CallAsync(tool, McpTestCalls.WithCursor(arguments, "garbage"))).Error);
    }

    // The content argument is a JSON object, not a string, so it is added to the arguments as the object.
    private static (string Name, string Value) Content(string json) => ("content", json);

    private static string Entity(string id, string name, string fieldType) =>
        new JsonObject
        {
            ["id"] = id,
            ["kind"] = "entity",
            ["name"] = name,
            ["formatVersion"] = 1,
            ["fields"] = new JsonArray(new JsonObject { ["name"] = "title", ["type"] = fieldType }),
        }.ToJsonString();

    private static string Role(string id, string name) =>
        new JsonObject { ["id"] = id, ["kind"] = "role", ["name"] = name, ["formatVersion"] = 1, ["label"] = new JsonObject { ["textKey"] = "role.employee" } }.ToJsonString();

    // The id and version of every resource of the working folder.
    private List<string> FolderState() => [.. StudioFolder.List(Folder).Select(file => $"{file.Id:D} {file.Version}")];

    private StudioDrafts Drafts(string user) =>
        StudioDrafts.For(_revisions, Folder, user, user, _factory!.Services.GetRequiredService<IStudioWriteLock>())!;

    private StudioRevisions Revisions(string user) =>
        StudioRevisions.For(_revisions, Folder, user, user, NullLogger<StudioRevisions>.Instance)!;

    // The mcp.toolCalled records of a draft, of one tool or of any.
    private Task<long> AuditCountAsync(string draft, string? tool) =>
        CountAsync(
            $"SELECT count(*) FROM axis.audit_records WHERE action = 'mcp.toolCalled' AND details->>'draftId' = '{draft}'"
            + (tool is null ? "" : $" AND details->>'tool' = '{tool}'"));

    // Every mcp.toolCalled record of the calling person, which the tests of this class share a database to write.
    private Task<long> PersonsAuditCountAsync() =>
        CountAsync($"SELECT count(*) FROM axis.audit_records WHERE actor = '{_user}' AND action = 'mcp.toolCalled'");

    private async Task<long> CountAsync(string sql) => (long)(await ScalarAsync(sql))!;

    private Task<object?> ScalarAsync(string sql) => PostgreSqlServer.AdminScalarAsync(database.ConnectionString, sql, CancellationToken);

    // A tool call, whose arguments are the application and the properties given, with a content argument sent as a JSON object.
    private async Task<ToolAnswer> CallAsync(string tool, string arguments, (string Name, string Value)? content = null)
    {
        if (content is { } given)
        {
            var node = JsonNode.Parse(arguments)!.AsObject();
            node[given.Name] = JsonNode.Parse(given.Value);
            arguments = node.ToJsonString();
        }

        using var response = await McpTestCalls.PostAsync(
            _client!, Host, _token, McpTestCalls.ToolCall(tool, arguments), _session, Version, null, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var text = await response.Content.ReadAsStringAsync(CancellationToken);
        _bodies.Add(text);
        var result = JsonNode.Parse(text)!["result"]!;
        return result["isError"]!.GetValue<bool>()
            ? new ToolAnswer(true, null, result["content"]![0]!["text"]!.GetValue<string>())
            : new ToolAnswer(false, result["structuredContent"], null);
    }

    private sealed record ToolAnswer(bool IsError, JsonNode? Output, string? Error);
}
