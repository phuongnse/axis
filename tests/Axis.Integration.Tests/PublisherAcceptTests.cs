using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Axis.Configuration.Diagnostics;
using Axis.Configuration.Tests;
using Axis.Server.Studio;
using Axis.Server.Tests;
using Axis.Studio;
using Axis.Tenancy.Platform;
using LibGit2Sharp;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using static Axis.Integration.Tests.ContractTestModules;
using static Axis.Server.Tests.Polling;

namespace Axis.Integration.Tests;

/// <summary>
/// An <c>accept</c> request applies a person's draft to the application folder as one revision, see
/// <see href="docs/reference/revisions-and-drafts.md#accepting-a-draft">accepting a draft</see>. These tests run the publisher on real
/// PostgreSQL with a Studio folder and its revisions repository. The accepts that run scenarios use the <c>requests</c> test module,
/// copied with one contract scenario, and an application scenario that the draft adds.
/// </summary>
[Collection("Test scenario runs")]
public sealed class PublisherAcceptTests(PostgreSqlFixture database) : IClassFixture<PostgreSqlFixture>, IAsyncLifetime
{
    private static readonly Guid _scenarioId = Guid.Parse("3f1c8a52-6d47-4b09-9e3a-71c5d2b8a4f6");

    private readonly Guid _applicationId = Guid.NewGuid();
    private readonly Guid _orderId = Guid.NewGuid();
    private readonly string _name = $"Accept{Guid.NewGuid():N}";

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    // A database that an earlier test left behind must not fail this test, so each test starts from none.
    public async ValueTask InitializeAsync() => await PostgreSqlServer.DropCountedScenarioDatabasesAsync(CancellationToken);

    [Fact]
    public async Task An_accept_writes_the_drafts_files_and_adds_one_revision_naming_the_request()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var tenant = await CreateTenantAsync(scenario);
        using var folder = Application().With("entities/order.json", Order());
        using var revisions = new TemporaryFolder();
        var author = NewAuthor(scenario, folder.Path, revisions.Path, "author");
        var draft = await NewDraftAsync(author);
        var invoice = Entity(Guid.NewGuid(), "Invoice");
        var written = Written(await author.Drafts.WriteAsync(draft, invoice, CancellationToken));
        var expected = StudioWrites.Serialize(invoice);
        var revisionCount = author.Revisions.List().Count;
        var request = await QueueAsync(scenario, tenant, draft, "author");

        var result = await RunPublisherAsync(scenario, tenant, revisions.Path, folder.Path, request);

        result.AssertExit(0);
        Assert.Equal("succeeded", await StatusAsync(scenario, tenant, request));
        Assert.Equal([$"{tenant} claim ok", $"{tenant} draft ok", $"{tenant} version ok"], result.Output.Take(3));
        Assert.Equal($"{tenant} accept ok", result.Output[^1]);
        Assert.Equal(expected, File.ReadAllBytes(Path.Combine(folder.Path, written.File)));
        var list = author.Revisions.List();
        Assert.Equal(revisionCount + 1, list.Count);
        Assert.Equal("Accept draft", list[0].Summary);
        Assert.Equal("author", list[0].UserId);
        Assert.Equal("agent", list[0].Client);
        Assert.Equal(request.ToString("D"), list[0].Request);
        // The user has no profile, so the author is the user id.
        Assert.Equal("author", list[0].Author);
        using (var repository = new Repository(StudioRevisions.RepositoryPath(revisions.Path, folder.Path)!))
        {
            Assert.Null(repository.Refs["refs/heads/drafts/" + draft]);
            Assert.Null(repository.Refs["refs/axis/drafts/" + draft]);
        }

        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task An_accept_after_a_resource_the_draft_read_changed_on_main_fails_with_AXC0377_and_changes_nothing()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var tenant = await CreateTenantAsync(scenario);
        using var folder = Application().With("entities/order.json", Order());
        using var revisions = new TemporaryFolder();
        var author = NewAuthor(scenario, folder.Path, revisions.Path, "author");
        var draft = await NewDraftAsync(author);
        Assert.Null((await author.Drafts.ReadAsync(draft, _orderId, CancellationToken)).Refusal);
        Written(await author.Drafts.WriteAsync(draft, Entity(Guid.NewGuid(), "Invoice"), CancellationToken));
        folder.With("entities/order.json", Order("remark"));
        author.Revisions.RecordOutside();
        var folderBefore = Snapshot(folder.Path);
        var tip = MainTip(revisions.Path, folder.Path);
        var version = Convert.ToHexStringLower(SHA256.HashData(File.ReadAllBytes(Path.Combine(folder.Path, "entities/order.json"))));
        var request = await QueueAsync(scenario, tenant, draft, "author");

        var result = await RunPublisherAsync(scenario, tenant, revisions.Path, folder.Path, request);

        Assert.Equal("failed", await StatusAsync(scenario, tenant, request));
        var diagnostic = Assert.Single(await DiagnosticsAsync(scenario, tenant, request))!;
        Assert.Equal(DiagnosticCodes.AcceptConflict, diagnostic["code"]!.GetValue<string>());
        Assert.Equal(_orderId.ToString("D"), diagnostic["resourceId"]!.GetValue<string>());
        Assert.Equal("entities/order.json", diagnostic["file"]!.GetValue<string>());
        // A change made outside Studio is recorded by the server, which is named Axis.
        Assert.Equal("Axis", diagnostic["changedBy"]!.GetValue<string>());
        Assert.Contains(version, diagnostic["message"]!.GetValue<string>(), StringComparison.Ordinal);
        Assert.Contains(result.Output, line => line.StartsWith($"{tenant} draft failed: {DiagnosticCodes.AcceptConflict} ", StringComparison.Ordinal));
        Assert.Equal(folderBefore, Snapshot(folder.Path));
        Assert.Equal(tip, MainTip(revisions.Path, folder.Path));
        Assert.True(DraftExists(revisions.Path, folder.Path, draft));
    }

    [Fact]
    public async Task An_accept_after_a_package_file_the_draft_read_changed_on_main_fails_with_AXC0377_naming_the_file()
    {
        const string adapter = "packages/x/adapter.py";
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var tenant = await CreateTenantAsync(scenario);
        using var folder = Application().With("entities/order.json", Order()).With(adapter, "print('v1')\n");
        using var revisions = new TemporaryFolder();
        var author = NewAuthor(scenario, folder.Path, revisions.Path, "author");
        var draft = await NewDraftAsync(author);
        Assert.Null((await author.Drafts.ReadPackageFileAsync(draft, adapter, CancellationToken)).Refusal);
        folder.With(adapter, "print('v2')\n");
        author.Revisions.RecordOutside();
        var folderBefore = Snapshot(folder.Path);
        var tip = MainTip(revisions.Path, folder.Path);
        var version = Convert.ToHexStringLower(SHA256.HashData(File.ReadAllBytes(Path.Combine(folder.Path, adapter))));
        var request = await QueueAsync(scenario, tenant, draft, "author");

        var result = await RunPublisherAsync(scenario, tenant, revisions.Path, folder.Path, request);

        Assert.Equal("failed", await StatusAsync(scenario, tenant, request));
        var diagnostic = Assert.Single(await DiagnosticsAsync(scenario, tenant, request))!;
        Assert.Equal(DiagnosticCodes.AcceptConflict, diagnostic["code"]!.GetValue<string>());
        Assert.Equal(adapter, diagnostic["file"]!.GetValue<string>());
        Assert.Null(diagnostic["resourceId"]);
        Assert.Contains(version, diagnostic["message"]!.GetValue<string>(), StringComparison.Ordinal);
        Assert.Contains(result.Output, line => line.StartsWith($"{tenant} draft failed: {DiagnosticCodes.AcceptConflict} ", StringComparison.Ordinal));
        Assert.Equal(folderBefore, Snapshot(folder.Path));
        Assert.Equal(tip, MainTip(revisions.Path, folder.Path));
        Assert.True(DraftExists(revisions.Path, folder.Path, draft));
    }

    [Fact]
    public async Task An_accept_conflict_names_the_author_and_time_of_the_newest_revision_that_changed_the_resource()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var tenant = await CreateTenantAsync(scenario);
        using var folder = Application().With("entities/order.json", Order());
        using var revisions = new TemporaryFolder();
        var author = NewAuthor(scenario, folder.Path, revisions.Path, "author");
        var draft = await NewDraftAsync(author);
        Assert.Null((await author.Drafts.ReadAsync(draft, _orderId, CancellationToken)).Refusal);
        Written(await author.Drafts.WriteAsync(draft, Entity(Guid.NewGuid(), "Invoice"), CancellationToken));
        var other = NewAuthor(scenario, folder.Path, revisions.Path, "other", "Other Author");
        folder.With("entities/order.json", Order("remark"));
        other.Revisions.Record("Update Order");
        var saved = other.Revisions.List()[0];
        // A later revision changes a different file, so the tip is not the one that conflicts.
        folder.With("entities/shipment.json", Entity(Guid.NewGuid(), "Shipment").ToJsonString());
        author.Revisions.Record("Add Shipment");
        var request = await QueueAsync(scenario, tenant, draft, "author");

        await RunPublisherAsync(scenario, tenant, revisions.Path, folder.Path, request);

        Assert.Equal("failed", await StatusAsync(scenario, tenant, request));
        var diagnostic = Assert.Single(await AnswerAsync(scenario, tenant, request))!;
        Assert.Equal(DiagnosticCodes.AcceptConflict, diagnostic["code"]!.GetValue<string>());
        Assert.Equal("Other Author", diagnostic["changedBy"]!.GetValue<string>());
        Assert.Equal(saved.Time, DateTimeOffset.Parse(diagnostic["changedAt"]!.GetValue<string>(), System.Globalization.CultureInfo.InvariantCulture));
    }

    [Fact]
    public async Task An_accept_conflict_on_a_package_file_names_the_author_and_time_of_its_change()
    {
        const string adapter = "packages/x/adapter.py";
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var tenant = await CreateTenantAsync(scenario);
        using var folder = Application().With("entities/order.json", Order()).With(adapter, "print('v1')\n");
        using var revisions = new TemporaryFolder();
        var author = NewAuthor(scenario, folder.Path, revisions.Path, "author");
        var draft = await NewDraftAsync(author);
        Assert.Null((await author.Drafts.ReadPackageFileAsync(draft, adapter, CancellationToken)).Refusal);
        var other = NewAuthor(scenario, folder.Path, revisions.Path, "other", "Other Author");
        folder.With(adapter, "print('v2')\n");
        other.Revisions.Record("Update the adapter");
        var saved = other.Revisions.List()[0];
        var request = await QueueAsync(scenario, tenant, draft, "author");

        await RunPublisherAsync(scenario, tenant, revisions.Path, folder.Path, request);

        Assert.Equal("failed", await StatusAsync(scenario, tenant, request));
        var diagnostic = Assert.Single(await AnswerAsync(scenario, tenant, request))!;
        Assert.Equal(DiagnosticCodes.AcceptConflict, diagnostic["code"]!.GetValue<string>());
        Assert.Equal(adapter, diagnostic["file"]!.GetValue<string>());
        Assert.Equal("Other Author", diagnostic["changedBy"]!.GetValue<string>());
        Assert.Equal(saved.Time, DateTimeOffset.Parse(diagnostic["changedAt"]!.GetValue<string>(), System.Globalization.CultureInfo.InvariantCulture));
    }

    [Fact]
    public async Task An_accept_whose_draft_does_not_compile_fails_with_the_compile_diagnostics_and_changes_nothing()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var tenant = await CreateTenantAsync(scenario);
        using var folder = Application().With("entities/order.json", Order());
        using var revisions = new TemporaryFolder();
        var author = NewAuthor(scenario, folder.Path, revisions.Path, "author");
        var draft = await NewDraftAsync(author);
        var broken = Entity(Guid.NewGuid(), "Broken");
        broken["fields"] = new JsonArray(new JsonObject { ["name"] = "number", ["type"] = "nonsense" });
        Written(await author.Drafts.WriteAsync(draft, broken, CancellationToken));
        var folderBefore = Snapshot(folder.Path);
        var tip = MainTip(revisions.Path, folder.Path);
        var request = await QueueAsync(scenario, tenant, draft, "author");

        var result = await RunPublisherAsync(scenario, tenant, revisions.Path, folder.Path, request);

        Assert.Equal("failed", await StatusAsync(scenario, tenant, request));
        var diagnostics = await DiagnosticsAsync(scenario, tenant, request);
        Assert.NotEmpty(diagnostics);
        Assert.DoesNotContain(diagnostics, item => item!["code"]!.GetValue<string>() == DiagnosticCodes.AcceptConflict);
        Assert.Contains(result.Output, line => line.StartsWith($"{tenant} validate failed: ", StringComparison.Ordinal));
        Assert.DoesNotContain($"{tenant} accept ok", result.Output);
        Assert.Equal(folderBefore, Snapshot(folder.Path));
        Assert.Equal(tip, MainTip(revisions.Path, folder.Path));
        Assert.True(DraftExists(revisions.Path, folder.Path, draft));
    }

    [Fact]
    public async Task Two_queued_accepts_of_one_application_run_one_after_the_other()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var tenant = await CreateTenantAsync(scenario);
        using var folder = Application().With("entities/order.json", Order());
        using var revisions = new TemporaryFolder();
        var author = NewAuthor(scenario, folder.Path, revisions.Path, "author");
        var first = await NewDraftAsync(author);
        var second = await NewDraftAsync(author);
        Written(await author.Drafts.WriteAsync(first, Entity(Guid.NewGuid(), "Invoice"), CancellationToken));
        Written(await author.Drafts.WriteAsync(second, Entity(Guid.NewGuid(), "Payment"), CancellationToken));
        var revisionCount = author.Revisions.List().Count;
        var firstRequest = await QueueAsync(scenario, tenant, first, "author");
        var secondRequest = await QueueAsync(scenario, tenant, second, "author");

        var result = await RunPublisherAsync(scenario, tenant, revisions.Path, folder.Path, firstRequest, secondRequest);

        result.AssertExit(0);
        Assert.Equal("succeeded", await StatusAsync(scenario, tenant, firstRequest));
        Assert.Equal("succeeded", await StatusAsync(scenario, tenant, secondRequest));
        var finished = (DateTime)(await ScalarAsync(scenario, tenant, $"SELECT finished_at FROM axis.publish_requests WHERE id = '{firstRequest}'"))!;
        var started = (DateTime)(await ScalarAsync(scenario, tenant, $"SELECT started_at FROM axis.publish_requests WHERE id = '{secondRequest}'"))!;
        Assert.True(started >= finished);
        var list = author.Revisions.List();
        Assert.Equal(revisionCount + 2, list.Count);
        Assert.Equal([secondRequest.ToString("D"), firstRequest.ToString("D")], list.Take(2).Select(revision => revision.Request));
        Assert.True(File.Exists(Path.Combine(folder.Path, "entities/invoice.json")));
        Assert.True(File.Exists(Path.Combine(folder.Path, "entities/payment.json")));
    }

    [Fact]
    public async Task A_studio_accept_of_a_ready_requests_draft_moves_the_request_to_accepted_and_erases_its_token_and_audits_it()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var tenant = await CreateTenantAsync(scenario);
        using var folder = Application().With("entities/order.json", Order());
        using var revisions = new TemporaryFolder();
        var author = NewAuthor(scenario, folder.Path, revisions.Path, "author");
        var draft = await NewDraftAsync(author);
        Written(await author.Drafts.WriteAsync(draft, Entity(Guid.NewGuid(), "Invoice"), CancellationToken));
        var revisionCount = author.Revisions.List().Count;
        var authoringRequest = await InsertReadyRequestAsync(scenario, tenant, draft, "author");
        var request = await QueueAsync(scenario, tenant, draft, "author", client: "studio");

        var result = await RunPublisherAsync(scenario, tenant, revisions.Path, folder.Path, request);

        result.AssertExit(0);
        Assert.Equal("succeeded", await StatusAsync(scenario, tenant, request));
        var list = author.Revisions.List();
        Assert.Equal(revisionCount + 1, list.Count);
        Assert.Equal("studio", list[0].Client);
        Assert.Equal("accepted", await ScalarAsync(scenario, tenant, $"SELECT state FROM axis.authoring_requests WHERE id = '{authoringRequest}'"));
        Assert.True((bool)(await ScalarAsync(scenario, tenant, $"SELECT refresh_token IS NULL AND finished_at IS NOT NULL FROM axis.authoring_requests WHERE id = '{authoringRequest}'"))!);
        Assert.Equal(1L, await ScalarAsync(scenario, tenant, "SELECT count(*) FROM axis.audit_records WHERE action = 'authoringRequest.accepted'"));
        Assert.Equal(
            $"author|{_applicationId}|{authoringRequest}",
            await ScalarAsync(
                scenario,
                tenant,
                "SELECT actor || '|' || application_id || '|' || (details->>'requestId') FROM axis.audit_records WHERE action = 'authoringRequest.accepted'"));
        Assert.Equal(0L, await ScalarAsync(scenario, tenant, "SELECT count(*) FROM axis.notifications"));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task An_accept_of_an_agent_client_stores_one_draft_accepted_notice_for_the_requests_author_named_by_the_application(bool named)
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var tenant = await CreateTenantAsync(scenario);
        using var folder = Application().With("entities/order.json", Order());
        using var revisions = new TemporaryFolder();
        var author = NewAuthor(scenario, folder.Path, revisions.Path, "requester");
        var draft = await NewDraftAsync(author);
        Written(await author.Drafts.WriteAsync(draft, Entity(Guid.NewGuid(), "Invoice"), CancellationToken));
        var authoringRequest = await InsertReadyRequestAsync(scenario, tenant, draft, "author", named);
        var request = await QueueAsync(scenario, tenant, draft, "requester");

        var result = await RunPublisherAsync(scenario, tenant, revisions.Path, folder.Path, request);

        result.AssertExit(0);
        Assert.Equal("accepted", await ScalarAsync(scenario, tenant, $"SELECT state FROM axis.authoring_requests WHERE id = '{authoringRequest}'"));
        Assert.Equal(
            $"info|notices.authoringAccepted.subject|notices.authoringAccepted.body|platformUser|author|authoringRequest|{_name}|{authoringRequest}",
            await ScalarAsync(
                scenario,
                tenant,
                """
                SELECT kind || '|' || subject_key || '|' || body_key || '|' || recipient_kind || '|' || recipient || '|' || source || '|' || ("values"->>'application') || '|' || ("values"->>'request')
                FROM axis.notifications
                """));
        Assert.Equal(1L, await ScalarAsync(scenario, tenant, "SELECT count(*) FROM axis.notifications"));
    }

    [Fact]
    public async Task A_failed_accept_leaves_the_ready_request_ready_with_its_token_and_writes_no_authoring_request_record()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var tenant = await CreateTenantAsync(scenario);
        using var folder = Application().With("entities/order.json", Order());
        using var revisions = new TemporaryFolder();
        var author = NewAuthor(scenario, folder.Path, revisions.Path, "author");
        var draft = await NewDraftAsync(author);
        Assert.Null((await author.Drafts.ReadAsync(draft, _orderId, CancellationToken)).Refusal);
        Written(await author.Drafts.WriteAsync(draft, Entity(Guid.NewGuid(), "Invoice"), CancellationToken));
        folder.With("entities/order.json", Order("remark"));
        author.Revisions.RecordOutside();
        var authoringRequest = await InsertReadyRequestAsync(scenario, tenant, draft, "author");
        var request = await QueueAsync(scenario, tenant, draft, "author", client: "studio");

        await RunPublisherAsync(scenario, tenant, revisions.Path, folder.Path, request);

        Assert.Equal("failed", await StatusAsync(scenario, tenant, request));
        var diagnostic = Assert.Single(await DiagnosticsAsync(scenario, tenant, request))!;
        Assert.Equal(DiagnosticCodes.AcceptConflict, diagnostic["code"]!.GetValue<string>());
        Assert.Equal("ready", await ScalarAsync(scenario, tenant, $"SELECT state FROM axis.authoring_requests WHERE id = '{authoringRequest}'"));
        Assert.True((bool)(await ScalarAsync(scenario, tenant, $"SELECT refresh_token IS NOT NULL AND finished_at IS NULL FROM axis.authoring_requests WHERE id = '{authoringRequest}'"))!);
        Assert.Equal(0L, await ScalarAsync(scenario, tenant, "SELECT count(*) FROM axis.audit_records WHERE action = 'authoringRequest.accepted'"));
    }

    [Fact]
    public async Task An_accept_whose_requester_does_not_own_the_draft_fails_and_changes_nothing()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var tenant = await CreateTenantAsync(scenario);
        using var folder = Application().With("entities/order.json", Order());
        using var revisions = new TemporaryFolder();
        var author = NewAuthor(scenario, folder.Path, revisions.Path, "author");
        var draft = await NewDraftAsync(author);
        Written(await author.Drafts.WriteAsync(draft, Entity(Guid.NewGuid(), "Invoice"), CancellationToken));
        var folderBefore = Snapshot(folder.Path);
        var tip = MainTip(revisions.Path, folder.Path);
        var request = await QueueAsync(scenario, tenant, draft, "other");

        var result = await RunPublisherAsync(scenario, tenant, revisions.Path, folder.Path, request);

        Assert.Equal("failed", await StatusAsync(scenario, tenant, request));
        Assert.Contains($"{tenant} draft failed: The draft is not found.", result.Output);
        Assert.Equal(folderBefore, Snapshot(folder.Path));
        Assert.Equal(tip, MainTip(revisions.Path, folder.Path));
        Assert.True(DraftExists(revisions.Path, folder.Path, draft));
    }

    [Fact]
    public async Task An_accept_whose_application_scenario_fails_fails_with_the_outcome_and_changes_nothing()
    {
        using var modules = ModulesWithScenario("submitted");
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var tenant = await CreateTenantAsync(scenario);
        using var folder = ApplicationWithModule();
        using var revisions = new TemporaryFolder();
        var author = NewAuthor(scenario, folder.Path, revisions.Path, "author");
        var draft = await NewDraftAsync(author);
        Written(await author.Drafts.WriteAsync(draft, ApplicationScenario("approved"), CancellationToken));
        var folderBefore = Snapshot(folder.Path);
        var tip = MainTip(revisions.Path, folder.Path);
        var request = await QueueAsync(scenario, tenant, draft, "author");

        var result = await RunPublisherAsync(scenario, tenant, revisions.Path, folder.Path, modules.Path, withScenarioServer: true, request);

        Assert.Equal("failed", await StatusAsync(scenario, tenant, request));
        var results = await ResultsAsync(scenario, tenant, request);
        Assert.Equal(["requests/SubmitRequest", "RequestStaysDraft"], results.Select(item => item!["name"]!.GetValue<string>()));
        Assert.Equal("passed", results[0]!["outcome"]!.GetValue<string>());
        Assert.Equal("failed", results[1]!["outcome"]!.GetValue<string>());
        Assert.Equal(1, results[1]!["step"]!.GetValue<int>());
        Assert.Contains(result.Output, line => line.StartsWith($"{tenant} test failed: ", StringComparison.Ordinal));
        Assert.DoesNotContain($"{tenant} accept ok", result.Output);
        Assert.Equal(folderBefore, Snapshot(folder.Path));
        Assert.Equal(tip, MainTip(revisions.Path, folder.Path));
        Assert.True(DraftExists(revisions.Path, folder.Path, draft));
    }

    [Fact]
    public async Task An_accept_whose_module_contract_scenario_fails_fails_with_AXC0342_and_changes_nothing()
    {
        using var modules = ModulesWithScenario("approved");
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var tenant = await CreateTenantAsync(scenario);
        using var folder = ApplicationWithModule();
        using var revisions = new TemporaryFolder();
        var author = NewAuthor(scenario, folder.Path, revisions.Path, "author");
        var draft = await NewDraftAsync(author);
        Written(await author.Drafts.WriteAsync(draft, ApplicationScenario("draft"), CancellationToken));
        var folderBefore = Snapshot(folder.Path);
        var tip = MainTip(revisions.Path, folder.Path);
        var request = await QueueAsync(scenario, tenant, draft, "author");

        var result = await RunPublisherAsync(scenario, tenant, revisions.Path, folder.Path, modules.Path, withScenarioServer: true, request);

        Assert.Equal("failed", await StatusAsync(scenario, tenant, request));
        var error = Assert.Single(await DiagnosticsAsync(scenario, tenant, request), diagnostic => diagnostic!["severity"]!.GetValue<string>() == "error")!;
        Assert.Equal("AXC0342", error["code"]!.GetValue<string>());
        Assert.Contains(result.Output, line => line.StartsWith($"{tenant} contracts failed: AXC0342 ", StringComparison.Ordinal));
        Assert.DoesNotContain($"{tenant} test ok", result.Output);
        Assert.Equal(folderBefore, Snapshot(folder.Path));
        Assert.Equal(tip, MainTip(revisions.Path, folder.Path));
        Assert.True(DraftExists(revisions.Path, folder.Path, draft));
    }

    [Fact]
    public async Task An_accept_whose_contract_and_application_scenarios_pass_stores_both_outcomes_and_adds_one_revision()
    {
        using var modules = ModulesWithScenario("submitted");
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var tenant = await CreateTenantAsync(scenario);
        using var folder = ApplicationWithModule();
        using var revisions = new TemporaryFolder();
        var author = NewAuthor(scenario, folder.Path, revisions.Path, "author");
        var draft = await NewDraftAsync(author);
        var written = Written(await author.Drafts.WriteAsync(draft, ApplicationScenario("draft"), CancellationToken));
        var revisionCount = author.Revisions.List().Count;
        var request = await QueueAsync(scenario, tenant, draft, "author");

        var result = await RunPublisherAsync(scenario, tenant, revisions.Path, folder.Path, modules.Path, withScenarioServer: true, request);

        Assert.True(await StatusAsync(scenario, tenant, request) is "succeeded", string.Join('\n', result.Output));
        var results = await ResultsAsync(scenario, tenant, request);
        Assert.Equal(["requests/SubmitRequest", "RequestStaysDraft"], results.Select(item => item!["name"]!.GetValue<string>()));
        Assert.All(results, item => Assert.Equal("passed", item!["outcome"]!.GetValue<string>()));
        var steps = result.Output.Where(line => line.EndsWith(" ok", StringComparison.Ordinal)).Select(line => line[(tenant.Length + 1)..]).ToArray();
        Assert.Equal(["claim ok", "draft ok", "version ok", "contracts ok", "validate ok", "test ok", "accept ok"], steps);
        Assert.True(File.Exists(Path.Combine(folder.Path, written.File)));
        Assert.Equal(revisionCount + 1, author.Revisions.List().Count);
    }

    [Fact]
    public async Task An_accept_with_an_application_scenario_and_no_scenario_server_fails_with_AXC0217_and_changes_nothing()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var tenant = await CreateTenantAsync(scenario);
        using var folder = ApplicationWithModule();
        using var revisions = new TemporaryFolder();
        var author = NewAuthor(scenario, folder.Path, revisions.Path, "author");
        var draft = await NewDraftAsync(author);
        Written(await author.Drafts.WriteAsync(draft, ApplicationScenario("draft"), CancellationToken));
        var folderBefore = Snapshot(folder.Path);
        var tip = MainTip(revisions.Path, folder.Path);
        var request = await QueueAsync(scenario, tenant, draft, "author");

        var result = await RunPublisherAsync(scenario, tenant, revisions.Path, folder.Path, Modules, withScenarioServer: false, request);

        Assert.Equal("failed", await StatusAsync(scenario, tenant, request));
        var error = Assert.Single(await DiagnosticsAsync(scenario, tenant, request), diagnostic => diagnostic!["severity"]!.GetValue<string>() == "error")!;
        Assert.Equal("AXC0217", error["code"]!.GetValue<string>());
        Assert.Contains(result.Output, line => line.StartsWith($"{tenant} test failed: AXC0217 ", StringComparison.Ordinal));
        Assert.Equal(folderBefore, Snapshot(folder.Path));
        Assert.Equal(tip, MainTip(revisions.Path, folder.Path));
        Assert.True(DraftExists(revisions.Path, folder.Path, draft));
    }

    private static async Task<string> CreateTenantAsync(AdminScenario scenario)
    {
        var tenant = scenario.NewTenantId();
        (await scenario.CreateAsync(tenant, $"{tenant}.example.test")).AssertExit(0);
        return tenant;
    }

    private static Author NewAuthor(AdminScenario scenario, string folder, string revisionsPath, string userId, string displayName = "Author User")
    {
        var writeLock = new PlatformStudioWriteLock(NpgsqlDataSource.Create(scenario.Platform), NullLogger<PlatformStudioWriteLock>.Instance);
        return new Author(
            StudioDrafts.For(revisionsPath, folder, userId, displayName, writeLock)!,
            StudioRevisions.For(revisionsPath, folder, userId, displayName, NullLogger<StudioRevisions>.Instance)!);
    }

    private static async Task<string> NewDraftAsync(Author author)
    {
        var outcome = await author.Drafts.CreateAsync(author.Revisions, CancellationToken);
        Assert.Null(outcome.Refusal);
        return outcome.Value!.Id;
    }

    private static StudioFile Written(StudioDraftOutcome<StudioFile> outcome)
    {
        Assert.Null(outcome.Refusal);
        return outcome.Value!;
    }

    // The runtime role's connection, as the server reads and stores requests.
    private static async Task<NpgsqlConnection> OpenRuntimeAsync(AdminScenario scenario, string tenant)
    {
        var row = await scenario.RowAsync(tenant);
        var password = AdminScenario.Cipher.Decrypt(tenant, TenantSecretFields.RuntimePassword, row.RuntimePassword).Reveal();
        var connection = new NpgsqlConnection(scenario.TenantConnectionString(tenant, row.RuntimeUser, password));
        await connection.OpenAsync(CancellationToken);
        return connection;
    }

    // The diagnostics that GET .../requests/{id} answers for the request.
    private async Task<JsonArray> AnswerAsync(AdminScenario scenario, string tenant, Guid request)
    {
        await using var connection = await OpenRuntimeAsync(scenario, tenant);
        var response = await StudioPublishEndpoints.ReadResponseAsync(connection, _applicationId, request, _name, CancellationToken);
        return JsonNode.Parse(response!.Diagnostics.GetRawText())!.AsArray();
    }

    // Stores the request over the runtime role, as the server does.
    private async Task<Guid> QueueAsync(AdminScenario scenario, string tenant, string draft, string requestedBy, string client = "agent")
    {
        await using var connection = await OpenRuntimeAsync(scenario, tenant);
        var id = Guid.CreateVersion7();
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO axis.publish_requests (id, application_id, kind, status, draft_id, folder, client, requested_by, requested_by_name, requested_at)
            VALUES (@id, @application, 'accept', 'queued', @draft, @folder, @client, @by, 'Requester', clock_timestamp())
            """,
            connection);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("application", _applicationId);
        command.Parameters.AddWithValue("draft", Guid.Parse(draft));
        command.Parameters.AddWithValue("folder", _name);
        command.Parameters.AddWithValue("client", client);
        command.Parameters.AddWithValue("by", requestedBy);
        await command.ExecuteNonQueryAsync(CancellationToken);
        return id;
    }

    // A ready authoring request of the draft, with a refresh token, as the agent host leaves it.
    private async Task<Guid> InsertReadyRequestAsync(AdminScenario scenario, string tenant, string draft, string author, bool named = true)
    {
        var id = Guid.CreateVersion7();
        var applicationName = named ? $"'{_name}'" : "NULL";
        await ScalarAsync(
            scenario,
            tenant,
            $"""
            INSERT INTO axis.authoring_requests (id, application_id, application_name, author, text, state, draft_id, refresh_token)
            VALUES ('{id}', '{_applicationId}', {applicationName}, '{author}', 'Add an invoice.', 'ready', '{draft}', '\x01'::bytea)
            """);
        return id;
    }

    // Runs the publisher with the Studio folder until every request is final, then stops it and returns its result.
    private static Task<AdminResult> RunPublisherAsync(AdminScenario scenario, string tenant, string revisionsPath, string folder, params Guid[] requests) =>
        RunPublisherAsync(scenario, tenant, revisionsPath, folder, modules: null, withScenarioServer: false, requests);

    // With modules, the publisher reads them from that folder. With a scenario server, it can run scenarios, which takes longer.
    private static async Task<AdminResult> RunPublisherAsync(
        AdminScenario scenario, string tenant, string revisionsPath, string folder, string? modules, bool withScenarioServer, params Guid[] requests)
    {
        var settings = new Dictionary<string, string?>
        {
            ["Tenancy:Source"] = "directory",
            ["Studio:Folders:0"] = folder,
            ["Studio:RevisionsPath"] = revisionsPath,
            ["ConnectionStrings:Platform"] = scenario.Platform,
            ["Modules:Path"] = modules,
            ["Scenarios:ServerConnectionString"] = withScenarioServer ? await PostgreSqlServer.ScenarioConnectionStringAsync(PostgreSqlServer.CountedScenarioRole) : null,
        };
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(CancellationToken);
        var run = scenario.RunAsync(["publisher"], stop: stop, extra: settings);
        try
        {
            await WaitForAsync(
                async () =>
                {
                    var statuses = new string[requests.Length];
                    for (var i = 0; i < requests.Length; i++)
                    {
                        statuses[i] = await StatusAsync(scenario, tenant, requests[i]);
                    }

                    return statuses;
                },
                statuses => run.IsCompleted || statuses.All(status => status is "succeeded" or "failed"),
                "The publish requests did not end while the publisher ran.",
                TimeSpan.FromSeconds(withScenarioServer ? 180 : 60));
        }
        finally
        {
            await stop.CancelAsync();
        }

        return await run;
    }

    private static async Task<string> StatusAsync(AdminScenario scenario, string tenant, Guid request) =>
        (string)(await ScalarAsync(scenario, tenant, $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"))!;

    private static async Task<JsonArray> ResultsAsync(AdminScenario scenario, string tenant, Guid request) =>
        JsonNode.Parse((string)(await ScalarAsync(scenario, tenant, $"SELECT scenario_results::text FROM axis.publish_requests WHERE id = '{request}'"))!)!.AsArray();

    private static async Task<JsonArray> DiagnosticsAsync(AdminScenario scenario, string tenant, Guid request) =>
        JsonNode.Parse((string)(await ScalarAsync(scenario, tenant, $"SELECT diagnostics::text FROM axis.publish_requests WHERE id = '{request}'"))!)!.AsArray();

    private static Task<object?> ScalarAsync(AdminScenario scenario, string id, string sql) =>
        PostgreSqlServer.AdminScalarAsync(new NpgsqlConnectionStringBuilder(scenario.Platform) { Database = $"axis_{id}" }.ConnectionString, sql, CancellationToken);

    private static string MainTip(string revisionsPath, string folder)
    {
        using var repository = new Repository(StudioRevisions.RepositoryPath(revisionsPath, folder)!);
        return repository.Refs["refs/heads/main"].TargetIdentifier;
    }

    private static bool DraftExists(string revisionsPath, string folder, string draft)
    {
        using var repository = new Repository(StudioRevisions.RepositoryPath(revisionsPath, folder)!);
        return repository.Refs["refs/heads/drafts/" + draft] is not null;
    }

    // The path and SHA-256 of every file in the folder.
    private static List<(string File, string Version)> Snapshot(string folder) =>
        [.. StudioFolder.Files(folder).Select(file => (file.File, Convert.ToHexStringLower(SHA256.HashData(file.Bytes))))];

    private TemporaryFolder Application() =>
        new TemporaryFolder().With("application.json", $$"""{ "id": "{{_applicationId}}", "kind": "application", "name": "{{_name}}", "formatVersion": 1 }""");

    // The ModuleContractApp fixture with this test's id and name: it pins the requests module and maps its requester role to employee.
    private TemporaryFolder ApplicationWithModule()
    {
        var fixture = Path.Combine(AppContext.BaseDirectory, "Fixtures", "ModuleContractApp");
        var folder = new TemporaryFolder().With(
            "application.json",
            $$"""
            { "id": "{{_applicationId}}", "kind": "application", "name": "{{_name}}", "formatVersion": 1,
              "modules": [{ "id": "requests", "version": "^1.0.0", "roles": { "requester": "employee" } }] }
            """);
        foreach (var file in Directory.EnumerateFiles(fixture, "*.json", SearchOption.AllDirectories).Where(file => Path.GetFileName(file) != "application.json"))
        {
            folder.With(Path.GetRelativePath(fixture, file), File.ReadAllText(file));
        }

        return folder;
    }

    // A scenario of the application that creates a draft request as an employee and expects the given status.
    private static JsonObject ApplicationScenario(string expected) =>
        (JsonObject)JsonNode.Parse(
            $$"""
            { "id": "{{_scenarioId}}", "kind": "scenario", "name": "RequestStaysDraft", "formatVersion": 1,
              "users": { "employee": ["employee"] },
              "steps": [
                { "type": "createRecord", "entity": "requests/Request", "as": "employee", "save": "request", "values": { "title": "Chairs", "amount": 5, "status": "draft" } },
                { "type": "expectRecord", "record": "request", "values": { "status": "{{expected}}" } }
              ] }
            """)!;

    private string Order(string? extra = null) =>
        $$"""
        { "id": "{{_orderId}}", "kind": "entity", "name": "Order", "formatVersion": 1,
          "fields": [ { "name": "number", "type": "text", "required": true, "maxLength": 20 }{{(extra is null ? "" : $$""", { "name": "{{extra}}", "type": "text" }""")}} ] }
        """;

    private static JsonObject Entity(Guid id, string name) =>
        (JsonObject)JsonNode.Parse(
            $$"""
            { "id": "{{id}}", "kind": "entity", "name": "{{name}}", "formatVersion": 1,
              "fields": [ { "name": "number", "type": "text", "required": true, "maxLength": 20 } ] }
            """)!;

    private sealed record Author(StudioDrafts Drafts, StudioRevisions Revisions);
}
