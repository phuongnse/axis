using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Data.Audit;
using Axis.Data.Storage;
using Axis.Hosting.Problems;
using Axis.Hosting.Tests;
using Axis.Server.Studio;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using static Axis.Integration.Tests.AgentPlanningTests;
using static Axis.Integration.Tests.AuthoringRealm;

namespace Axis.Integration.Tests;

/// <summary>
/// The approve route on a plan that the engine reads as too large, and the drop route on a request that has parts, see <c>docs/reference/authoring-requests.md#routes</c>. The plan is a
/// real plan session on the real engine with a scripted model, whose <c>propose_plan</c> has three parts: the second needs the first and the third needs both. The approval carries
/// out the engine's <c>createParts</c>, see <c>docs/reference/authoring-request-engine.md#actions</c>: each part is a request row with its own token, the first starts planning and the
/// other two are <c>blocked</c>, the split request is <c>working</c> with no token, and all of it is written by one transaction. A refused token exchange answers 401 and a person who
/// is not the author answers 403, and neither writes a part. The drop of the split request drops each part that has not ended. The read route answers a split request's
/// <c>parts</c> in plan order and a part's <c>partOf</c>, <c>blockedBy</c> and <c>blocking</c>, which the split plan fixes, and a caller without the author role gets 403.
/// </summary>
public sealed class SplitRequestTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    private readonly AuthoringRealm _realm = new(keycloak, database, engine);
    private Uri _engineAddress = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Approving_a_split_plan_creates_its_parts_in_the_commit_of_the_approval_with_a_token_each_and_the_split_request_working_with_none()
    {
        using var client = await _realm.SignInAsync();
        var id = await PlanSplitAsync(client);
        Assert.Equal("awaitingApproval", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("true", await ScalarAsync($"SELECT (refresh_token IS NOT NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));

        using var approved = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", Host);

        Assert.Equal(HttpStatusCode.OK, approved.StatusCode);
        using var body = await StudioPublishTests.ReadAsync(approved);
        Assert.Equal("working", body.RootElement.GetProperty("state").GetString());

        // The split request reads working with its approval and no token, and its document is the engine's split, which lists the three parts.
        Assert.Equal("working|split|true|true", await ScalarAsync($"SELECT state || '|' || (engine_state->>'state') || '|' || (approved_at IS NOT NULL) || '|' || (refresh_token IS NULL) FROM axis.authoring_requests WHERE id = '{id}'"));
        var partIds = (await ScalarAsync($"SELECT string_agg(id::text, ',' ORDER BY part_number) FROM axis.authoring_requests WHERE part_of = '{id}'")).Split(',');
        Assert.Equal(3, partIds.Length);
        Assert.Equal(
            partIds,
            (await ScalarAsync($"SELECT string_agg(p->>'item', ',' ORDER BY ordinality) FROM axis.authoring_requests, jsonb_array_elements(engine_state->'parts') WITH ORDINALITY AS t(p, ordinality) WHERE id = '{id}'")).Split(','));

        // Each part has the part's words and title, and the split request's author, application and auto-accept, in the place of the plan.
        Assert.Equal(
            "1|Add a cost centre to the application.|Cost centres;2|Ask for a cost centre on the purchase form.|Purchase form;3|Report spend by cost centre.|Spend report",
            await ScalarAsync($"SELECT string_agg(part_number || '|' || text || '|' || title, ';' ORDER BY part_number) FROM axis.authoring_requests WHERE part_of = '{id}'"));
        Assert.Equal(
            "3",
            await ScalarAsync(
                $"""
                SELECT count(*) FROM axis.authoring_requests p JOIN axis.authoring_requests s ON s.id = p.part_of
                WHERE s.id = '{id}' AND p.author = s.author AND p.application_id = s.application_id AND p.application_name = s.application_name
                    AND p.auto_accept = s.auto_accept AND p.client = 'studio' AND p.client_name IS NULL
                """));

        // The first part needs no part and starts planning, with its plan session pending. The others wait in blocked for the parts they need.
        Assert.Equal("planning,blocked,blocked", await ScalarAsync($"SELECT string_agg(state, ',' ORDER BY part_number) FROM axis.authoring_requests WHERE part_of = '{id}'"));
        Assert.Equal("planning|runAgent:plan", await ScalarAsync($"SELECT (engine_state->>'state') || '|' || (engine_state->'pending'->0->>'kind') || ':' || (engine_state->'pending'->0->>'stage') FROM axis.authoring_requests WHERE id = '{partIds[0]}'"));
        Assert.Equal("new|new", await ScalarAsync($"SELECT string_agg(engine_state->>'state', '|' ORDER BY part_number) FROM axis.authoring_requests WHERE part_of = '{id}' AND part_number > 1"));
        Assert.Equal(
            [partIds[0]],
            await BlockersAsync(partIds[1]));
        Assert.Equal([partIds[0], partIds[1]], await BlockersAsync(partIds[2]));

        // The commit of the approval wrote the split request and its parts: no other transaction touched a row.
        Assert.Equal("1", await ScalarAsync($"SELECT count(DISTINCT xmin::text) FROM axis.authoring_requests WHERE id = '{id}' OR part_of = '{id}'"));

        // A part's token is the author's, and no two are the same.
        var tokens = new List<string>();
        foreach (var partId in partIds)
        {
            var stored = (byte[]?)await PostgreSqlServer.AdminScalarAsync(_realm.SchemaConnection, $"SELECT refresh_token FROM axis.authoring_requests WHERE id = '{partId}'", CancellationToken);
            Assert.NotNull(stored);
            tokens.Add(await AuthoringRequestTokens.DecryptAsync(_realm.Values(), Tenant, Guid.Parse(partId), stored, CancellationToken));
        }

        Assert.All(tokens, token => Assert.False(string.IsNullOrEmpty(token)));
        Assert.Equal(3, tokens.Distinct(StringComparer.Ordinal).Count());

        // The author sent one request, so the parts are not counted, and the approval is one audit record.
        await using (var connection = new NpgsqlConnection(PostgreSqlServer.RuntimeConnectionString(_realm.SchemaConnection)))
        {
            await connection.OpenAsync(CancellationToken);
            Assert.Equal(1L, await StudioAuthoringRequestEndpoints.CountMonthAsync(connection, null, CancellationToken));
        }

        Assert.Equal("4", await ScalarAsync("SELECT count(*) FROM axis.authoring_requests"));
        Assert.Equal("1", await ScalarAsync($"SELECT count(*) FROM axis.audit_records WHERE action = '{AuditActions.AuthoringRequestApproved}'"));

        // The tokens do not depend on each other: the realm rotates refresh tokens, and each one still refreshes once the later ones have been used.
        foreach (var token in Enumerable.Reverse(tokens))
        {
            var (status, _) = await _realm.RefreshAsync(token);
            Assert.Equal(HttpStatusCode.OK, status);
        }
    }

    [Fact]
    public async Task A_split_approval_whose_token_exchange_the_realm_refuses_answers_401_and_writes_no_part()
    {
        using var client = await _realm.SignInAsync();
        var id = await PlanSplitAsync(client);
        var before = await HeldAsync(id);
        await _realm.LogOutAuthorAsync();

        using var refused = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", Host);

        Assert.Equal(HttpStatusCode.Unauthorized, refused.StatusCode);
        Assert.Equal("0", await ScalarAsync($"SELECT count(*) FROM axis.authoring_requests WHERE part_of = '{id}'"));
        Assert.Equal("1", await ScalarAsync("SELECT count(*) FROM axis.authoring_requests"));
        Assert.Equal(before, await HeldAsync(id));
        Assert.StartsWith("awaitingApproval|awaitingApproval|", before, StringComparison.Ordinal);
        Assert.Equal("0", await ScalarAsync($"SELECT count(*) FROM axis.audit_records WHERE action = '{AuditActions.AuthoringRequestApproved}'"));
    }

    [Fact]
    public async Task Another_persons_approval_of_a_split_plan_answers_403_and_creates_no_part()
    {
        using var client = await _realm.SignInAsync();
        var id = await PlanSplitAsync(client);
        await ScalarAsync($"UPDATE axis.authoring_requests SET author = 'someone-else' WHERE id = '{id}'");
        var before = await HeldAsync(id);

        using var refused = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", Host);

        using var problem = await ProblemAssert.HasTypeAsync(refused, ProblemTypes.NoGrant, CancellationToken);
        Assert.Equal("0", await ScalarAsync($"SELECT count(*) FROM axis.authoring_requests WHERE part_of = '{id}'"));
        Assert.Equal(before, await HeldAsync(id));
    }

    [Fact]
    public async Task Dropping_a_split_request_drops_each_part_that_has_not_ended_and_leaves_an_accepted_one_and_a_second_drop_answers_409()
    {
        using var client = await _realm.SignInAsync();
        var id = await PlanSplitAsync(client);
        using var approved = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", Host);
        Assert.Equal(HttpStatusCode.OK, approved.StatusCode);
        var partIds = (await ScalarAsync($"SELECT string_agg(id::text, ',' ORDER BY part_number) FROM axis.authoring_requests WHERE part_of = '{id}'")).Split(',');
        // The first part was accepted and the second failed, as a later part of the work stores them. A failed part has not ended for its split request.
        await ScalarAsync($"UPDATE axis.authoring_requests SET state = 'accepted', finished_at = now(), refresh_token = NULL WHERE id = '{partIds[0]}'");
        await ScalarAsync($"UPDATE axis.authoring_requests SET state = 'failed' WHERE id = '{partIds[1]}'");
        var accepted = await HeldAsync(Guid.Parse(partIds[0]));
        var splitDocument = await HeldAsync(id);

        using var dropped = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/drop", Host);

        Assert.Equal(HttpStatusCode.OK, dropped.StatusCode);
        Assert.Equal("accepted,dropped,dropped", await ScalarAsync($"SELECT string_agg(state, ',' ORDER BY part_number) FROM axis.authoring_requests WHERE part_of = '{id}'"));
        Assert.Equal("true,true", await ScalarAsync($"SELECT string_agg((refresh_token IS NULL)::text, ',' ORDER BY part_number) FROM axis.authoring_requests WHERE part_of = '{id}' AND part_number > 1"));
        Assert.Equal("dropped|dropped", await ScalarAsync($"SELECT string_agg(engine_state->>'state', '|' ORDER BY part_number) FROM axis.authoring_requests WHERE part_of = '{id}' AND part_number > 1"));
        Assert.Equal("2", await ScalarAsync($"SELECT count(*) FROM axis.authoring_requests WHERE part_of = '{id}' AND finished_at IS NOT NULL AND part_number > 1"));
        Assert.Equal(accepted, await HeldAsync(Guid.Parse(partIds[0])));
        // The split request's own document is untouched: its end comes from how its parts ended.
        Assert.Equal(splitDocument, await HeldAsync(id));
        Assert.Equal("2", await ScalarAsync($"SELECT count(*) FROM axis.audit_records WHERE action = '{AuditActions.AuthoringRequestDropped}'"));

        using var again = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/drop", Host);

        using var problem = await ProblemAssert.HasTypeAsync(again, ProblemTypes.StateConflict, CancellationToken);
        Assert.Equal("2", await ScalarAsync($"SELECT count(*) FROM axis.audit_records WHERE action = '{AuditActions.AuthoringRequestDropped}'"));
    }

    [Fact]
    public async Task Reading_a_split_request_answers_its_parts_in_plan_order_and_a_part_its_split_request_blockers_and_blocked_parts()
    {
        using var client = await _realm.SignInAsync();
        var id = await PlanSplitAsync(client);
        using var approved = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", Host);
        Assert.Equal(HttpStatusCode.OK, approved.StatusCode);
        var partIds = (await ScalarAsync($"SELECT string_agg(id::text, ',' ORDER BY part_number) FROM axis.authoring_requests WHERE part_of = '{id}'")).Split(',');
        var splitTitle = await ScalarAsync($"SELECT title FROM axis.authoring_requests WHERE id = '{id}'");

        // The split request lists its parts in plan order with their current states, and answers no link.
        using (var split = await StudioPublishTests.GetJsonAsync(client, $"{Url}/{id}", Host))
        {
            var root = split.RootElement;
            Assert.Equal(partIds, LinksOf(root, "parts").Select(link => link.Id));
            Assert.Equal(["Cost centres", "Purchase form", "Spend report"], LinksOf(root, "parts").Select(link => link.Title));
            Assert.Equal(["planning", "blocked", "blocked"], LinksOf(root, "parts").Select(link => link.State));
            Assert.False(root.TryGetProperty("partOf", out _));
            Assert.False(root.TryGetProperty("blockedBy", out _));
            Assert.False(root.TryGetProperty("blocking", out _));
        }

        // The first part blocks the other two, and needs none.
        using (var first = await StudioPublishTests.GetJsonAsync(client, $"{Url}/{partIds[0]}", Host))
        {
            Assert.Empty(LinksOf(first.RootElement, "blockedBy"));
            Assert.Equal([partIds[1], partIds[2]], LinksOf(first.RootElement, "blocking").Select(link => link.Id));
        }

        // The middle part names its split request, the part it needs and the part that needs it, and has no parts of its own.
        using (var middle = await StudioPublishTests.GetJsonAsync(client, $"{Url}/{partIds[1]}", Host))
        {
            AssertMiddlePart(middle.RootElement, id, splitTitle, partIds, "planning");
            Assert.False(middle.RootElement.TryGetProperty("parts", out _));
        }

        // The first part is accepted, as a later part of the work stores it. The links stay, and only the state of the part changes.
        await ScalarAsync($"UPDATE axis.authoring_requests SET state = 'accepted', finished_at = now(), refresh_token = NULL WHERE id = '{partIds[0]}'");
        using (var middle = await StudioPublishTests.GetJsonAsync(client, $"{Url}/{partIds[1]}", Host))
        {
            AssertMiddlePart(middle.RootElement, id, splitTitle, partIds, "accepted");
        }

        using (var split = await StudioPublishTests.GetJsonAsync(client, $"{Url}/{id}", Host))
        {
            Assert.Equal(["accepted", "blocked", "blocked"], LinksOf(split.RootElement, "parts").Select(link => link.State));
        }
    }

    [Fact]
    public async Task Reading_a_part_without_the_author_role_answers_403()
    {
        using var client = await _realm.SignInAsync();
        var id = await PlanSplitAsync(client);
        using var approved = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", Host);
        Assert.Equal(HttpStatusCode.OK, approved.StatusCode);
        var part = await ScalarAsync($"SELECT id::text FROM axis.authoring_requests WHERE part_of = '{id}' AND part_number = 2");
        await _realm.RemoveAuthorRoleAsync();
        using var other = await _realm.SignInAsync(author: false);

        using var refused = await StudioPublishTests.SendAsync(other, HttpMethod.Get, $"{Url}/{part}", Host);

        using var problem = await ProblemAssert.HasTypeAsync(refused, ProblemTypes.NoGrant, CancellationToken);
        // The author's session from before reads it, which is the allowed case.
        using var allowed = await StudioPublishTests.SendAsync(client, HttpMethod.Get, $"{Url}/{part}", Host);
        Assert.Equal(HttpStatusCode.OK, allowed.StatusCode);
    }

    public async ValueTask InitializeAsync()
    {
        _engineAddress = await engine.BaseAddressAsync();
        await _realm.InitializeAsync();
        await EngineTurnRunAgentTests.PrepareTenantDatabaseAsync(_realm.SchemaConnection);
    }

    public async ValueTask DisposeAsync() => await _realm.DisposeAsync();

    // Sends a request and runs its plan session with a model whose plan proposes three parts, so the request waits for its approval with a plan that is too large.
    private async Task<Guid> PlanSplitAsync(HttpClient client)
    {
        var input = PlanInput("Purchases get a cost centre.", "Add a cost centre");
        ((JsonObject)input["plan"]!)["parts"] = new JsonArray(
            new JsonObject { ["title"] = "Cost centres", ["summary"] = "Add a cost centre to the application.", ["needs"] = new JsonArray() },
            new JsonObject { ["title"] = "Purchase form", ["summary"] = "Ask for a cost centre on the purchase form.", ["needs"] = new JsonArray(1) },
            new JsonObject { ["title"] = "Spend report", ["summary"] = "Report spend by cost centre.", ["needs"] = new JsonArray(1, 2) });
        var script = new ScriptedModelAdapter([ToolUse("plan-1", "propose_plan", input.ToJsonString(), 100, 20)]);
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var id = await SendAsync(client);

        await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>());

        Assert.Equal("true", await ScalarAsync($"SELECT (engine_state->'plan'->>'tooLarge') FROM axis.authoring_requests WHERE id = '{id}'"));
        return id;
    }

    private static void AssertMiddlePart(JsonElement root, Guid split, string splitTitle, string[] partIds, string firstState)
    {
        var partOf = root.GetProperty("partOf");
        Assert.Equal(split.ToString("D"), partOf.GetProperty("id").GetString());
        Assert.Equal(splitTitle, partOf.GetProperty("title").GetString());
        Assert.Equal("working", partOf.GetProperty("state").GetString());
        var blockedBy = LinksOf(root, "blockedBy");
        Assert.Equal([(partIds[0], "Cost centres", firstState)], blockedBy.Select(link => (link.Id, link.Title, link.State)));
        Assert.Equal([(partIds[2], "Spend report", "blocked")], LinksOf(root, "blocking").Select(link => (link.Id, link.Title, link.State)));
    }

    private static List<(string Id, string? Title, string State)> LinksOf(JsonElement root, string name) =>
        [.. root.GetProperty(name).EnumerateArray().Select(link => (link.GetProperty("id").GetString()!, link.GetProperty("title").GetString(), link.GetProperty("state").GetString()!))];

    // The ids that a part's document waits for, as the engine's waits for a blocker name them.
    private async Task<string[]> BlockersAsync(string partId) =>
        [.. JsonNode.Parse(await ScalarAsync($"SELECT engine_state->>'waits' FROM axis.authoring_requests WHERE id = '{partId}'"))!.AsArray()
            .OfType<JsonObject>()
            .Where(wait => wait["for"]!.GetValue<string>() == "blocker")
            .Select(wait => wait["on"]!.GetValue<string>())];

    // The request's state, the state of its document, its revision and whether it holds a token and has been approved, as one text.
    private Task<string> HeldAsync(Guid id) =>
        ScalarAsync($"SELECT state || '|' || (engine_state->>'state') || '|' || engine_revision || '|' || (refresh_token IS NOT NULL) || '|' || (approved_at IS NOT NULL) FROM axis.authoring_requests WHERE id = '{id}'");

    private async Task<string> ScalarAsync(string sql) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(_realm.SchemaConnection, sql, CancellationToken), CultureInfo.InvariantCulture) ?? "";
}
