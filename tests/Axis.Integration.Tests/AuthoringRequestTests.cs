using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Data.Audit;
using Axis.Data.Records;
using Axis.Data.Storage;
using Axis.Hosting.Problems;
using Axis.Hosting.Tests;
using Axis.Server.Studio;
using Axis.Server.Tests;
using Axis.Tenancy;
using Axis.Tenancy.Keys;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// The authoring request routes store a request and its steps in the database of the host's tenant, check and count no quota on a send, and let only the request's author approve, change, drop or accept it. Nothing here moves a
/// request out of <c>planning</c> by itself, so the tests set the state in the database, as the agent host will, and store the engine's state document for it, as
/// <see cref="AuthoringRequestEngineRouteTests.StoreDocumentAsync"/> does, so the change routes run on the real engine of <see cref="NexKitEngineFixture"/>, which the send steps too. A send gets the agent
/// host's token from <see cref="IAuthorTokenExchange"/>. These tests replace it with a stub that gives a fixed token, which the send
/// stores encrypted on the new row, and the realm's answers are tested with Keycloak in <see cref="AuthoringRequestExchangeTests"/>. A
/// <c>fapi2</c> tenant has no exchange, so its send answers 409 and writes nothing. A send stores the client <c>studio</c>, and the routes answer
/// it as <c>app</c> with an outside app's client id and name when a row holds them.
/// </summary>
public sealed class AuthoringRequestTests(NexKitEngineFixture engine) : IAsyncLifetime
{
    private const string Host = StudioPublishTests.HostA;

    private const string Url = "/api/studio/apps/PurchaseRequests/authoring-requests";

    private const string Text = """{ "text": "Add a cost centre to every purchase request." }""";

    private const string StubToken = "stub-refresh-token-of-the-agent-host";

    private static readonly string _dataKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));

    private readonly PostgreSqlFixture _database = new();

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync() => await _database.InitializeAsync();

    public async ValueTask DisposeAsync() => await _database.DisposeAsync();

    [Fact]
    public async Task A_sent_request_is_planning_and_stored_once_and_a_change_of_plan_stores_no_second_row_and_a_second_send_is_stored_too_for_a_tenant_with_an_authoringRequests_row_of_0()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("authoring_requests_send", CancellationToken);
        await using var factory = NewCellFactory(folder.Path, connectionString, await engine.BaseAddressAsync());
        using var author = factory.CreateClient().SignedInAs("author");

        using var accepted = await StudioPublishTests.SendAsync(author, HttpMethod.Post, Url, Host, """{ "text": "Add a cost centre.", "autoAccept": true }""");

        Assert.Equal(HttpStatusCode.Accepted, accepted.StatusCode);
        using var sent = await StudioPublishTests.ReadAsync(accepted);
        var id = sent.RootElement.GetProperty("id").GetString()!;
        Assert.Equal($"{Url}/{id}", accepted.Headers.Location?.OriginalString);
        Assert.Equal("planning", sent.RootElement.GetProperty("state").GetString());
        Assert.Equal("PurchaseRequests", sent.RootElement.GetProperty("application").GetString());
        Assert.Equal("author", sent.RootElement.GetProperty("author").GetString());
        Assert.Equal("Author User", sent.RootElement.GetProperty("authorName").GetString());
        Assert.Equal("Add a cost centre.", sent.RootElement.GetProperty("text").GetString());
        Assert.True(sent.RootElement.GetProperty("autoAccept").GetBoolean());
        Assert.Equal(0, sent.RootElement.GetProperty("round").GetInt32());
        Assert.False(sent.RootElement.TryGetProperty("steps", out _));
        Assert.Equal(1L, await CountRequestsAsync(connectionString));

        await SetStateAsync(connectionString, id, "awaitingApproval");
        using var changed = await StudioPublishTests.SendAsync(
            author, HttpMethod.Post, $"{Url}/{id}/change-plan", Host, """{ "comment": "Also add it to the form." }""");
        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        using var changedBody = await StudioPublishTests.ReadAsync(changed);
        Assert.Equal("planning", changedBody.RootElement.GetProperty("state").GetString());
        Assert.Equal(1L, await CountRequestsAsync(connectionString));

        using var read = await StudioPublishTests.GetJsonAsync(author, $"{Url}/{id}", Host);
        var steps = read.RootElement.GetProperty("steps");
        Assert.Equal(1, steps.GetArrayLength());
        Assert.Equal("planChange", steps[0].GetProperty("kind").GetString());
        Assert.Equal("Also add it to the form.", steps[0].GetProperty("summary").GetString());
        Assert.Equal(JsonValueKind.Null, steps[0].GetProperty("outcome").ValueKind);

        // The tenant's authoringRequests row is 0, and a send checks no quota, so a second send is accepted too.
        using var second = await StudioPublishTests.SendAsync(author, HttpMethod.Post, Url, Host, Text);
        Assert.Equal(HttpStatusCode.Accepted, second.StatusCode);
        Assert.Equal(2L, await CountRequestsAsync(connectionString));
        Assert.Equal(2L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestSent));
    }

    [Fact]
    public async Task A_sent_request_answers_the_studio_app_on_the_read_and_the_list_route()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("authoring_requests_studio_app", CancellationToken);
        await using var factory = NewCellFactory(folder.Path, connectionString, await engine.BaseAddressAsync());
        using var author = factory.CreateClient().SignedInAs("author");
        using var accepted = await StudioPublishTests.SendAsync(author, HttpMethod.Post, Url, Host, Text);
        using var sent = await StudioPublishTests.ReadAsync(accepted);
        var id = sent.RootElement.GetProperty("id").GetString()!;

        Assert.Equal("studio", await PostgreSqlServer.AdminScalarAsync(connectionString, $"SELECT client FROM axis.authoring_requests WHERE id = '{id}'", CancellationToken));
        Assert.Equal("studio", sent.RootElement.GetProperty("app").GetProperty("client").GetString());
        using var read = await StudioPublishTests.GetJsonAsync(author, $"{Url}/{id}", Host);
        using var list = await StudioPublishTests.GetJsonAsync(author, Url, Host);

        var listed = list.RootElement.GetProperty("items").EnumerateArray().Single(item => item.GetProperty("id").GetString() == id);
        foreach (var app in new[] { read.RootElement.GetProperty("app"), listed.GetProperty("app") })
        {
            Assert.Equal("studio", app.GetProperty("client").GetString());
            Assert.Equal(JsonValueKind.Null, app.GetProperty("name").ValueKind);
        }
    }

    [Fact]
    public async Task A_request_of_an_outside_app_answers_its_client_and_name_as_app_and_a_studio_request_never_answers_a_name()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("authoring_requests_outside_app", CancellationToken);
        await using var factory = NewCellFactory(folder.Path, connectionString, await engine.BaseAddressAsync());
        using var author = factory.CreateClient().SignedInAs("author");
        using var accepted = await StudioPublishTests.SendAsync(author, HttpMethod.Post, Url, Host, Text);
        using var sent = await StudioPublishTests.ReadAsync(accepted);
        var id = sent.RootElement.GetProperty("id").GetString()!;
        await PostgreSqlServer.AdminScalarAsync(
            connectionString, $"UPDATE axis.authoring_requests SET client = 'claude-desktop', client_name = 'Claude' WHERE id = '{id}'", CancellationToken);

        using var outside = await StudioPublishTests.GetJsonAsync(author, $"{Url}/{id}", Host);

        var app = outside.RootElement.GetProperty("app");
        Assert.Equal("claude-desktop", app.GetProperty("client").GetString());
        Assert.Equal("Claude", app.GetProperty("name").GetString());

        await PostgreSqlServer.AdminScalarAsync(connectionString, $"UPDATE axis.authoring_requests SET client = 'studio' WHERE id = '{id}'", CancellationToken);

        using var studio = await StudioPublishTests.GetJsonAsync(author, $"{Url}/{id}", Host);

        Assert.Equal("studio", studio.RootElement.GetProperty("app").GetProperty("client").GetString());
        Assert.Equal(JsonValueKind.Null, studio.RootElement.GetProperty("app").GetProperty("name").ValueKind);
    }

    [Fact]
    public async Task A_read_request_answers_the_resource_on_a_write_step_and_null_on_every_other_step()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("authoring_requests_write_step", CancellationToken);
        await using var factory = NewCellFactory(folder.Path, connectionString, await engine.BaseAddressAsync());
        using var author = factory.CreateClient().SignedInAs("author");
        using var accepted = await StudioPublishTests.SendAsync(author, HttpMethod.Post, Url, Host, Text);
        using var sent = await StudioPublishTests.ReadAsync(accepted);
        var id = sent.RootElement.GetProperty("id").GetString()!;
        var resource = Guid.NewGuid();
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $$"""
            INSERT INTO axis.authoring_request_steps (id, request_id, ordinal, kind, outcome, input_summary, resource)
            VALUES ('{{Guid.NewGuid()}}', '{{id}}', 1, 'work', 'done', NULL, NULL),
                   ('{{Guid.NewGuid()}}', '{{id}}', 2, 'write', 'saved', 'write_resource', '{"kind":"form","id":"{{resource}}","name":"RequestForm"}')
            """,
            CancellationToken);

        using var read = await StudioPublishTests.GetJsonAsync(author, $"{Url}/{id}", Host);

        var steps = read.RootElement.GetProperty("steps");
        Assert.Equal(["work", "write"], steps.EnumerateArray().Select(step => step.GetProperty("kind").GetString()));
        Assert.Equal(JsonValueKind.Null, steps[0].GetProperty("resource").ValueKind);
        var written = steps[1].GetProperty("resource");
        Assert.Equal("form", written.GetProperty("kind").GetString());
        Assert.Equal(resource.ToString("D"), written.GetProperty("id").GetString());
        Assert.Equal("RequestForm", written.GetProperty("name").GetString());
        Assert.Equal("write_resource", steps[1].GetProperty("summary").GetString());
    }

    [Fact]
    public async Task A_read_request_answers_the_app_and_then_the_model_of_a_step_as_its_co_authors()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("requests_co_authors_app", CancellationToken);
        await using var factory = NewCellFactory(folder.Path, connectionString, await engine.BaseAddressAsync());
        using var author = factory.CreateClient().SignedInAs("author");
        using var accepted = await StudioPublishTests.SendAsync(author, HttpMethod.Post, Url, Host, Text);
        using var sent = await StudioPublishTests.ReadAsync(accepted);
        var id = sent.RootElement.GetProperty("id").GetString()!;
        await PostgreSqlServer.AdminScalarAsync(
            connectionString, $"UPDATE axis.authoring_requests SET client = 'claude-app', client_name = 'Claude' WHERE id = '{id}'", CancellationToken);
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $$"""
            INSERT INTO axis.authoring_request_steps (id, request_id, ordinal, kind, outcome, model)
            VALUES ('{{Guid.NewGuid()}}', '{{id}}', 1, 'check', 'passed', NULL),
                   ('{{Guid.NewGuid()}}', '{{id}}', 2, 'review', 'passed', 'model-r')
            """,
            CancellationToken);

        using var read = await StudioPublishTests.GetJsonAsync(author, $"{Url}/{id}", Host);

        Assert.Equal(["Claude", "model-r"], read.RootElement.GetProperty("coAuthors").EnumerateArray().Select(name => name.GetString()));
        Assert.False(read.RootElement.GetProperty("steps")[1].TryGetProperty("model", out _));

        // The client id stands in when the realm gave no name.
        await PostgreSqlServer.AdminScalarAsync(connectionString, $"UPDATE axis.authoring_requests SET client_name = NULL WHERE id = '{id}'", CancellationToken);
        using var unnamed = await StudioPublishTests.GetJsonAsync(author, $"{Url}/{id}", Host);
        Assert.Equal(["claude-app", "model-r"], unnamed.RootElement.GetProperty("coAuthors").EnumerateArray().Select(name => name.GetString()));
    }

    [Fact]
    public async Task A_read_request_answers_a_studio_requests_models_in_first_worked_order_and_the_list_route_answers_no_co_authors()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("requests_co_authors_studio", CancellationToken);
        await using var factory = NewCellFactory(folder.Path, connectionString, await engine.BaseAddressAsync());
        using var author = factory.CreateClient().SignedInAs("author");
        using var accepted = await StudioPublishTests.SendAsync(author, HttpMethod.Post, Url, Host, Text);
        using var sent = await StudioPublishTests.ReadAsync(accepted);
        var id = sent.RootElement.GetProperty("id").GetString()!;
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $$"""
            INSERT INTO axis.authoring_request_steps (id, request_id, ordinal, kind, outcome, model)
            VALUES ('{{Guid.NewGuid()}}', '{{id}}', 1, 'plan', NULL, 'model-a'),
                   ('{{Guid.NewGuid()}}', '{{id}}', 2, 'work', NULL, 'model-b'),
                   ('{{Guid.NewGuid()}}', '{{id}}', 3, 'check', 'passed', NULL),
                   ('{{Guid.NewGuid()}}', '{{id}}', 4, 'review', 'passed', 'model-a')
            """,
            CancellationToken);

        using var read = await StudioPublishTests.GetJsonAsync(author, $"{Url}/{id}", Host);
        using var listed = await StudioPublishTests.GetJsonAsync(author, Url, Host);

        Assert.Equal(["model-a", "model-b"], read.RootElement.GetProperty("coAuthors").EnumerateArray().Select(name => name.GetString()));
        Assert.False(listed.RootElement.GetProperty("items")[0].TryGetProperty("coAuthors", out _));
    }

    [Fact]
    public async Task Another_author_cannot_approve_change_or_drop_a_request_and_a_person_without_the_author_role_cannot_send()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("authoring_requests_roles", CancellationToken);
        await using var factory = NewCellFactory(folder.Path, connectionString, await engine.BaseAddressAsync());
        using var author = factory.CreateClient().SignedInAs("author");
        using var employee = factory.CreateClient().SignedInAs("employee");
        using var requester = factory.CreateClient().SignedInAs("requester");
        using var nobody = factory.CreateClient();

        using var sent = await StudioPublishTests.SendAsync(author, HttpMethod.Post, Url, Host, Text);
        var id = (await StudioPublishTests.ReadAsync(sent)).RootElement.GetProperty("id").GetString()!;
        await SetStateAsync(connectionString, id, "awaitingApproval");

        foreach (var (action, body) in new[] { ("approve", null), ("change-plan", """{ "comment": "No." }"""), ("drop", null) })
        {
            using var refused = await StudioPublishTests.SendAsync(employee, HttpMethod.Post, $"{Url}/{id}/{action}", Host, body);
            using var problem = await ProblemAssert.HasTypeAsync(refused, ProblemTypes.NoGrant, CancellationToken);
        }

        Assert.Equal("awaitingApproval", await StateAsync(connectionString, id));
        Assert.Equal(0L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestApproved));
        Assert.Equal(0L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestDropped));
        Assert.Equal(0L, await ScalarAsync(connectionString, "SELECT count(*) FROM axis.authoring_request_steps"));

        // Any author lists and reads the requests of an application.
        using var listed = await StudioPublishTests.GetJsonAsync(employee, Url, Host);
        Assert.Equal(id, listed.RootElement.GetProperty("items")[0].GetProperty("id").GetString());
        using var read = await StudioPublishTests.GetJsonAsync(employee, $"{Url}/{id}", Host);
        Assert.Equal("author", read.RootElement.GetProperty("author").GetString());
        Assert.Equal("awaitingApproval", read.RootElement.GetProperty("state").GetString());

        // A request that is neither a split request nor a part answers none of the split fields.
        foreach (var field in new[] { "parts", "partOf", "blockedBy", "blocking" })
        {
            Assert.False(read.RootElement.TryGetProperty(field, out _), field);
        }

        foreach (var client in new[] { requester, nobody })
        {
            var expected = ReferenceEquals(client, nobody) ? HttpStatusCode.Unauthorized : HttpStatusCode.Forbidden;
            using var send = await StudioPublishTests.SendAsync(client, HttpMethod.Post, Url, Host, Text);
            Assert.Equal(expected, send.StatusCode);
            using var list = await StudioPublishTests.SendAsync(client, HttpMethod.Get, Url, Host);
            Assert.Equal(expected, list.StatusCode);
            using var approve = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", Host);
            Assert.Equal(expected, approve.StatusCode);
        }

        Assert.Equal(1L, await CountRequestsAsync(connectionString));
        Assert.Equal("awaitingApproval", await StateAsync(connectionString, id));
    }

    [Fact]
    public async Task The_authors_accept_of_a_ready_request_queues_an_accept_of_its_draft_and_every_refusal_stores_nothing()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("authoring_requests_accept", CancellationToken);
        await using var factory = NewFactory(folder.Path, connectionString, await engine.BaseAddressAsync());
        using var author = factory.CreateClient().SignedInAs("author");
        using var employee = factory.CreateClient().SignedInAs("employee");
        var id = await SendRequestAsync(author);
        var draft = Guid.NewGuid();
        await PostgreSqlServer.AdminScalarAsync(
            connectionString, $"UPDATE axis.authoring_requests SET state = 'ready', draft_id = '{draft}' WHERE id = '{id}'", CancellationToken);

        // Another author learns nothing of the state, and a request that is not ready or has no draft cannot be accepted.
        using var other = await StudioPublishTests.SendAsync(employee, HttpMethod.Post, $"{Url}/{id}/accept", Host);
        using var otherProblem = await ProblemAssert.HasTypeAsync(other, ProblemTypes.NoGrant, CancellationToken);
        Assert.Equal(0L, await CountPublishRequestsAsync(connectionString));
        await SetStateAsync(connectionString, id, "awaitingApproval");
        using var notReady = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/accept", Host);
        using var notReadyProblem = await ProblemAssert.HasTypeAsync(notReady, ProblemTypes.StateConflict, CancellationToken);
        await PostgreSqlServer.AdminScalarAsync(
            connectionString, $"UPDATE axis.authoring_requests SET state = 'ready', draft_id = NULL WHERE id = '{id}'", CancellationToken);
        using var noDraft = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/accept", Host);
        Assert.Equal(HttpStatusCode.Conflict, noDraft.StatusCode);
        Assert.Equal(0L, await CountPublishRequestsAsync(connectionString));

        await PostgreSqlServer.AdminScalarAsync(
            connectionString, $"UPDATE axis.authoring_requests SET draft_id = '{draft}' WHERE id = '{id}'", CancellationToken);
        // The newest review holds an open blocking finding. The author's route does not refuse it, so the author accepts anyway and
        // stays the gate, while accept_draft refuses it, see docs/reference/authoring-requests.md#accepting.
        const string Review =
            """{"review":{"outcome":"findings","summary":"s","findings":[],"criteria":[],"checklist":[],"open":[{"severity":"blocking","text":"t","file":null,"path":null}]}}""";
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"INSERT INTO axis.authoring_request_steps (id, request_id, ordinal, kind, outcome) VALUES ('{Guid.NewGuid()}', '{id}', 1, 'check', 'passed')",
            CancellationToken);
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"INSERT INTO axis.authoring_request_steps (id, request_id, ordinal, kind, outcome, checks) VALUES ('{Guid.NewGuid()}', '{id}', 2, 'review', 'findings', '{Review}'::jsonb)",
            CancellationToken);
        using var accepted = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/accept", Host);

        Assert.Equal(HttpStatusCode.Accepted, accepted.StatusCode);
        using var body = await StudioPublishTests.ReadAsync(accepted);
        var requestId = body.RootElement.GetProperty("id").GetString()!;
        Assert.Equal($"/api/studio/apps/PurchaseRequests/requests/{requestId}", accepted.Headers.Location?.OriginalString);
        Assert.Equal("accept", body.RootElement.GetProperty("kind").GetString());
        Assert.Equal("queued", body.RootElement.GetProperty("status").GetString());
        Assert.Equal(
            $"accept|queued|{draft}|PurchaseRequests|studio|author|tenant|true",
            await StringAsync(
                connectionString,
                $"SELECT kind || '|' || status || '|' || draft_id || '|' || folder || '|' || client || '|' || requested_by || '|' || target || '|' || (snapshot IS NULL) FROM axis.publish_requests WHERE id = '{requestId}'"));
        Assert.Equal("ready", await StateAsync(connectionString, id));
        Assert.Equal(1L, await CountPublishRequestsAsync(connectionString));

        // The accept that has not finished refuses a second one, and it stores nothing.
        using var again = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/accept", Host);
        using var againProblem = await ProblemAssert.HasTypeAsync(again, ProblemTypes.StateConflict, CancellationToken);
        Assert.Equal(1L, await CountPublishRequestsAsync(connectionString));
        Assert.Equal("ready", await StateAsync(connectionString, id));
    }

    [Fact]
    public async Task The_authors_request_for_changes_keeps_the_comment_and_the_draft_and_sends_a_ready_request_into_another_round()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("authoring_requests_changes", CancellationToken);
        await using var factory = NewFactory(folder.Path, connectionString, await engine.BaseAddressAsync());
        using var author = factory.CreateClient().SignedInAs("author");
        using var employee = factory.CreateClient().SignedInAs("employee");
        var id = await SendRequestAsync(author);
        var draft = Guid.NewGuid();
        await SetStateAsync(connectionString, id, "ready", draft, round: 3);
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"UPDATE axis.authoring_requests SET claimed_by = 'host', claimed_until = now() + interval '1 hour' WHERE id = '{id}' RETURNING 1",
            CancellationToken);
        const string Comment = """{ "comment": "Also add it to the form." }""";

        // Another author is refused, and a body that is not a comment of 1 to 2000 characters is a 400.
        using var other = await StudioPublishTests.SendAsync(employee, HttpMethod.Post, $"{Url}/{id}/request-changes", Host, Comment);
        Assert.Equal(HttpStatusCode.Forbidden, other.StatusCode);
        foreach (var body in new[] { """{ "comment": "" }""", $$"""{ "comment": "{{new string('x', 2001)}}" }""" })
        {
            using var invalid = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/request-changes", Host, body);
            Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        }

        // A request that is not ready is a 409.
        await SetStateAsync(connectionString, id, "awaitingApproval");
        using var notReady = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/request-changes", Host, Comment);
        Assert.Equal(HttpStatusCode.Conflict, notReady.StatusCode);
        await SetStateAsync(connectionString, id, "ready", draft, round: 3);

        // A draft with an accept queued is a 409 too, so an accept cannot commit a draft that AI is changing.
        using var accepted = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/accept", Host);
        Assert.Equal(HttpStatusCode.Accepted, accepted.StatusCode);
        using var pending = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/request-changes", Host, Comment);
        using var pendingProblem = await ProblemAssert.HasTypeAsync(pending, ProblemTypes.StateConflict, CancellationToken);
        Assert.Equal("ready|3|1", await StringAsync(connectionString, $"SELECT state || '|' || round || '|' || engine_revision FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(0L, await ScalarAsync(connectionString, "SELECT count(*) FROM axis.authoring_request_steps"));
        await PostgreSqlServer.AdminScalarAsync(connectionString, "DELETE FROM axis.publish_requests", CancellationToken);

        using var changed = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/request-changes", Host, Comment);

        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        using var changedBody = await StudioPublishTests.ReadAsync(changed);
        // The engine starts a round on the author's note, which the request's state calls fixing. The draft and the claim are the agent host's, not the route's.
        Assert.Equal("fixing", changedBody.RootElement.GetProperty("state").GetString());
        Assert.Equal(
            $"fixing|{draft}|false|2",
            await StringAsync(
                connectionString,
                $"SELECT state || '|' || draft_id || '|' || (claimed_by IS NULL AND claimed_until IS NULL) || '|' || engine_revision FROM axis.authoring_requests WHERE id = '{id}'"));
        using var read = await StudioPublishTests.GetJsonAsync(author, $"{Url}/{id}", Host);
        var steps = read.RootElement.GetProperty("steps");
        Assert.Equal(1, steps.GetArrayLength());
        Assert.Equal("changeRequest", steps[0].GetProperty("kind").GetString());
        Assert.Equal("Also add it to the form.", steps[0].GetProperty("summary").GetString());
    }

    [Fact]
    public async Task The_authors_retry_of_an_accept_conflict_keeps_the_draft_and_sends_the_request_into_another_round()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("authoring_requests_retry", CancellationToken);
        await using var factory = NewFactory(folder.Path, connectionString, await engine.BaseAddressAsync());
        using var author = factory.CreateClient().SignedInAs("author");
        using var employee = factory.CreateClient().SignedInAs("employee");
        var id = await SendRequestAsync(author);
        var draft = Guid.NewGuid();
        // The engine retries only an item that stopped, so the document has the shape of a stopped request after one conflict.
        await SetStateAsync(connectionString, id, "ready", draft, round: 3, AuthoringRequestEngineRouteTests.Stopped, acceptConflicts: 1);
        var unchanged = $"ready|3|{draft}|1";
        const string Row = "SELECT state || '|' || round || '|' || coalesce(draft_id::text, '') || '|' || engine_revision FROM axis.authoring_requests WHERE id = '{0}'";

        // Another author is refused, and nothing is stored.
        using var other = await StudioPublishTests.SendAsync(employee, HttpMethod.Post, $"{Url}/{id}/retry", Host);
        Assert.Equal(HttpStatusCode.Forbidden, other.StatusCode);

        // A ready request with no accept is a 409, and so is a request that is not ready.
        using var noAccept = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/retry", Host);
        Assert.Equal(HttpStatusCode.Conflict, noAccept.StatusCode);
        await SetStateAsync(connectionString, id, "awaitingApproval");
        using var notReady = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/retry", Host);
        Assert.Equal(HttpStatusCode.Conflict, notReady.StatusCode);
        await SetStateAsync(connectionString, id, "ready", draft, round: 3, AuthoringRequestEngineRouteTests.Stopped, acceptConflicts: 1);

        // An accept that has not finished is a 409.
        using var first = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/accept", Host);
        Assert.Equal(HttpStatusCode.Accepted, first.StatusCode);
        using var pending = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/retry", Host);
        Assert.Equal(HttpStatusCode.Conflict, pending.StatusCode);

        // The newest accept decides: an older conflict does not count when the newest accept failed for another reason.
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            """UPDATE axis.publish_requests SET status = 'failed', finished_at = now(), diagnostics = '[{"code":"AXC0377"}]'""",
            CancellationToken);
        using var second = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/accept", Host);
        Assert.Equal(HttpStatusCode.Accepted, second.StatusCode);
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            """UPDATE axis.publish_requests SET status = 'failed', finished_at = now(), diagnostics = '[{"code":"AXIS-E101"}]' WHERE status = 'queued'""",
            CancellationToken);
        using var otherFailure = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/retry", Host);
        Assert.Equal(HttpStatusCode.Conflict, otherFailure.StatusCode);
        Assert.Equal(unchanged, await StringAsync(connectionString, string.Format(Row, id)));
        Assert.Equal(0L, await ScalarAsync(connectionString, "SELECT count(*) FROM axis.authoring_request_steps"));

        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            """UPDATE axis.publish_requests SET diagnostics = '[{"code":"AXC0377"}]' WHERE diagnostics @> '[{"code":"AXIS-E101"}]'""",
            CancellationToken);
        using var retried = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/retry", Host);

        Assert.Equal(HttpStatusCode.OK, retried.StatusCode);
        using var retriedBody = await StudioPublishTests.ReadAsync(retried);
        Assert.Equal("fixing", retriedBody.RootElement.GetProperty("state").GetString());
        Assert.Equal($"fixing|{draft}|2", await StringAsync(connectionString, $"SELECT state || '|' || draft_id || '|' || engine_revision FROM axis.authoring_requests WHERE id = '{id}'"));
        using var read = await StudioPublishTests.GetJsonAsync(author, $"{Url}/{id}", Host);
        var steps = read.RootElement.GetProperty("steps");
        Assert.Equal(1, steps.GetArrayLength());
        Assert.Equal("retry", steps[0].GetProperty("kind").GetString());
        Assert.Equal(JsonValueKind.Null, steps[0].GetProperty("summary").ValueKind);

        // The request is no longer ready, so a second retry is a 409.
        using var again = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/retry", Host);
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
    }

    [Fact]
    public async Task Sending_approving_and_dropping_each_write_one_audit_record_with_the_author_the_application_and_the_request()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("authoring_requests_audit", CancellationToken);
        await using var factory = NewFactory(folder.Path, connectionString, await engine.BaseAddressAsync());
        using var author = factory.CreateClient().SignedInAs("author");

        var approved = await SendRequestAsync(author);
        var dropped = await SendRequestAsync(author);

        // A request in planning cannot be approved, and nothing is written for the refusal.
        using var early = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{approved}/approve", Host);
        Assert.Equal(HttpStatusCode.Conflict, early.StatusCode);
        using var earlyChange = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{approved}/change-plan", Host, """{ "comment": "x" }""");
        Assert.Equal(HttpStatusCode.Conflict, earlyChange.StatusCode);
        Assert.Equal(0L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestApproved));

        await SetStateAsync(connectionString, approved, "awaitingApproval");
        using var approve = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{approved}/approve", Host);
        Assert.Equal(HttpStatusCode.OK, approve.StatusCode);
        using var approveBody = await StudioPublishTests.ReadAsync(approve);
        Assert.Equal("working", approveBody.RootElement.GetProperty("state").GetString());
        Assert.NotEqual(JsonValueKind.Null, approveBody.RootElement.GetProperty("approvedAt").ValueKind);

        using var drop = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{dropped}/drop", Host);
        Assert.Equal(HttpStatusCode.OK, drop.StatusCode);
        using var dropBody = await StudioPublishTests.ReadAsync(drop);
        Assert.Equal("dropped", dropBody.RootElement.GetProperty("state").GetString());
        Assert.NotEqual(JsonValueKind.Null, dropBody.RootElement.GetProperty("finishedAt").ValueKind);

        // A dropped request cannot be dropped again, approved or changed.
        using var again = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{dropped}/drop", Host);
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);

        foreach (var (action, id) in new[] { (AuditActions.AuthoringRequestSent, approved), (AuditActions.AuthoringRequestSent, dropped), (AuditActions.AuthoringRequestApproved, approved), (AuditActions.AuthoringRequestDropped, dropped) })
        {
            var matching = await ScalarAsync(
                connectionString,
                $"""
                SELECT count(*) FROM axis.audit_records a JOIN axis.authoring_requests r ON r.application_id = a.application_id
                WHERE a.action = '{action}' AND a.actor = 'author' AND a.details->>'requestId' = '{id}' AND r.id = '{id}'
                  AND a.entity_id IS NULL AND a.record_id IS NULL AND a.process_instance_id IS NULL
                """);
            Assert.Equal(1L, matching);
        }

        Assert.Equal(1L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestApproved));
        Assert.Equal(1L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestDropped));
        Assert.Equal(2L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestSent));
    }

    [Fact]
    public async Task The_list_is_newest_first_and_the_body_and_the_ids_are_checked()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("authoring_requests_list", CancellationToken);
        await using var factory = NewFactory(folder.Path, connectionString, await engine.BaseAddressAsync());
        using var author = factory.CreateClient().SignedInAs("author");

        var first = await SendRequestAsync(author);
        var second = await SendRequestAsync(author);
        using var list = await StudioPublishTests.GetJsonAsync(author, Url, Host);
        Assert.Equal([second, first], list.RootElement.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("id").GetString()).ToArray());

        foreach (var body in new[]
        {
            "{}",
            """{ "text": "   " }""",
            """{ "text": 5 }""",
            $$"""{ "text": "{{new string('x', 4001)}}" }""",
            """{ "text": "x", "autoAccept": "yes" }""",
            """{ "text": "x", "other": 1 }""",
            "[]",
            "not json",
        })
        {
            using var response = await StudioPublishTests.SendAsync(author, HttpMethod.Post, Url, Host, body);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }

        using var wrongType = await StudioPublishTests.SendAsync(author, HttpMethod.Post, Url, Host, Text, "text/plain");
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, wrongType.StatusCode);
        using var limit = await StudioPublishTests.SendAsync(author, HttpMethod.Post, Url, Host, $$"""{ "text": "{{new string('x', 4000)}}" }""");
        Assert.Equal(HttpStatusCode.Accepted, limit.StatusCode);
        using var unknown = await StudioPublishTests.SendAsync(author, HttpMethod.Post, "/api/studio/apps/NoSuchApplication/authoring-requests", Host, Text);
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
        Assert.Equal(3L, await CountRequestsAsync(connectionString));

        await SetStateAsync(connectionString, first, "awaitingApproval");
        foreach (var body in new[] { null, "{}", """{ "comment": "" }""", """{ "comment": 1 }""", $$"""{ "comment": "{{new string('x', 2001)}}" }""", """{ "comment": "x", "other": 1 }""" })
        {
            using var response = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{first}/change-plan", Host, body);
            Assert.Equal(body is null ? HttpStatusCode.UnsupportedMediaType : HttpStatusCode.BadRequest, response.StatusCode);
        }

        using var plainBody = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{first}/change-plan", Host, """{ "comment": "x" }""", "text/plain");
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, plainBody.StatusCode);
        Assert.Equal(0L, await ScalarAsync(connectionString, "SELECT count(*) FROM axis.authoring_request_steps"));

        foreach (var id in new[] { "not-a-guid", Guid.NewGuid().ToString("D") })
        {
            using var read = await StudioPublishTests.SendAsync(author, HttpMethod.Get, $"{Url}/{id}", Host);
            Assert.Equal(HttpStatusCode.NotFound, read.StatusCode);
            using var drop = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/drop", Host);
            Assert.Equal(HttpStatusCode.NotFound, drop.StatusCode);
        }
    }

    [Fact]
    public async Task The_list_pages_sorts_searches_and_filters_and_answers_400_for_a_bad_parameter()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("authoring_requests_query", CancellationToken);
        await using var factory = NewFactory(folder.Path, connectionString, await engine.BaseAddressAsync());
        using var author = factory.CreateClient().SignedInAs("author");

        var ready = await SendRequestAsync(author);
        var planning = await SendRequestAsync(author);
        var fixing = await SendRequestAsync(author);
        await SetStateAsync(connectionString, ready, "ready");
        await SetStateAsync(connectionString, fixing, "fixing");
        await PostgreSqlServer.AdminScalarAsync(connectionString, $"UPDATE axis.authoring_requests SET title = 'Cost centre report' WHERE id = '{ready}'", CancellationToken);

        static string[] Ids(JsonDocument document) =>
            document.RootElement.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("id").GetString()!).ToArray();

        // Newest first, and a page holds the rows of its page size and the number that matched in all.
        using (var first = await StudioPublishTests.GetJsonAsync(author, $"{Url}?pageSize=2", Host))
        {
            Assert.Equal(new[] { fixing, planning }, Ids(first));
            Assert.Equal(1, first.RootElement.GetProperty("page").GetInt32());
            Assert.Equal(2, first.RootElement.GetProperty("pageSize").GetInt32());
            Assert.Equal(3L, first.RootElement.GetProperty("totalCount").GetInt64());
        }

        using (var second = await StudioPublishTests.GetJsonAsync(author, $"{Url}?pageSize=2&page=2", Host))
        {
            Assert.Equal(new[] { ready }, Ids(second));
        }

        // A state sorts in the order a request goes through its states, and a minus sign reverses it.
        using (var ascending = await StudioPublishTests.GetJsonAsync(author, $"{Url}?sort=state", Host))
        {
            Assert.Equal(new[] { planning, fixing, ready }, Ids(ascending));
        }

        using (var descending = await StudioPublishTests.GetJsonAsync(author, $"{Url}?sort=-state", Host))
        {
            Assert.Equal(new[] { ready, fixing, planning }, Ids(descending));
        }

        // A search looks in a title, and in the words of the text that every request has.
        using (var byTitle = await StudioPublishTests.GetJsonAsync(author, $"{Url}?search=report", Host))
        {
            Assert.Equal(new[] { ready }, Ids(byTitle));
        }

        using (var byWords = await StudioPublishTests.GetJsonAsync(author, $"{Url}?search=purchase", Host))
        {
            Assert.Equal(3L, byWords.RootElement.GetProperty("totalCount").GetInt64());
        }

        // A fixing request is working, so a filter on working finds it.
        var working = Uri.EscapeDataString("""{"all":[{"field":"state","op":"eq","value":"working"}]}""");
        using (var filtered = await StudioPublishTests.GetJsonAsync(author, $"{Url}?filter={working}", Host))
        {
            Assert.Equal(new[] { fixing }, Ids(filtered));
        }

        foreach (var query in new[] { "?sort=nope", "?filter=notjson", "?pageSize=0" })
        {
            using var refused = await StudioPublishTests.SendAsync(author, HttpMethod.Get, $"{Url}{query}", Host);
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        }
    }

    [Fact]
    public async Task The_list_filters_by_blocked_and_noChange_sorts_blocked_first_and_answers_400_for_split()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("authoring_requests_states", CancellationToken);
        await using var factory = NewFactory(folder.Path, connectionString, await engine.BaseAddressAsync());
        using var author = factory.CreateClient().SignedInAs("author");

        var dropped = await SendRequestAsync(author);
        var noChange = await SendRequestAsync(author);
        var planning = await SendRequestAsync(author);
        var accepted = await SendRequestAsync(author);
        var blocked = await SendRequestAsync(author);
        await SetStateAsync(connectionString, dropped, "dropped");
        await SetStateAsync(connectionString, noChange, "noChange");
        await SetStateAsync(connectionString, accepted, "accepted");
        await SetStateAsync(connectionString, blocked, "blocked");

        static string[] Ids(JsonDocument document) =>
            document.RootElement.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("id").GetString()!).ToArray();

        foreach (var (state, id) in new[] { ("blocked", blocked), ("noChange", noChange) })
        {
            var filter = Uri.EscapeDataString($$"""{"all":[{"field":"state","op":"eq","value":"{{state}}"}]}""");
            using var filtered = await StudioPublishTests.GetJsonAsync(author, $"{Url}?filter={filter}", Host);
            Assert.Equal(new[] { id }, Ids(filtered));
        }

        // The states sort in the order a request goes through them: blocked first, then planning, accepted, noChange, dropped.
        using (var ascending = await StudioPublishTests.GetJsonAsync(author, $"{Url}?sort=state", Host))
        {
            Assert.Equal(new[] { blocked, planning, accepted, noChange, dropped }, Ids(ascending));
        }

        // No request is stored as split, so a filter on it is as unknown as any other name.
        foreach (var state in new[] { "split", "nope" })
        {
            var unknown = Uri.EscapeDataString($$"""{"all":[{"field":"state","op":"eq","value":"{{state}}"}]}""");
            using var refused = await StudioPublishTests.SendAsync(author, HttpMethod.Get, $"{Url}?filter={unknown}", Host);
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        }
    }

    [Fact]
    public async Task A_stored_refresh_token_is_encrypted_never_answered_and_erased_by_a_drop()
    {
        const string token = "refresh-token-of-the-author-7f3a9c";
        var key = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("authoring_requests_token", CancellationToken);
        await using var factory = NewFactory(folder.Path, connectionString, await engine.BaseAddressAsync(), key);
        using var author = factory.CreateClient().SignedInAs("author");
        using var employee = factory.CreateClient().SignedInAs("employee");
        var id = await SendRequestAsync(author);
        await SetStateAsync(connectionString, id, "awaitingApproval");
        var requestId = Guid.Parse(id);

        // The send already stored the token of the exchange, encrypted for this tenant and this request.
        var sentToken = (byte[]?)await PostgreSqlServer.AdminScalarAsync(
            connectionString, $"SELECT refresh_token FROM axis.authoring_requests WHERE id = '{id}'", CancellationToken);
        Assert.NotNull(sentToken);
        Assert.True(sentToken.AsSpan().IndexOf(Encoding.UTF8.GetBytes(StubToken)) < 0);
        var sentKeys = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Tenants:a:DataKeys:1"] = key }).Build();
        Assert.Equal(
            StubToken,
            await new SensitiveValues(new TenantKeys(new ConfigurationTenantKeySource(sentKeys)))
                .DecryptTextAsync(AuthoringRequestTokens.Scope("a", requestId), AuthoringRequestTokens.FieldName, sentToken, CancellationToken));

        await using (var connection = new NpgsqlConnection(PostgreSqlServer.RuntimeConnectionString(connectionString)))
        {
            await connection.OpenAsync(CancellationToken);
            Assert.True(await AuthoringRequestTokens.StoreAsync(
                connection, null, factory.Services.GetRequiredService<SensitiveValues>(), "a", requestId, token, CancellationToken));
        }

        // The column holds ciphertext, which only the tenant's data key opens, for this tenant and this request.
        var stored = (byte[]?)await PostgreSqlServer.AdminScalarAsync(
            connectionString, $"SELECT refresh_token FROM axis.authoring_requests WHERE id = '{id}'", CancellationToken);
        Assert.NotNull(stored);
        var plain = Encoding.UTF8.GetBytes(token);
        Assert.NotEqual(plain, stored);
        Assert.True(stored.AsSpan().IndexOf(plain) < 0);
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Tenants:a:DataKeys:1"] = key }).Build();
        var values = new SensitiveValues(new TenantKeys(new ConfigurationTenantKeySource(configuration)));
        Assert.Equal(token, await values.DecryptTextAsync(AuthoringRequestTokens.Scope("a", requestId), AuthoringRequestTokens.FieldName, stored, CancellationToken));

        // No answer carries the token, for the author or for another author.
        foreach (var client in new[] { author, employee })
        {
            foreach (var path in new[] { Url, $"{Url}/{id}" })
            {
                using var response = await StudioPublishTests.SendAsync(client, HttpMethod.Get, path, Host);
                Assert.Equal(HttpStatusCode.OK, response.StatusCode);
                var body = await response.Content.ReadAsStringAsync(CancellationToken);
                Assert.DoesNotContain("refreshToken", body, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("refresh_token", body, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain(token, body, StringComparison.Ordinal);
            }
        }

        // The drop erases the token, and a dropped request takes no new one.
        using var dropped = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/drop", Host);
        Assert.Equal(HttpStatusCode.OK, dropped.StatusCode);
        Assert.Equal(true, await PostgreSqlServer.AdminScalarAsync(
            connectionString, $"SELECT refresh_token IS NULL FROM axis.authoring_requests WHERE id = '{id}'", CancellationToken));
        await using (var connection = new NpgsqlConnection(PostgreSqlServer.RuntimeConnectionString(connectionString)))
        {
            await connection.OpenAsync(CancellationToken);
            Assert.False(await AuthoringRequestTokens.StoreAsync(
                connection, null, factory.Services.GetRequiredService<SensitiveValues>(), "a", requestId, token, CancellationToken));
        }

        Assert.Equal(true, await PostgreSqlServer.AdminScalarAsync(
            connectionString, $"SELECT refresh_token IS NULL FROM axis.authoring_requests WHERE id = '{id}'", CancellationToken));
    }

    [Fact]
    public async Task A_send_on_a_fapi2_tenant_answers_409_and_writes_no_request_and_no_audit_record()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("authoring_requests_fapi2", CancellationToken);
        await using var factory = StudioPublishTests.NewFactory(folder.Path, [("a", Host, connectionString)]).WithWebHostBuilder(builder =>
        {
            using var clientKey = ECDsa.Create(ECCurve.NamedCurves.nistP256);
            builder.UseSetting("Tenants:a:Oidc:Authority", "https://127.0.0.1:1/realms/axis");
            builder.UseSetting("Tenants:a:Oidc:ClientId", "axis");
            builder.UseSetting("Tenants:a:Oidc:ClientSecret", null);
            builder.UseSetting("Tenants:a:Oidc:Profile", "fapi2");
            builder.UseSetting("Tenants:a:Oidc:ClientKey", clientKey.ExportPkcs8PrivateKeyPem());
            builder.UseSetting("Tenants:a:Oidc:ClientKeyId", "key-1");
        });
        using var author = factory.CreateClient().SignedInAs("author");

        using var refused = await StudioPublishTests.SendAsync(author, HttpMethod.Post, Url, Host, Text);

        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Equal(0L, await CountRequestsAsync(connectionString));
        Assert.Equal(0L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestSent));
    }

    [Fact]
    public async Task With_the_tenants_AI_authoring_off_a_send_answers_403_and_stores_nothing_while_the_list_stays_open()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("authoring_requests_ai_off", CancellationToken);
        await using var factory = NewCellFactory(folder.Path, connectionString, await engine.BaseAddressAsync())
            .WithWebHostBuilder(builder => builder.ConfigureTestServices(
                services => ChangedTenantCatalog.Change(services, entry => entry with { AiAuthoring = false })));
        using var author = factory.CreateClient().SignedInAs("author");

        using var refused = await StudioPublishTests.SendAsync(author, HttpMethod.Post, Url, Host, Text);

        using var problem = await ProblemAssert.HasTypeAsync(refused, ProblemTypes.NoGrant, CancellationToken);
        Assert.Equal(0L, await CountRequestsAsync(connectionString));
        Assert.Equal(0L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestSent));
        using var list = await StudioPublishTests.SendAsync(author, HttpMethod.Get, Url, Host);
        Assert.Equal(HttpStatusCode.OK, list.StatusCode);
    }

    private static WebApplicationFactory<Program> NewCellFactory(string folder, string connectionString, Uri engineUrl) =>
        NewFactory(folder, connectionString, engineUrl).WithWebHostBuilder(builder =>
        {
            // The tenant has a leftover authoringRequests row of 0, which counts for nothing, as Axis counts no requests.
            builder.InCell(1L << 40);
            builder.ConfigureTestServices(services => ChangedTenantCatalog.Change(
                services, entry => entry with { Quotas = new Dictionary<string, long?> { ["authoringRequests"] = 0 } }));
        });

    // A server whose exchange is the stub, whose tenant has a data key so the stored token can be encrypted, and whose engine is at the given address, which a send steps.
    internal static WebApplicationFactory<Program> NewFactory(string folder, string connectionString, Uri engineUrl, string? dataKey = null) =>
        StudioPublishTests.NewFactory(folder, [("a", Host, connectionString)]).WithWebHostBuilder(builder =>
        {
            builder.UseSetting("Ai:EngineUrl", engineUrl.ToString());
            builder.UseSetting("Tenants:a:DataKeys:1", dataKey ?? _dataKey);
            builder.ConfigureTestServices(services => services.AddSingleton<IAuthorTokenExchange>(new StubExchange()));
        });

    private static async Task<string> SendRequestAsync(HttpClient client)
    {
        using var response = await StudioPublishTests.SendAsync(client, HttpMethod.Post, Url, Host, Text);
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        using var body = await StudioPublishTests.ReadAsync(response);
        return body.RootElement.GetProperty("id").GetString()!;
    }

    // Plays the agent host, which nothing else moves out of planning yet. An open request gets the engine's document, as the move of an open request writes it, so the
    // change routes run on the engine. A request that ended, or one that is blocked, has no engine document yet, and only the list tests read it, so they get the state and nothing else.
    private static async Task SetStateAsync(
        string connectionString, string id, string state, Guid? draft = null, int round = 0, Action<JsonObject>? shape = null, int acceptConflicts = 0)
    {
        if (state is not ("accepted" or "dropped" or "failed" or "noChange" or "blocked"))
        {
            await AuthoringRequestEngineRouteTests.StoreDocumentAsync(connectionString, id, state, draft, round, acceptConflicts, shape);
            return;
        }

        await PostgreSqlServer.AdminScalarAsync(connectionString, $"UPDATE axis.authoring_requests SET state = '{state}' WHERE id = '{id}' RETURNING 1", CancellationToken);
    }

    private static async Task<string?> StateAsync(string connectionString, string id) =>
        (string?)await PostgreSqlServer.AdminScalarAsync(connectionString, $"SELECT state FROM axis.authoring_requests WHERE id = '{id}'", CancellationToken);

    private static Task<long> CountRequestsAsync(string connectionString) =>
        ScalarAsync(connectionString, "SELECT count(*) FROM axis.authoring_requests");

    private static Task<long> CountAuditAsync(string connectionString, string action) =>
        ScalarAsync(connectionString, $"SELECT count(*) FROM axis.audit_records WHERE action = '{action}'");

    private static Task<long> CountPublishRequestsAsync(string connectionString) =>
        ScalarAsync(connectionString, "SELECT count(*) FROM axis.publish_requests");

    private static async Task<string?> StringAsync(string connectionString, string sql) =>
        (string?)await PostgreSqlServer.AdminScalarAsync(connectionString, sql, CancellationToken);

    private static async Task<long> ScalarAsync(string connectionString, string sql) =>
        (long)(await PostgreSqlServer.AdminScalarAsync(connectionString, sql, CancellationToken))!;

    private sealed class StubExchange : IAuthorTokenExchange
    {
        public Task<AuthorTokenExchangeResult> ExchangeAsync(HttpContext httpContext, CancellationToken cancellationToken) =>
            Task.FromResult(new AuthorTokenExchangeResult(AuthorTokenOutcome.Exchanged, StubToken));
    }
}
