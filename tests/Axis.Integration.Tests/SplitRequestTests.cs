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
using Microsoft.AspNetCore.Builder;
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
/// <c>parts</c> in plan order and a part's <c>partOf</c>, <c>blockedBy</c> and <c>blocking</c>, which the split plan fixes, and a caller without the author role gets 403. The agent host's
/// turn then tells the engine which parts ended, whichever way they ended: a part that waited for them leaves <c>blocked</c> and plans, and the split request records each end once and
/// reads <c>accepted</c>, <c>noChange</c> or <c>dropped</c> once every part ended, see <c>docs/reference/authoring-request-engine.md#events</c>.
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
        // The first part was accepted and the second failed, as the publisher and a stopped turn store them. A failed part has not ended for its split request.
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
    public async Task A_turn_after_the_first_part_was_accepted_moves_the_part_that_needs_only_it_to_planning_and_leaves_the_third_blocked_and_the_split_request_working()
    {
        using var client = await _realm.SignInAsync();
        var (id, parts) = await ApproveSplitAsync(client);
        await EndPartAsync(parts[0], "accepted");
        // The second part's claim is held, so the turn's sweep leaves its plan session pending and the test sees the state that the catch-up wrote.
        await ScalarAsync($"UPDATE axis.authoring_requests SET claimed_by = 'someone', claimed_until = now() + interval '1 hour' WHERE id = '{parts[1]}'");
        var script = new ScriptedModelAdapter([Plan("Ask for a cost centre on the purchase form.", title: "Purchase form")]);
        await using var host = BuildSplitAgent(script);

        await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>());

        Assert.Equal("accepted,planning,blocked", await StatesAsync(id));
        Assert.Equal("planning|runAgent:plan|", await ScalarAsync($"SELECT (engine_state->>'state') || '|' || (engine_state->'pending'->0->>'kind') || ':' || (engine_state->'pending'->0->>'stage') || '|' || coalesce(engine_state->'pending'->0->>'started', '') FROM axis.authoring_requests WHERE id = '{parts[1]}'"));
        Assert.Empty(await BlockersAsync(parts[1]));
        Assert.Equal([parts[1]], await BlockersAsync(parts[2]));
        Assert.Empty(script.Calls);
        Assert.Equal("working|split|", await ScalarAsync($"SELECT state || '|' || (engine_state->>'state') || '|' || coalesce(finished_at::text, '') FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("accepted", await ScalarAsync($"SELECT p->>'state' FROM axis.authoring_requests, jsonb_array_elements(engine_state->'parts') p WHERE id = '{id}' AND p->>'item' = '{parts[0]}'"));

        // Once its claim is free, the next turn carries out the part's plan session, which is the engine's own next action for it.
        await ScalarAsync($"UPDATE axis.authoring_requests SET claimed_by = NULL, claimed_until = NULL WHERE id = '{parts[1]}'");
        await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>());

        Assert.Equal("accepted,awaitingApproval,blocked", await StatesAsync(id));
        Assert.Equal("1", await ScalarAsync($"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{parts[1]}' AND kind = 'plan'"));
        Assert.Equal([parts[1]], await BlockersAsync(parts[2]));
    }

    [Fact]
    public async Task A_turn_gives_a_part_that_needs_two_ended_parts_both_blockerClosed_and_the_start_in_one_commit_and_a_dropped_part_unblocks_too()
    {
        using var client = await _realm.SignInAsync();
        var (id, parts) = await ApproveSplitAsync(client);
        await EndPartAsync(parts[0], "accepted");
        await EndPartAsync(parts[1], "dropped");
        await ScalarAsync($"UPDATE axis.authoring_requests SET claimed_by = 'someone', claimed_until = now() + interval '1 hour' WHERE id = '{parts[2]}'");
        var before = await RevisionAsync(parts[2]);
        await using var host = BuildSplitAgent(new ScriptedModelAdapter([]));

        await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>());

        Assert.Equal("accepted,dropped,planning", await StatesAsync(id));
        Assert.Empty(await BlockersAsync(parts[2]));
        Assert.Equal("planning|runAgent:plan", await ScalarAsync($"SELECT (engine_state->>'state') || '|' || (engine_state->'pending'->0->>'kind') || ':' || (engine_state->'pending'->0->>'stage') FROM axis.authoring_requests WHERE id = '{parts[2]}'"));
        Assert.Equal(before + 1, await RevisionAsync(parts[2]));
        Assert.Equal("working", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    [Fact]
    public async Task A_split_request_whose_parts_all_ended_is_accepted_when_one_was_accepted_with_its_end_time_and_a_later_turn_sends_nothing()
    {
        using var client = await _realm.SignInAsync();
        var (id, parts) = await ApproveSplitAsync(client);
        await EndPartAsync(parts[0], "accepted");
        await DropAsync(client, id);
        await using var host = BuildSplitAgent(new ScriptedModelAdapter([]));

        await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>());

        Assert.Equal("accepted,dropped,dropped", await StatesAsync(id));
        await AssertEndedAsync(id, "accepted");
        Assert.Equal("3", await ScalarAsync($"SELECT count(*) FROM axis.authoring_requests s, jsonb_array_elements(s.engine_state->'parts') p WHERE s.id = '{id}' AND p->>'state' IS NOT NULL"));
        var settled = await HeldAsync(id);

        await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>());

        Assert.Equal(settled, await HeldAsync(id));
    }

    [Fact]
    public async Task A_split_request_whose_parts_all_ended_is_no_change_when_none_was_accepted_and_one_needed_no_change()
    {
        using var client = await _realm.SignInAsync();
        var (id, parts) = await ApproveSplitAsync(client);
        await EndPartAsync(parts[0], "noChange");
        await DropAsync(client, id);
        await using var host = BuildSplitAgent(new ScriptedModelAdapter([]));

        await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>());

        Assert.Equal("noChange,dropped,dropped", await StatesAsync(id));
        await AssertEndedAsync(id, "noChange");
    }

    [Fact]
    public async Task A_split_request_whose_parts_all_ended_is_dropped_when_none_was_accepted_and_none_needed_no_change()
    {
        using var client = await _realm.SignInAsync();
        var (id, _) = await ApproveSplitAsync(client);
        await DropAsync(client, id);
        await using var host = BuildSplitAgent(new ScriptedModelAdapter([]));

        await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>());

        Assert.Equal("dropped,dropped,dropped", await StatesAsync(id));
        await AssertEndedAsync(id, "dropped");
    }

    [Fact]
    public async Task A_split_request_stays_working_while_a_part_has_failed_because_its_author_can_still_drop_it()
    {
        using var client = await _realm.SignInAsync();
        var (id, parts) = await ApproveSplitAsync(client);
        await EndPartAsync(parts[0], "accepted");
        await ScalarAsync($"UPDATE axis.authoring_requests SET state = 'failed' WHERE id = '{parts[1]}'");
        await ScalarAsync($"UPDATE axis.authoring_requests SET state = 'dropped', finished_at = now() WHERE id = '{parts[2]}'");
        await using var host = BuildSplitAgent(new ScriptedModelAdapter([]));

        await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>());

        Assert.Equal("working|", await ScalarAsync($"SELECT state || '|' || coalesce(finished_at::text, '') FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("2", await ScalarAsync($"SELECT count(*) FROM axis.authoring_requests s, jsonb_array_elements(s.engine_state->'parts') p WHERE s.id = '{id}' AND p->>'state' IS NOT NULL"));

        // The author drops the failed part, and the next turn ends the split request.
        await ScalarAsync($"UPDATE axis.authoring_requests SET state = 'dropped', finished_at = now() WHERE id = '{parts[1]}'");
        await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>());

        await AssertEndedAsync(id, "accepted");
    }

    [Fact]
    public async Task A_turn_sends_the_end_of_a_part_once_and_raises_the_split_requests_revision_by_exactly_one()
    {
        using var client = await _realm.SignInAsync();
        var (id, parts) = await ApproveSplitAsync(client);
        await using var host = BuildSplitAgent(new ScriptedModelAdapter([]));
        // The approval leaves the split request's document with a pending cancel of its plan's notice, which the first turn carries out. A turn settles it before the part ends,
        // with the first part's claim held, so that its plan session does not run.
        await ScalarAsync($"UPDATE axis.authoring_requests SET claimed_by = 'someone', claimed_until = now() + interval '1 hour' WHERE id = '{parts[0]}'");
        await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>());
        await EndPartAsync(parts[0], "accepted");
        await ScalarAsync($"UPDATE axis.authoring_requests SET claimed_by = 'someone', claimed_until = now() + interval '1 hour' WHERE id = '{parts[1]}'");
        var before = await RevisionAsync(id);
        var partBefore = await RevisionAsync(parts[1]);

        await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>());
        await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>());

        Assert.Equal(before + 1, await RevisionAsync(id));
        Assert.Equal(partBefore + 1, await RevisionAsync(parts[1]));
        var recorded = JsonNode.Parse(await ScalarAsync($"SELECT engine_state->>'recentEvents' FROM axis.authoring_requests WHERE id = '{id}'"))!.AsArray();
        Assert.Single(recorded, entry => entry!.GetValue<string>() == $"partEnded-{parts[0]}");
        Assert.Equal("accepted", await ScalarAsync($"SELECT p->>'state' FROM axis.authoring_requests, jsonb_array_elements(engine_state->'parts') p WHERE id = '{id}' AND p->>'item' = '{parts[0]}'"));
    }

    [Fact]
    public async Task The_settle_of_accepted_requests_leaves_out_a_split_request_that_has_parts()
    {
        using var client = await _realm.SignInAsync();
        var (id, parts) = await ApproveSplitAsync(client);
        await using var host = BuildSplitAgent(new ScriptedModelAdapter([]));
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        await ScalarAsync($"UPDATE axis.authoring_requests SET state = 'accepted' WHERE id = '{id}'");
        await EndPartAsync(parts[0], "accepted");

        var listed = (await store.ListAcceptedOnEngineAsync(Tenant, CancellationToken)).Select(request => request.Id).ToList();

        // The accepted part is settled, the split request that is accepted while its document is still split is not.
        Assert.Contains(Guid.Parse(parts[0]), listed);
        Assert.DoesNotContain(id, listed);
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

    private WebApplication BuildSplitAgent(ScriptedModelAdapter script) =>
        BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });

    // Approves the split plan of a new request and answers the split request's id and the ids of its three parts in plan order.
    private async Task<(Guid Id, string[] Parts)> ApproveSplitAsync(HttpClient client)
    {
        var id = await PlanSplitAsync(client);
        using var approved = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", Host);
        Assert.Equal(HttpStatusCode.OK, approved.StatusCode);
        return (id, (await ScalarAsync($"SELECT string_agg(id::text, ',' ORDER BY part_number) FROM axis.authoring_requests WHERE part_of = '{id}'")).Split(','));
    }

    // Ends a part as the publisher's accept does, with its state, end time and no token, and leaves its document as it is.
    private Task<string> EndPartAsync(string part, string state) =>
        ScalarAsync($"UPDATE axis.authoring_requests SET state = '{state}', finished_at = now(), refresh_token = NULL WHERE id = '{part}'");

    private static async Task DropAsync(HttpClient client, Guid id)
    {
        using var dropped = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/drop", Host);
        Assert.Equal(HttpStatusCode.OK, dropped.StatusCode);
    }

    private Task<string> StatesAsync(Guid id) =>
        ScalarAsync($"SELECT string_agg(state, ',' ORDER BY part_number) FROM axis.authoring_requests WHERE part_of = '{id}'");

    private async Task<long> RevisionAsync(object id) => long.Parse(await ScalarAsync($"SELECT engine_revision FROM axis.authoring_requests WHERE id = '{id}'"), CultureInfo.InvariantCulture);

    // The split request ended in the state, with its end time, and no request is stored as split.
    private async Task AssertEndedAsync(Guid id, string state)
    {
        Assert.Equal($"{state}|true|true", await ScalarAsync($"SELECT state || '|' || (finished_at IS NOT NULL) || '|' || (refresh_token IS NULL) FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("0", await ScalarAsync("SELECT count(*) FROM axis.authoring_requests WHERE state = 'split'"));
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
