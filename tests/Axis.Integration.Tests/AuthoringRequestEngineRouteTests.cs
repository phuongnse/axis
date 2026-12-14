using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Data.Audit;
using Axis.Data.Engine;
using Axis.Data.Storage;
using Axis.Hosting.Problems;
using Axis.Hosting.Tests;
using Axis.Server.Tests;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Axis.Integration.Tests;

/// <summary>
/// Studio's approve, change-plan, request-changes, answer, retry and drop routes send NexKit's engine events for a request that has a state document, and commit the
/// engine's next document, the derived columns, the step row and the audit record in one transaction, on the pinned engine and real PostgreSQL, see
/// <c>docs/reference/authoring-requests.md#routes</c>. A request without a document answers 409 and nothing is written. The send itself steps the engine and stores a started document, or
/// answers 503 and stores nothing.
/// </summary>
public sealed class AuthoringRequestEngineRouteTests(PostgreSqlFixture database, NexKitEngineFixture engine) : IClassFixture<PostgreSqlFixture>
{
    private const string Host = StudioPublishTests.HostA;

    private const string Url = "/api/studio/apps/PurchaseRequests/authoring-requests";

    private const string Plan =
        """{"summary":"Add a field.","questions":[],"changes":["Add the field."],"decisions":[],"risks":[],"checks":["The form shows it."],"checklist":[],"details":[]}""";

    private const string Comment = """{ "comment": "Also add it to the form." }""";

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Approve_stores_the_engines_document_the_state_the_approval_time_and_the_audit_record_in_one_commit()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_approve", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, connectionString);
        using var author = factory.CreateClient().SignedInAs("author");
        var id = await StoreAsync(author, connectionString, "awaitingApproval");
        var before = await DocumentAsync(connectionString, id);

        using var response = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/approve", Host);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = await StudioPublishTests.ReadAsync(response);
        Assert.Equal("working", body.RootElement.GetProperty("state").GetString());
        await AssertCommittedAsync(connectionString, id, before, "working");
        Assert.Equal(JsonValueKind.String, body.RootElement.GetProperty("approvedAt").ValueKind);
        Assert.Equal(1L, await ScalarAsync(connectionString, $"SELECT count(*) FROM axis.authoring_requests WHERE id = '{id}' AND approved_at IS NOT NULL"));
        Assert.Equal(1L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestApproved));
        Assert.Equal("", await StepsAsync(connectionString, id));
    }

    [Fact]
    public async Task Change_plan_sends_the_comment_and_a_plan_request_and_stores_one_plan_change_step_with_the_comment()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_change_plan", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, connectionString);
        using var author = factory.CreateClient().SignedInAs("author");
        var id = await StoreAsync(author, connectionString, "awaitingApproval");
        var before = await DocumentAsync(connectionString, id);

        using var response = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/change-plan", Host, Comment);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        await AssertCommittedAsync(connectionString, id, before, "planning");
        Assert.Equal("planChange:Also add it to the form.", await StepsAsync(connectionString, id));
        Assert.Equal(0L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestApproved));
    }

    [Fact]
    public async Task Request_changes_stores_one_change_request_step_with_the_comment()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_request_changes", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, connectionString);
        using var author = factory.CreateClient().SignedInAs("author");
        var id = await StoreAsync(author, connectionString, "ready", draft: Guid.NewGuid());
        var before = await DocumentAsync(connectionString, id);

        using var response = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/request-changes", Host, Comment);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        // The engine starts a round on the author's note, which Axis's request state calls fixing.
        await AssertCommittedAsync(connectionString, id, before, "fixing");
        Assert.Equal("changeRequest:Also add it to the form.", await StepsAsync(connectionString, id));
    }

    [Fact]
    public async Task Retry_of_an_accept_conflict_stores_one_retry_step_and_keeps_the_draft()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_retry", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, connectionString);
        using var author = factory.CreateClient().SignedInAs("author");
        var draft = Guid.NewGuid();
        var id = await StoreAsync(author, connectionString, "ready", draft: draft, acceptConflicts: 1, shape: Stopped);
        using var accept = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/accept", Host);
        Assert.Equal(HttpStatusCode.Accepted, accept.StatusCode);
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            """UPDATE axis.publish_requests SET status = 'failed', finished_at = now(), diagnostics = '[{"code":"AXC0377"}]' RETURNING 1""",
            CancellationToken);
        var before = await DocumentAsync(connectionString, id);

        using var response = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/retry", Host);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        await AssertCommittedAsync(connectionString, id, before, "fixing");
        Assert.Equal("retry:", await StepsAsync(connectionString, id));
        // The draft belongs to the engine's replaceChange action and the agent host's turns, not to the route.
        Assert.Equal(draft.ToString("D"), await StringAsync(connectionString, $"SELECT draft_id::text FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    [Fact]
    public async Task Retry_of_a_ready_request_answers_403_to_another_author_and_409_without_a_conflicted_accept_and_changes_nothing()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_retry_refused", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, connectionString);
        using var author = factory.CreateClient().SignedInAs("author");
        using var employee = factory.CreateClient().SignedInAs("employee");
        var conflicted = await StoreAsync(author, connectionString, "ready", draft: Guid.NewGuid());
        var calm = await StoreAsync(author, connectionString, "ready", draft: Guid.NewGuid());
        using var accept = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{conflicted}/accept", Host);
        Assert.Equal(HttpStatusCode.Accepted, accept.StatusCode);
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            """UPDATE axis.publish_requests SET status = 'failed', finished_at = now(), diagnostics = '[{"code":"AXC0377"}]' RETURNING 1""",
            CancellationToken);
        var conflictedBefore = await DocumentAsync(connectionString, conflicted);
        var calmBefore = await DocumentAsync(connectionString, calm);

        using var another = await StudioPublishTests.SendAsync(employee, HttpMethod.Post, $"{Url}/{conflicted}/retry", Host);
        using var none = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{calm}/retry", Host);

        Assert.Equal(HttpStatusCode.Forbidden, another.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, none.StatusCode);
        foreach (var (id, before) in new[] { (conflicted, conflictedBefore), (calm, calmBefore) })
        {
            Assert.Equal(before, await DocumentAsync(connectionString, id));
            Assert.Equal(1L, await RevisionAsync(connectionString, id));
            Assert.Equal("", await StepsAsync(connectionString, id));
            Assert.Equal("ready", await StringAsync(connectionString, $"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        }
    }

    [Fact]
    public async Task Drop_stores_the_dropped_state_the_finish_time_and_the_audit_record_and_erases_the_refresh_token()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_drop", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, connectionString);
        using var author = factory.CreateClient().SignedInAs("author");
        var id = await StoreAsync(author, connectionString, "ready", draft: Guid.NewGuid());
        var before = await DocumentAsync(connectionString, id);
        Assert.Equal(1L, await ScalarAsync(connectionString, $"SELECT count(*) FROM axis.authoring_requests WHERE id = '{id}' AND refresh_token IS NOT NULL"));

        using var response = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/drop", Host);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        await AssertCommittedAsync(connectionString, id, before, "dropped");
        Assert.Equal(1L, await ScalarAsync(connectionString, $"SELECT count(*) FROM axis.authoring_requests WHERE id = '{id}' AND finished_at IS NOT NULL AND refresh_token IS NULL"));
        Assert.Equal(1L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestDropped));
        Assert.Equal("", await StepsAsync(connectionString, id));
    }

    [Fact]
    public async Task Another_author_gets_403_on_each_route_and_the_document_the_revision_and_the_steps_stay_as_they_were()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_forbidden", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, connectionString);
        using var author = factory.CreateClient().SignedInAs("author");
        using var employee = factory.CreateClient().SignedInAs("employee");
        var id = await StoreAsync(author, connectionString, "awaitingApproval");
        var before = await DocumentAsync(connectionString, id);

        foreach (var route in new[] { "approve", "change-plan", "request-changes", "answer", "retry", "drop", "accept" })
        {
            using var refused = await StudioPublishTests.SendAsync(employee, HttpMethod.Post, $"{Url}/{id}/{route}", Host, Comment);
            Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        }

        Assert.Equal(before, await DocumentAsync(connectionString, id));
        Assert.Equal(1L, await RevisionAsync(connectionString, id));
        Assert.Equal("", await StepsAsync(connectionString, id));
        Assert.Equal("awaitingApproval", await StringAsync(connectionString, $"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(0L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestApproved));
    }

    [Fact]
    public async Task A_revision_that_moves_while_the_engine_answers_gets_409_and_the_moved_document_stays_with_no_new_step_row()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_stale", CancellationToken);
        var address = await engine.BaseAddressAsync();
        var moved = EngineStateDocument.FromRequest(
            new AuthoringRequestToMove(Guid.NewGuid(), "working", null, Plan, 0, 0, false, 0)).ToJsonString();
        var transport = new MovingTransport(
            new EngineHttpTransport(new HttpClient(), address),
            () => PostgreSqlServer.AdminScalarAsync(
                connectionString,
                $"UPDATE axis.authoring_requests SET engine_revision = 5, engine_state = '{moved}'::jsonb RETURNING 1",
                CancellationToken));
        await using var factory = (await NewFactoryAsync(folder.Path, connectionString, address)).WithWebHostBuilder(builder =>
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<IEngineTransport>();
                services.AddSingleton<IEngineTransport>(transport);
            }));
        using var author = factory.CreateClient().SignedInAs("author");
        var id = await StoreAsync(author, connectionString, "awaitingApproval");

        // The send above stepped the engine too, so the transport moves the revision only for the first step after this.
        transport.Arm();

        using var response = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/change-plan", Host, Comment);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        using var problem = await ProblemAssert.HasTypeAsync(response, ProblemTypes.StateConflict, CancellationToken);
        Assert.Equal(5L, await RevisionAsync(connectionString, id));
        Assert.Equal(1L, await ScalarAsync(connectionString, $"SELECT count(*) FROM axis.authoring_requests WHERE id = '{id}' AND engine_state = '{moved}'::jsonb"));
        Assert.Equal("", await StepsAsync(connectionString, id));
        Assert.Equal("awaitingApproval", await StringAsync(connectionString, $"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    [Fact]
    public async Task Each_change_route_on_a_request_without_a_document_answers_409_and_writes_nothing()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_no_document", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, connectionString);
        using var author = factory.CreateClient().SignedInAs("author");
        var approved = await StoreAsync(author, connectionString, "awaitingApproval", document: false);
        var changed = await StoreAsync(author, connectionString, "awaitingApproval", document: false);
        var requested = await StoreAsync(author, connectionString, "ready", draft: Guid.NewGuid(), document: false);
        var retried = await StoreAsync(author, connectionString, "ready", draft: Guid.NewGuid(), document: false);
        var dropped = await StoreAsync(author, connectionString, "ready", draft: Guid.NewGuid(), document: false);
        // Retry needs a failed accept with a conflict. The other ready requests have no accept, so only the missing document refuses them.
        using var accept = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{retried}/accept", Host);
        Assert.Equal(HttpStatusCode.Accepted, accept.StatusCode);
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            """UPDATE axis.publish_requests SET status = 'failed', finished_at = now(), diagnostics = '[{"code":"AXC0377"}]' RETURNING 1""",
            CancellationToken);

        var titles = new HashSet<string?>();
        foreach (var (id, route) in new[] { (approved, "approve"), (changed, "change-plan"), (requested, "request-changes"), (retried, "retry"), (dropped, "drop") })
        {
            var before = await SnapshotAsync(connectionString, id);
            var auditBefore = await CountAuditAsync(connectionString, AuditActions.AuthoringRequestApproved) + await CountAuditAsync(connectionString, AuditActions.AuthoringRequestDropped);

            using var response = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/{route}", Host, Comment);

            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            using var problem = await ProblemAssert.HasTypeAsync(response, ProblemTypes.StateConflict, CancellationToken);
            titles.Add(problem.RootElement.GetProperty("title").GetString());
            Assert.Equal(before, await SnapshotAsync(connectionString, id));
            Assert.Null(await DocumentAsync(connectionString, id));
            Assert.Equal(0L, await RevisionAsync(connectionString, id));
            Assert.Equal("", await StepsAsync(connectionString, id));
            Assert.Equal(
                auditBefore,
                await CountAuditAsync(connectionString, AuditActions.AuthoringRequestApproved) + await CountAuditAsync(connectionString, AuditActions.AuthoringRequestDropped));
        }

        // One fixed title for all five routes. The lint rule keeps the wording itself out of tests.
        Assert.NotNull(Assert.Single(titles));
    }

    private const string Answer = """{ "answers": [{ "question": 1, "option": 1 }], "note": "Only the purchase request." }""";

    [Fact]
    public async Task Answer_sends_the_chosen_options_and_the_note_stores_one_answer_step_and_closes_the_question()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_answer", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, connectionString);
        using var author = factory.CreateClient().SignedInAs("author");
        var id = await StoreAsync(author, connectionString, "awaitingApproval", shape: WorkQuestion);
        var before = await DocumentAsync(connectionString, id);

        using var response = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/answer", Host, Answer);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var after = await DocumentAsync(connectionString, id);
        Assert.NotEqual(before, after);
        Assert.Equal(2L, await RevisionAsync(connectionString, id));
        var document = JsonNode.Parse(after!)!.AsObject();
        Assert.Null(EngineRequestState.OpenQuestions(document));
        Assert.Equal(EngineRequestState.RequestStateOf(document["state"]!.GetValue<string>()), await StateAsync(connectionString, id));
        // The engine records the answered event.
        Assert.Equal(
            JsonNode.Parse(before!)!["recentEvents"]!.AsArray().Count + 1,
            document["recentEvents"]!.AsArray().Count);
        Assert.Equal(1L, await ScalarAsync(connectionString, $"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{id}'"));
        var summary = JsonNode.Parse((await StringAsync(connectionString, $"SELECT input_summary FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'answer'"))!)!.AsObject();
        Assert.Equal("Only the purchase request.", summary["note"]!.GetValue<string>());
        var chosen = Assert.Single(summary["answers"]!.AsArray())!.AsObject();
        Assert.Equal(1, chosen["question"]!.GetValue<int>());
        Assert.Equal(1, chosen["option"]!.GetValue<int>());
        Assert.Equal(0L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestApproved));
    }

    [Fact]
    public async Task Answer_gets_403_for_another_author_and_409_without_a_question_of_the_work_and_changes_nothing()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_answer_refused", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, connectionString);
        using var author = factory.CreateClient().SignedInAs("author");
        using var employee = factory.CreateClient().SignedInAs("employee");
        var asking = await StoreAsync(author, connectionString, "awaitingApproval", shape: WorkQuestion);
        // A request that waits on its plan has no question of the work, and a plan's own questions go through the change-plan route.
        var planOnly = await StoreAsync(author, connectionString, "awaitingApproval");
        var working = await StoreAsync(author, connectionString, "working");
        var askingBefore = await DocumentAsync(connectionString, asking);
        var planOnlyBefore = await DocumentAsync(connectionString, planOnly);
        var workingBefore = await DocumentAsync(connectionString, working);

        using var another = await StudioPublishTests.SendAsync(employee, HttpMethod.Post, $"{Url}/{asking}/answer", Host, Answer);
        using var none = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{planOnly}/answer", Host, Answer);
        using var elsewhere = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{working}/answer", Host, Answer);

        Assert.Equal(HttpStatusCode.Forbidden, another.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, none.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, elsewhere.StatusCode);
        foreach (var (id, before, state) in new[] { (asking, askingBefore, "awaitingApproval"), (planOnly, planOnlyBefore, "awaitingApproval"), (working, workingBefore, "working") })
        {
            Assert.Equal(before, await DocumentAsync(connectionString, id));
            Assert.Equal(1L, await RevisionAsync(connectionString, id));
            Assert.Equal("", await StepsAsync(connectionString, id));
            Assert.Equal(state, await StateAsync(connectionString, id));
        }
    }

    [Theory]
    [InlineData("""{ "answers": [{ "question": 1, "option": 3 }] }""")]
    [InlineData("""{ "answers": [{ "question": 2, "option": 1 }] }""")]
    [InlineData("""{ "answers": [{ "question": 1, "option": 1 }, { "question": 1, "option": 2 }] }""")]
    public async Task Answer_gets_400_for_answers_that_do_not_fit_the_open_questions_and_changes_nothing(string answer)
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_answer_unfit", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, connectionString);
        using var author = factory.CreateClient().SignedInAs("author");
        var id = await StoreAsync(author, connectionString, "awaitingApproval", shape: WorkQuestion);
        var before = await DocumentAsync(connectionString, id);

        using var response = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/answer", Host, answer);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        using var problem = await ProblemAssert.HasTypeAsync(response, ProblemTypes.InvalidRequest, CancellationToken);
        Assert.Equal(before, await DocumentAsync(connectionString, id));
        Assert.Equal(1L, await RevisionAsync(connectionString, id));
        Assert.Equal("", await StepsAsync(connectionString, id));
    }

    [Theory]
    [InlineData("""{ "answers": [] }""")]
    [InlineData("""{ "answers": [{ "question": 0, "option": 1 }] }""")]
    [InlineData("""{ "answers": [{ "question": 1, "option": 1.5 }] }""")]
    [InlineData("""{ "answers": [{ "question": 1, "option": 1, "extra": 1 }] }""")]
    [InlineData("""{ "answers": [{ "question": 1, "option": 1 }], "note": "" }""")]
    [InlineData("""{ "answers": [{ "question": 1, "option": 1 }], "other": 1 }""")]
    [InlineData("""{ "answer": "Purchase request" }""")]
    public async Task Answer_gets_400_for_a_body_of_another_shape_and_changes_nothing(string body)
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_answer_body", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, connectionString);
        using var author = factory.CreateClient().SignedInAs("author");
        var id = await StoreAsync(author, connectionString, "awaitingApproval", shape: WorkQuestion);
        var before = await DocumentAsync(connectionString, id);

        using var response = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/answer", Host, body);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(before, await DocumentAsync(connectionString, id));
        Assert.Equal(1L, await RevisionAsync(connectionString, id));
        Assert.Equal("", await StepsAsync(connectionString, id));
    }

    [Fact]
    public async Task The_read_route_answers_no_pause_and_no_diagnosis_for_a_plain_request_and_so_do_the_list_and_the_change_routes()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_read_fields", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, connectionString);
        using var author = factory.CreateClient().SignedInAs("author");
        var id = await StoreAsync(author, connectionString, "awaitingApproval");

        using var read = await StudioPublishTests.SendAsync(author, HttpMethod.Get, $"{Url}/{id}", Host);
        using var list = await StudioPublishTests.SendAsync(author, HttpMethod.Get, Url, Host);
        using var changed = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/change-plan", Host, Comment);

        using var readBody = await StudioPublishTests.ReadAsync(read);
        Assert.Equal(JsonValueKind.Null, readBody.RootElement.GetProperty("pausedUntil").ValueKind);
        Assert.False(readBody.RootElement.GetProperty("diagnosing").GetBoolean());
        using var listBody = await StudioPublishTests.ReadAsync(list);
        foreach (var item in listBody.RootElement.GetProperty("items").EnumerateArray())
        {
            Assert.Equal(JsonValueKind.Null, item.GetProperty("pausedUntil").ValueKind);
            Assert.False(item.GetProperty("diagnosing").GetBoolean());
        }

        using var changedBody = await StudioPublishTests.ReadAsync(changed);
        Assert.Equal(JsonValueKind.Null, changedBody.RootElement.GetProperty("pausedUntil").ValueKind);
        Assert.False(changedBody.RootElement.GetProperty("diagnosing").GetBoolean());
    }

    [Fact]
    public async Task The_read_route_answers_the_pause_of_a_limited_request_and_the_diagnosis_of_a_fix_round_from_the_document()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_read_pause", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, connectionString);
        using var author = factory.CreateClient().SignedInAs("author");
        var id = await StoreAsync(author, connectionString, "working", shape: Paused);

        using var plain = await StudioPublishTests.SendAsync(author, HttpMethod.Get, $"{Url}/{id}", Host);
        using var plainBody = await StudioPublishTests.ReadAsync(plain);
        // No step is limited yet, so the wait is one for another reason.
        Assert.Equal(JsonValueKind.Null, plainBody.RootElement.GetProperty("pausedUntil").ValueKind);

        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"INSERT INTO axis.authoring_request_steps (id, request_id, ordinal, kind, outcome, tokens, started_at) VALUES (gen_random_uuid(), '{id}', 1, 'implement', 'limited', 0, now()) RETURNING 1",
            CancellationToken);
        using var limited = await StudioPublishTests.SendAsync(author, HttpMethod.Get, $"{Url}/{id}", Host);
        using var limitedBody = await StudioPublishTests.ReadAsync(limited);
        Assert.Equal(new DateTimeOffset(2026, 11, 23, 16, 0, 0, TimeSpan.Zero), limitedBody.RootElement.GetProperty("pausedUntil").GetDateTimeOffset());
        Assert.False(limitedBody.RootElement.GetProperty("diagnosing").GetBoolean());

        var fixing = await StoreAsync(author, connectionString, "fixing", shape: Diagnosing);
        using var diagnosing = await StudioPublishTests.SendAsync(author, HttpMethod.Get, $"{Url}/{fixing}", Host);
        using var diagnosingBody = await StudioPublishTests.ReadAsync(diagnosing);
        Assert.True(diagnosingBody.RootElement.GetProperty("diagnosing").GetBoolean());
    }

    // What a change route may touch on the row, as one string.
    private static async Task<string?> SnapshotAsync(string connectionString, string id) =>
        await StringAsync(
            connectionString,
            $"SELECT state || '|' || round || '|' || coalesce(draft_id::text, '') || '|' || (approved_at IS NULL) || '|' || (finished_at IS NULL) || '|' || (refresh_token IS NOT NULL) "
            + $"FROM axis.authoring_requests WHERE id = '{id}'");

    [Fact]
    public async Task An_engine_that_cannot_be_reached_gets_503_and_the_row_the_document_and_the_steps_stay_as_they_were()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_unreachable", CancellationToken);
        string id;
        string? before;
        await using (var sending = await NewFactoryAsync(folder.Path, connectionString))
        {
            using var sender = sending.CreateClient().SignedInAs("author");
            id = await StoreAsync(sender, connectionString, "awaitingApproval");
            before = await DocumentAsync(connectionString, id);
        }

        // The request is stored through the real engine. The routes are then called on a server whose engine cannot be reached.
        await using var factory = await NewFactoryAsync(folder.Path, connectionString, new Uri("http://127.0.0.1:1"));
        using var author = factory.CreateClient().SignedInAs("author");

        foreach (var route in new[] { "approve", "change-plan", "drop" })
        {
            using var response = await StudioPublishTests.SendAsync(author, HttpMethod.Post, $"{Url}/{id}/{route}", Host, Comment);

            Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
            using var problem = await ProblemAssert.HasTypeAsync(response, ProblemTypes.TemporarilyUnavailable, CancellationToken);
        }

        Assert.Equal(before, await DocumentAsync(connectionString, id));
        Assert.Equal(1L, await RevisionAsync(connectionString, id));
        Assert.Equal("", await StepsAsync(connectionString, id));
        Assert.Equal("awaitingApproval", await StateAsync(connectionString, id));
        Assert.Equal(1L, await ScalarAsync(connectionString, $"SELECT count(*) FROM axis.authoring_requests WHERE id = '{id}' AND approved_at IS NULL AND finished_at IS NULL AND refresh_token IS NOT NULL"));
        Assert.Equal(0L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestApproved));
        Assert.Equal(0L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestDropped));
    }

    [Fact]
    public async Task A_send_stores_a_started_document_in_planning_whose_pending_action_is_the_plan_session()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_send", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, connectionString);
        using var author = factory.CreateClient().SignedInAs("author");

        using var sent = await StudioPublishTests.SendAsync(author, HttpMethod.Post, Url, Host, """{ "text": "Add a cost centre to every purchase request.\nIt is a text field." }""");

        Assert.Equal(HttpStatusCode.Accepted, sent.StatusCode);
        using var body = await StudioPublishTests.ReadAsync(sent);
        var id = body.RootElement.GetProperty("id").GetString()!;
        using var document = JsonDocument.Parse((await DocumentAsync(connectionString, id))!);
        Assert.Equal("planning", document.RootElement.GetProperty("state").GetString());
        var pending = document.RootElement.GetProperty("pending").EnumerateArray().ToList();
        var action = Assert.Single(pending);
        Assert.Equal("runAgent", action.GetProperty("kind").GetString());
        Assert.Equal("plan", action.GetProperty("stage").GetString());
        Assert.Equal(
            "planning|0|0|1|null",
            await StringAsync(connectionString, $"SELECT state || '|' || round || '|' || tokens || '|' || engine_revision || '|' || coalesce(title, 'null') FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("", await StepsAsync(connectionString, id));
        Assert.Equal(1L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestSent));
        Assert.Equal("PurchaseRequests", await StringAsync(connectionString, $"SELECT application_name FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    [Fact]
    public async Task A_send_whose_engine_cannot_be_reached_answers_503_and_stores_no_request_no_token_and_no_audit_record()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("engine_routes_send_unreachable", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, connectionString, new Uri("http://127.0.0.1:1"));
        using var author = factory.CreateClient().SignedInAs("author");

        using var refused = await StudioPublishTests.SendAsync(author, HttpMethod.Post, Url, Host, """{ "text": "Add a cost centre to every purchase request." }""");

        Assert.Equal(HttpStatusCode.ServiceUnavailable, refused.StatusCode);
        using var problem = await ProblemAssert.HasTypeAsync(refused, ProblemTypes.TemporarilyUnavailable, CancellationToken);
        Assert.Equal(0L, await ScalarAsync(connectionString, "SELECT count(*) FROM axis.authoring_requests"));
        Assert.Equal(0L, await ScalarAsync(connectionString, "SELECT count(*) FROM axis.authoring_requests WHERE refresh_token IS NOT NULL"));
        Assert.Equal(0L, await CountAuditAsync(connectionString, AuditActions.AuthoringRequestSent));
    }

    // The engine retries only an item that failed, and the document of a failed item holds the person's need, as its conformance cases show. The request's
    // column stays ready with its draft, which is what the route checks, so the test reaches the engine's retry without the agent host's turns.
    internal static void Stopped(JsonObject document)
    {
        document["state"] = "failed";
        document["attention"] = new JsonObject { ["reason"] = "failed", ["ref"] = null, ["text"] = "The agent stopped." };
        document["pending"] = new JsonArray(new JsonObject
        {
            ["id"] = "a7.1",
            ["kind"] = "needPerson",
            ["next"] = null,
            ["reason"] = "failed",
            ["ref"] = null,
            ["text"] = "The agent stopped.",
        });
    }

    // A request that waits on a question of the work, as the engine's conformance cases hold one: its state stays awaitingApproval, and its needPerson has the reason question
    // and the ref of questions, whose stage is implement or fix. The engine's answered names that ref in asked.
    internal static void WorkQuestion(JsonObject document)
    {
        document["state"] = "awaitingApproval";
        document["attention"] = new JsonObject { ["reason"] = "question", ["ref"] = "round-1", ["text"] = "The round has questions for a person." };
        document["pending"] = new JsonArray(new JsonObject
        {
            ["id"] = "a7.2",
            ["kind"] = "needPerson",
            ["next"] = null,
            ["reason"] = "question",
            ["ref"] = "round-1",
            ["text"] = "The round has questions for a person.",
        });
        document["questions"] = new JsonObject
        {
            ["items"] = new JsonArray(new JsonObject
            {
                ["question"] = "Which form should get the field?",
                ["options"] = new JsonArray("Purchase request", "Expense claim"),
                ["recommended"] = 1,
            }),
            ["noChange"] = false,
            ["ref"] = "round-1",
            ["stage"] = "implement",
        };
    }

    // A request that paused at the usage limit: the engine's wait until the reset, as its conformance cases hold one.
    internal static void Paused(JsonObject document)
    {
        document["pending"] = new JsonArray(new JsonObject { ["id"] = "a4.1", ["kind"] = "wait", ["next"] = null, ["until"] = "2026-11-23T16:00:00Z", ["wait"] = "w4.1" });
        document["waits"] = new JsonArray(new JsonObject { ["for"] = "usageLimit", ["id"] = "w4.1", ["on"] = null, ["until"] = "2026-11-23T16:00:00Z" });
    }

    // A fix round that diagnoses the checks that failed first.
    internal static void Diagnosing(JsonObject document) =>
        document["pending"] = new JsonArray(new JsonObject
        {
            ["id"] = "a5.1",
            ["kind"] = "runAgent",
            ["next"] = null,
            ["stage"] = "fix",
            ["diagnose"] = new JsonArray(new JsonObject { ["check"] = "build" }),
        });

    // The server of AuthoringRequestTests (the stub exchange and a data key) with its engine at the real engine, or at the given address.
    private async Task<WebApplicationFactory<Program>> NewFactoryAsync(string folder, string connectionString, Uri? engineUrl = null)
    {
        var address = engineUrl ?? await engine.BaseAddressAsync();
        return AuthoringRequestTests.NewFactory(folder, connectionString, address);
    }

    // Sends a request as the author, which stores it in planning with the send's started document, then plays the agent host: it sets the state and, with a document, the
    // engine's document at revision 1, as the move of an open request writes it. Without a document, it takes the send's one away, as a request whose document could not be built has none.
    private static async Task<string> StoreAsync(
        HttpClient author,
        string connectionString,
        string state,
        Guid? draft = null,
        int acceptConflicts = 0,
        bool document = true,
        Action<JsonObject>? shape = null)
    {
        using var sent = await StudioPublishTests.SendAsync(author, HttpMethod.Post, Url, Host, """{ "text": "Add a cost centre to every purchase request." }""");
        Assert.Equal(HttpStatusCode.Accepted, sent.StatusCode);
        using var body = await StudioPublishTests.ReadAsync(sent);
        var id = body.RootElement.GetProperty("id").GetString()!;
        if (document)
        {
            await StoreDocumentAsync(connectionString, id, state, draft, acceptConflicts: acceptConflicts, shape: shape);
        }
        else
        {
            await PostgreSqlServer.AdminScalarAsync(
                connectionString,
                $"UPDATE axis.authoring_requests SET state = '{state}', plan = '{Plan}'::jsonb, draft_id = {(draft is { } d ? $"'{d}'" : "NULL")} WHERE id = '{id}' RETURNING 1",
                CancellationToken);
            await AuthoringRealm.ClearEngineStateAsync(connectionString, id);
        }

        return id;
    }

    // Plays the agent host's move of an open request: sets the state, the plan, the draft and the round, and stores the engine's document at revision 1 as
    // EngineStateDocument.FromRequest builds it, after the given shape. Shared by the route tests of this class and of AuthoringRequestTests.
    internal static async Task StoreDocumentAsync(
        string connectionString,
        string id,
        string state,
        Guid? draft = null,
        int round = 0,
        int acceptConflicts = 0,
        Action<JsonObject>? shape = null)
    {
        var built = EngineStateDocument.FromRequest(new AuthoringRequestToMove(Guid.Parse(id), state, draft, Plan, round, 0, false, acceptConflicts));
        shape?.Invoke(built);
        var text = built.ToJsonString().Replace("'", "''", StringComparison.Ordinal);
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"UPDATE axis.authoring_requests SET state = '{state}', plan = '{Plan}'::jsonb, draft_id = {(draft is { } d ? $"'{d}'" : "NULL")}, round = {round}, "
            + $"engine_state = '{text}'::jsonb, engine_revision = 1 WHERE id = '{id}' RETURNING 1",
            CancellationToken);
    }

    // The engine's next document, revision + 1 and the state column that the document derives, written together.
    private static async Task AssertCommittedAsync(string connectionString, string id, string? before, string expectedState)
    {
        var after = await DocumentAsync(connectionString, id);
        Assert.NotEqual(before, after);
        Assert.Equal(2L, await RevisionAsync(connectionString, id));
        using var parsed = JsonDocument.Parse(after!);
        var documentState = parsed.RootElement.GetProperty("state").GetString()!;
        Assert.Equal(EngineRequestState.RequestStateOf(documentState), await StringAsync(connectionString, $"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(expectedState, EngineRequestState.RequestStateOf(documentState));
    }

    private static Task<string?> DocumentAsync(string connectionString, string id) =>
        StringAsync(connectionString, $"SELECT engine_state::text FROM axis.authoring_requests WHERE id = '{id}'");

    private static Task<string?> StateAsync(string connectionString, string id) =>
        StringAsync(connectionString, $"SELECT state FROM axis.authoring_requests WHERE id = '{id}'");

    private static Task<long> RevisionAsync(string connectionString, string id) =>
        ScalarAsync(connectionString, $"SELECT engine_revision FROM axis.authoring_requests WHERE id = '{id}'");

    // The request's steps in order, as kind:summary.
    private static async Task<string> StepsAsync(string connectionString, string id) =>
        await StringAsync(
            connectionString,
            $"SELECT coalesce(string_agg(kind || ':' || coalesce(input_summary, ''), ',' ORDER BY ordinal), '') FROM axis.authoring_request_steps WHERE request_id = '{id}'") ?? "";

    private static Task<long> CountAuditAsync(string connectionString, string action) =>
        ScalarAsync(connectionString, $"SELECT count(*) FROM axis.audit_records WHERE action = '{action}'");

    private static async Task<string?> StringAsync(string connectionString, string sql) =>
        (string?)await PostgreSqlServer.AdminScalarAsync(connectionString, sql, CancellationToken);

    private static async Task<long> ScalarAsync(string connectionString, string sql) =>
        (long)(await PostgreSqlServer.AdminScalarAsync(connectionString, sql, CancellationToken))!;

    // Moves the request's revision once, while the engine answers the first step after Arm, as the agent host's write would.
    private sealed class MovingTransport(IEngineTransport inner, Func<Task<object?>> move) : IEngineTransport
    {
        private int _moved = 1;

        // The transport passes every call through until it is armed, because the send that stores the request steps the engine too.
        public void Arm() => Interlocked.Exchange(ref _moved, 0);

        public async Task<string> SendAsync(string callName, string requestJson, CancellationToken cancellationToken)
        {
            var answer = await inner.SendAsync(callName, requestJson, cancellationToken);
            if (callName == "step" && Interlocked.Exchange(ref _moved, 1) == 0)
            {
                await move();
            }

            return answer;
        }
    }
}
