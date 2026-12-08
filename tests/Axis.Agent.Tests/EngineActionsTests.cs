using System.Net;
using System.Text.Json.Nodes;
using Axis.Agent.Engine;
using Axis.Configuration.Diagnostics;
using Axis.Configuration.Tests;
using Axis.Data.Engine;
using Axis.Data.Storage;
using Axis.Tenancy.Realms;

namespace Axis.Agent.Tests;

/// <summary>
/// The agent host carries out the engine's actions that need no model and answers each with an <c>actionFinished</c> event, the step row and the draft, see
/// <c>docs/reference/authoring-request-engine.md#actions</c>. The tests drive the executors with recorded actions against a recorded MCP server.
/// </summary>
public sealed class EngineActionsTests
{
    private static readonly Guid _applicationId = Guid.Parse("0f0c3b6e-3d1f-4d5e-9a57-6c1f4b0f2a11");
    private static readonly Guid _draftId = Guid.Parse("7d1a5c52-0c1e-4b57-8c07-9f0d9d1e5b33");
    private static readonly Guid _newDraftId = Guid.Parse("3c1e0b7a-52d8-4f53-9e27-0d2a6a5b7c44");
    private static readonly DateTimeOffset _now = new(2026, 12, 6, 8, 0, 0, TimeSpan.Zero);
    private const string RunId = "0192c5a0-0000-7000-8000-000000000001";
    private const string NoChanges = """{"start":"s","tip":"t","resources":[],"cursor":null}""";

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    private static string Message(int id, string structuredContent) =>
        new JsonObject
        {
            ["jsonrpc"] = "2.0",
            ["id"] = id,
            ["result"] = new JsonObject
            {
                ["content"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = "answer" }),
                ["structuredContent"] = JsonNode.Parse(structuredContent),
                ["isError"] = false,
            },
        }.ToJsonString();

    private static string ToolError(int id) =>
        new JsonObject
        {
            ["jsonrpc"] = "2.0",
            ["id"] = id,
            ["result"] = new JsonObject { ["content"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = "Refused." }), ["isError"] = true },
        }.ToJsonString();

    // The session opening, then list_applications, which every action reads first.
    private static RecordingHandler Opened(RecordingHandler handler) =>
        handler
            .Answer(HttpStatusCode.OK, new JsonObject
            {
                ["jsonrpc"] = "2.0",
                ["id"] = 1,
                ["result"] = new JsonObject { ["protocolVersion"] = McpProtocol.Version, ["capabilities"] = new JsonObject { ["tools"] = new JsonObject() } },
            }.ToJsonString(), response => response.Headers.Add("Mcp-Session-Id", "session-1"))
            .Answer(HttpStatusCode.Accepted)
            .Answer(HttpStatusCode.OK, Message(2, $$"""{"items":[{"id":"{{_applicationId}}","name":"PurchaseRequests"}]}"""));

    // The answers after list_applications, numbered from 3 as the client sends them.
    private static RecordingHandler Then(RecordingHandler handler, params string[] answers)
    {
        for (var i = 0; i < answers.Length; i++)
        {
            handler.Answer(HttpStatusCode.OK, Message(3 + i, answers[i]));
        }

        return handler;
    }

    private static AuthoringRequestToWork NewRequest(Guid? draft = null) =>
        new(Guid.Parse("11111111-2222-4333-8444-555555555555"), "working", _now, _applicationId, "Add a review", "A plan", null, [], draft, null, 0, null);

    private sealed class Stored
    {
        public List<Guid> Drafts { get; } = [];
    }

    private static EngineActions NewActions(RecordingHandler handler, Stored stored, TimeProvider? time = null, int maxPolls = 3)
    {
        var options = new CheckingOptions(TimeSpan.Zero, maxPolls);
        var clock = time ?? new FixedTime(_now);
        return new EngineActions(
            (_, request, _) => new AuthoringStepContext(
                "tenant",
                request,
                (_, _) => throw new InvalidOperationException("No model call."),
                _ => Task.FromResult("token"),
                (draft, _) =>
                {
                    stored.Drafts.Add(draft);
                    return Task.CompletedTask;
                },
                new AuthorMcpClient(new HttpClient(handler), "a.example.test", _ => Task.FromResult("token")),
                long.MaxValue),
            new DraftChecks(options, clock),
            new DraftAccept(options, clock),
            clock);
    }

    private static Task<EngineActionOutcome> RunAsync(EngineActions actions, AuthoringRequestToWork request, string action) =>
        actions.RunAsync("tenant", request, "host-1", (JsonObject)JsonNode.Parse(action)!, CancellationToken);

    private static IEnumerable<string> Tools(RecordingHandler handler) =>
        handler.Requests
            .Select(request => JsonNode.Parse(request.Body)!)
            .Where(message => message["method"]!.GetValue<string>() == "tools/call")
            .Select(message => message["params"]!["name"]!.GetValue<string>());

    [Fact]
    public async Task A_close_and_a_cancel_answer_actionFinished_at_once_with_the_actions_id_and_no_call()
    {
        var handler = new RecordingHandler();
        var actions = NewActions(handler, new Stored());
        var request = NewRequest();

        const string CloseAction = """{"id":"a4.2","kind":"close","next":null,"outcome":"completed","finding":null}""";
        var closed = await RunAsync(actions, request, CloseAction);
        var cancelled = await RunAsync(actions, request, """{"id":"a4.1","kind":"cancel","action":"a3.1","next":null}""");

        var finished = closed.Finished!;
        Assert.Equal(1, finished["protocol"]!.GetValue<int>());
        Assert.Equal("actionFinished", finished["kind"]!.GetValue<string>());
        Assert.Equal("a4.2", finished["action"]!.GetValue<string>());
        Assert.Equal(request.Id.ToString("D"), finished["item"]!.GetValue<string>());
        Assert.Equal("2026-12-06T08:00:00Z", finished["at"]!.GetValue<string>());
        Assert.Empty(finished["result"]!.AsObject());
        // The event is the shared builder's, see docs/reference/authoring-request-engine.md#actions.
        JsonAssert.Equal(EngineEvents.ActionFinished(request.Id, JsonNode.Parse(CloseAction)!.AsObject(), new JsonObject(), _now), finished);
        Assert.Equal("finished-a4.2", finished["id"]!.GetValue<string>());
        Assert.Null(finished["changeVersion"]);
        Assert.Equal("a4.1", cancelled.Finished!["action"]!.GetValue<string>());
        Assert.Equal(0, cancelled.Finished!["result"]!["tokens"]!["input"]!.GetValue<int>());
        Assert.NotEqual(closed.Finished!["id"]!.GetValue<string>(), cancelled.Finished["id"]!.GetValue<string>());
        Assert.All([closed, cancelled], outcome =>
        {
            Assert.Null(outcome.Step);
            Assert.Null(outcome.DraftId);
            Assert.Null(outcome.NotBefore);
        });
        Assert.Empty(handler.Requests);
    }

    [Fact]
    public async Task A_wait_that_is_due_answers_actionFinished_and_one_that_is_not_answers_its_time_with_no_event()
    {
        var actions = NewActions(new RecordingHandler(), new Stored());
        var request = NewRequest();

        var due = await RunAsync(actions, request, """{"id":"a7.1","kind":"wait","wait":"w7.1","until":"2026-12-06T08:00:00Z","next":null}""");
        var future = await RunAsync(actions, request, """{"id":"a7.2","kind":"wait","wait":"w7.2","until":"2026-12-06T09:30:00Z","next":null}""");

        Assert.Equal("a7.1", due.Finished!["action"]!.GetValue<string>());
        Assert.Null(due.NotBefore);
        Assert.Null(future.Finished);
        Assert.Equal(new DateTimeOffset(2026, 12, 6, 9, 30, 0, TimeSpan.Zero), future.NotBefore);
        Assert.Null(future.Step);
    }

    [Fact]
    public async Task A_wait_without_a_time_is_refused()
    {
        var actions = NewActions(new RecordingHandler(), new Stored());

        await Assert.ThrowsAsync<ArgumentException>(() => RunAsync(actions, NewRequest(), """{"id":"a7.1","kind":"wait","next":null}"""));
        await Assert.ThrowsAsync<ArgumentException>(() => RunAsync(actions, NewRequest(), """{"id":"a7.1","kind":"wait","until":"soon","next":null}"""));
    }

    [Theory]
    [InlineData("""{"id":"a1.1","kind":"explode","next":null}""")]
    [InlineData("""{"id":"a1.1","kind":"runAgent","stage":"plan","next":null}""")]
    [InlineData("""{"id":"a1.1","kind":"withdrawChange","next":null}""")]
    [InlineData("""{"kind":"close","next":null}""")]
    [InlineData("""{"id":"a1.1","next":null}""")]
    public async Task An_unknown_action_kind_and_an_action_without_an_id_are_refused_and_make_no_call(string action)
    {
        var handler = new RecordingHandler();
        var actions = NewActions(handler, new Stored());

        await Assert.ThrowsAsync<ArgumentException>(() => RunAsync(actions, NewRequest(), action));

        Assert.Empty(handler.Requests);
    }

    [Fact]
    public async Task A_publish_reuses_the_stored_draft_and_answers_it_and_its_tip_as_the_change()
    {
        var handler = Then(Opened(new RecordingHandler()), NoChanges);
        var stored = new Stored();

        var outcome = await RunAsync(NewActions(handler, stored), NewRequest(_draftId), """{"id":"a3.1","kind":"publish","stage":"implement","next":null}""");

        Assert.Equal(_draftId, outcome.DraftId);
        Assert.Empty(stored.Drafts);
        Assert.Equal(["list_applications", "diff_draft"], Tools(handler));
        var result = outcome.Finished!["result"]!;
        Assert.Equal(_draftId.ToString("D"), result["change"]!["id"]!.GetValue<string>());
        Assert.Equal("t", result["change"]!["version"]!.GetValue<string>());
        Assert.Equal(_draftId.ToString("D"), result["observed"]!["changeId"]!.GetValue<string>());
        Assert.Equal("t", result["observed"]!["version"]!.GetValue<string>());
        Assert.Null(result["refused"]);
        Assert.Null(outcome.Step);
    }

    [Fact]
    public async Task An_updateChange_makes_a_draft_when_the_request_has_none_and_stores_its_id()
    {
        var handler = Then(Opened(new RecordingHandler()), $$"""{"id":"{{_newDraftId}}"}""", NoChanges);
        var stored = new Stored();

        var outcome = await RunAsync(NewActions(handler, stored), NewRequest(), """{"id":"a5.2","kind":"updateChange","changeVersion":"v1","next":null}""");

        Assert.Equal(_newDraftId, outcome.DraftId);
        Assert.Equal([_newDraftId], stored.Drafts);
        Assert.Equal(["list_applications", "create_draft", "diff_draft"], Tools(handler));
        Assert.Equal(_newDraftId.ToString("D"), outcome.Finished!["result"]!["change"]!["id"]!.GetValue<string>());
        Assert.Equal("t", outcome.Finished["result"]!["change"]!["version"]!.GetValue<string>());
        Assert.Equal("t", outcome.Finished["result"]!["observed"]!["version"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_replaceChange_makes_a_new_draft_even_when_the_request_has_one()
    {
        var handler = Then(Opened(new RecordingHandler()), $$"""{"id":"{{_newDraftId}}"}""", NoChanges);
        var stored = new Stored();

        var outcome = await RunAsync(NewActions(handler, stored), NewRequest(_draftId), """{"id":"a4.1","kind":"replaceChange","reason":"It no longer applies.","next":null}""");

        Assert.Equal(_newDraftId, outcome.DraftId);
        Assert.Equal([_newDraftId], stored.Drafts);
        Assert.Equal(["list_applications", "create_draft", "diff_draft"], Tools(handler));
        Assert.Equal(_newDraftId.ToString("D"), outcome.Finished!["result"]!["change"]!["id"]!.GetValue<string>());
        Assert.Equal("t", outcome.Finished["result"]!["change"]!["version"]!.GetValue<string>());
        Assert.Equal("t", outcome.Finished["result"]!["observed"]!["version"]!.GetValue<string>());
        Assert.False(outcome.Finished["result"]!.AsObject().ContainsKey("refused"));
    }

    [Theory]
    [InlineData("""{"id":"a3.1","kind":"publish","stage":"implement","next":null}""")]
    [InlineData("""{"id":"a5.2","kind":"updateChange","changeVersion":"v1","next":null}""")]
    [InlineData("""{"id":"a4.1","kind":"replaceChange","reason":"It no longer applies.","next":null}""")]
    public async Task A_draft_action_whose_tip_cannot_be_read_throws_so_the_lease_lapses_and_the_draft_is_still_stored(string action)
    {
        var handler = Opened(new RecordingHandler()).Answer(HttpStatusCode.OK, Message(3, $$"""{"id":"{{_newDraftId}}"}""")).Answer(HttpStatusCode.OK, ToolError(4));
        var stored = new Stored();

        await Assert.ThrowsAsync<InvalidOperationException>(() => RunAsync(NewActions(handler, stored), NewRequest(), action));

        Assert.Equal([_newDraftId], stored.Drafts);
        Assert.Equal(["list_applications", "create_draft", "diff_draft"], Tools(handler));
    }

    [Fact]
    public async Task A_draft_that_cannot_be_made_is_answered_as_a_refusal_and_stores_nothing()
    {
        var handler = Opened(new RecordingHandler()).Answer(HttpStatusCode.OK, ToolError(3));
        var stored = new Stored();

        var outcome = await RunAsync(NewActions(handler, stored), NewRequest(), """{"id":"a3.1","kind":"publish","stage":"implement","next":null}""");

        Assert.Null(outcome.DraftId);
        Assert.Empty(stored.Drafts);
        var result = outcome.Finished!["result"]!;
        Assert.Null(result["change"]);
        Assert.Null(result["observed"]);
        Assert.Equal("The draft could not be made.", result["refused"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_runChecks_answers_the_checks_and_a_check_step_with_the_outcome_passed()
    {
        var handler = Then(
            Opened(new RecordingHandler()),
            """{"diagnostics":[]}""",
            NoChanges,
            $$"""{"request":"{{RunId}}","status":"queued","diagnostics":[],"scenarios":[]}""",
            $$"""{"request":"{{RunId}}","status":"succeeded","diagnostics":[],"scenarios":[{"name":"A","outcome":"passed"}]}""");

        const string ChecksAction = """{"id":"a4.1","kind":"runChecks","changeVersion":"v1","next":null}""";
        var request = NewRequest(_draftId);
        var outcome = await RunAsync(NewActions(handler, new Stored()), request, ChecksAction);

        // The event is the shared builder's, with the action's id, its changeVersion and the result.
        var finished = outcome.Finished!;
        JsonAssert.Equal(EngineEvents.ActionFinished(request.Id, JsonNode.Parse(ChecksAction)!.AsObject(), (JsonObject)finished["result"]!.DeepClone(), _now), finished);
        Assert.Equal("finished-a4.1", finished["id"]!.GetValue<string>());
        Assert.Equal("a4.1", finished["action"]!.GetValue<string>());
        Assert.Equal("v1", finished["changeVersion"]!.GetValue<string>());
        var step = outcome.Step!;
        Assert.Equal("check", step.Kind);
        Assert.Equal("passed", step.Outcome);
        var stored = JsonNode.Parse(step.Checks!)!;
        Assert.Equal("passed", stored["compile"]!["outcome"]!.GetValue<string>());
        Assert.Equal("notRun", stored["packages"]!["outcome"]!.GetValue<string>());
        Assert.Equal("passed", stored["scenarios"]!["outcome"]!.GetValue<string>());
        var checks = outcome.Finished!["result"]!["checks"]!.AsArray();
        Assert.Equal(["compile", "packages", "scenarios"], checks.Select(check => check!["name"]!.GetValue<string>()));
        Assert.True(checks[0]!["passed"]!.GetValue<bool>());
        Assert.True(checks[1]!["skipped"]!.GetValue<bool>());
        Assert.True(checks[2]!["passed"]!.GetValue<bool>());
        Assert.All(checks, check => Assert.Null(check!["signature"]));
        Assert.Equal("a4.1", outcome.Finished["action"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_runChecks_whose_compile_fails_answers_a_failed_check_with_its_signature_and_the_outcome_failed()
    {
        var handler = Then(
            Opened(new RecordingHandler()),
            """{"diagnostics":[{"code":"AX2","severity":"error","message":"b","file":"a.json","path":"","resourceId":null},{"code":"AX1","severity":"error","message":"a","file":"a.json","path":"","resourceId":null}]}""");

        var outcome = await RunAsync(NewActions(handler, new Stored()), NewRequest(_draftId), """{"id":"a4.1","kind":"runChecks","changeVersion":"v1","next":null}""");

        Assert.Equal("failed", outcome.Step!.Outcome);
        var checks = outcome.Finished!["result"]!["checks"]!.AsArray();
        Assert.False(checks[0]!["passed"]!.GetValue<bool>());
        Assert.Equal("compile: AX1, AX2", checks[0]!["signature"]!.GetValue<string>());
        Assert.True(checks[1]!["skipped"]!.GetValue<bool>());
        Assert.True(checks[2]!["skipped"]!.GetValue<bool>());
    }

    [Fact]
    public async Task A_runChecks_that_cannot_finish_answers_a_failed_check_and_the_outcome_unfinished_without_the_stored_checks()
    {
        var handler = Opened(new RecordingHandler()).Answer(HttpStatusCode.OK, ToolError(3));

        var outcome = await RunAsync(NewActions(handler, new Stored()), NewRequest(_draftId), """{"id":"a4.1","kind":"runChecks","next":null}""");

        Assert.Equal(new EngineStepRow("check", "unfinished"), outcome.Step);
        var check = Assert.Single(outcome.Finished!["result"]!["checks"]!.AsArray())!;
        Assert.False(check["passed"]!.GetValue<bool>());
        Assert.Equal("unfinished", check["signature"]!.GetValue<string>());
    }

    private static string Accept(string status, string diagnostics = "[]") =>
        $$"""{"request":"{{RunId}}","status":"{{status}}","diagnostics":{{diagnostics}}}""";

    [Fact]
    public async Task An_accept_that_succeeds_answers_accepted_and_the_step_outcome_accepted()
    {
        var handler = Then(Opened(new RecordingHandler()), Accept("queued"), Accept("succeeded"));

        var outcome = await RunAsync(NewActions(handler, new Stored()), NewRequest(_draftId), """{"id":"a8.1","kind":"accept","by":"engine","changeVersion":"v1","next":null}""");

        Assert.Equal(new EngineStepRow("accept", "accepted"), outcome.Step);
        var result = outcome.Finished!["result"]!;
        Assert.True(result["accepted"]!.GetValue<bool>());
        Assert.Null(result["refusal"]);
        Assert.Equal(["list_applications", "accept_draft", "accept_draft"], Tools(handler));
    }

    [Fact]
    public async Task An_accept_that_fails_with_the_conflict_diagnostic_answers_the_refusal_conflict_and_the_step_outcome_conflict()
    {
        var handler = Then(
            Opened(new RecordingHandler()),
            Accept("queued"),
            Accept("failed", $$"""[{"code":"{{DiagnosticCodes.AcceptConflict}}","severity":"error","message":"m","file":"","path":"","resourceId":null}]"""));

        var outcome = await RunAsync(NewActions(handler, new Stored()), NewRequest(_draftId), """{"id":"a8.1","kind":"accept","next":null}""");

        Assert.Equal(new EngineStepRow("accept", "conflict"), outcome.Step);
        var result = outcome.Finished!["result"]!;
        Assert.False(result["accepted"]!.GetValue<bool>());
        Assert.Equal("conflict", result["refusal"]!.GetValue<string>());
        Assert.Null(outcome.DraftId);
    }

    [Fact]
    public async Task An_accept_that_fails_in_another_way_answers_notAccepted_and_the_step_outcome_notAccepted()
    {
        var handler = Then(Opened(new RecordingHandler()), Accept("queued"), Accept("failed"));

        var outcome = await RunAsync(NewActions(handler, new Stored()), NewRequest(_draftId), """{"id":"a8.1","kind":"accept","next":null}""");

        Assert.Equal(new EngineStepRow("accept", "notAccepted"), outcome.Step);
        Assert.Equal("notAccepted", outcome.Finished!["result"]!["refusal"]!.GetValue<string>());
    }

    [Fact]
    public async Task An_accept_that_the_tool_refuses_answers_needsPerson_and_the_step_outcome_refused()
    {
        var handler = Opened(new RecordingHandler()).Answer(HttpStatusCode.OK, ToolError(3));

        var outcome = await RunAsync(NewActions(handler, new Stored()), NewRequest(_draftId), """{"id":"a8.1","kind":"accept","next":null}""");

        Assert.Equal(new EngineStepRow("accept", "refused"), outcome.Step);
        Assert.Equal("needsPerson", outcome.Finished!["result"]!["refusal"]!.GetValue<string>());
    }

    [Fact]
    public async Task An_accept_whose_call_to_the_server_fails_answers_nothing_so_the_lease_lapses_and_the_step_runs_again()
    {
        var handler = Opened(new RecordingHandler()).Answer(HttpStatusCode.InternalServerError);

        await Assert.ThrowsAsync<InvalidOperationException>(() => RunAsync(NewActions(handler, new Stored()), NewRequest(_draftId), """{"id":"a8.1","kind":"accept","next":null}"""));
    }

    private sealed class FixedTime(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }
}
