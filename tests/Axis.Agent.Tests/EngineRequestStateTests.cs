using System.Text.Json.Nodes;
using Axis.Agent.Engine;
using Axis.Configuration.Storage;
using Axis.Data.Engine;

namespace Axis.Agent.Tests;

/// <summary>The request state that each of the engine's 14 states is stored as, see <c>docs/reference/authoring-request-engine.md#states</c>.</summary>
public sealed class EngineRequestStateTests
{
    // Each row: the engine's state and the request state it maps to.
    public static TheoryData<string, string> States => new()
    {
        { "new", "planning" },
        { "planning", "planning" },
        { "awaitingApproval", "awaitingApproval" },
        { "working", "working" },
        { "checking", "checking" },
        { "reviewing", "reviewing" },
        { "fixing", "fixing" },
        { "ready", "ready" },
        { "accepting", "ready" },
        { "accepted", "accepted" },
        { "split", "working" },
        { "noChange", "noChange" },
        { "dropped", "dropped" },
        { "failed", "failed" },
    };

    [Theory]
    [MemberData(nameof(States))]
    public void RequestStateOf_maps_each_engine_state_as_the_states_page_gives(string engineState, string requestState) =>
        Assert.Equal(requestState, EngineRequestState.RequestStateOf(engineState));

    [Theory]
    [InlineData("")]
    [InlineData("Planning")]
    [InlineData("done")]
    [InlineData("blocked")]
    [InlineData("Split")]
    public void RequestStateOf_refuses_a_name_that_is_not_an_engine_state(string engineState) =>
        Assert.Throws<ArgumentException>(() => EngineRequestState.RequestStateOf(engineState));

    // Each row: a document's state and waits as JSON, and the request state its commit stores, see docs/reference/authoring-request-engine.md#states.
    public static TheoryData<string, string> Documents => new()
    {
        { """{"state":"new","waits":[{"for":"start","id":"w1.1","on":null,"until":null},{"for":"blocker","id":"w1.2","on":"p1","until":null}]}""", "blocked" },
        { """{"state":"new","waits":[{"for":"blocker","id":"w1.1","on":"p1","until":null}]}""", "blocked" },
        { """{"state":"new","waits":[{"for":"start","id":"w1.1","on":null,"until":null}]}""", "planning" },
        { """{"state":"new","waits":[]}""", "planning" },
        { """{"state":"new"}""", "planning" },
        { """{"state":"planning","waits":[{"for":"blocker","id":"w1.1","on":"p1","until":null}]}""", "planning" },
        { """{"state":"split","waits":[{"for":"parts","id":"w1.1","on":null,"until":null}]}""", "working" },
        { """{"state":"awaitingApproval","waits":[]}""", "awaitingApproval" },
    };

    [Theory]
    [MemberData(nameof(Documents))]
    public void RequestStateOf_a_document_stores_a_new_part_with_an_open_wait_for_a_blocker_as_blocked_and_any_other_by_its_state(string document, string requestState)
    {
        using var parsed = System.Text.Json.JsonDocument.Parse(document);

        Assert.Equal(requestState, EngineRequestState.RequestStateOf(parsed.RootElement));
    }

    [Theory]
    [InlineData("""{}""")]
    [InlineData("""{"state":7}""")]
    [InlineData("""[]""")]
    [InlineData("""{"state":"blocked"}""")]
    public void RequestStateOf_a_document_refuses_a_document_with_no_engine_state(string document)
    {
        using var parsed = System.Text.Json.JsonDocument.Parse(document);

        Assert.Throws<ArgumentException>(() => EngineRequestState.RequestStateOf(parsed.RootElement));
    }

    [Fact]
    public void A_blocked_request_has_not_ended()
    {
        Assert.False(EngineRequestState.Ends("blocked"));
    }

    [Fact]
    public void The_request_states_know_blocked_first_and_no_split()
    {
        Assert.Equal("blocked", AuthoringRequest.States[0]);
        Assert.DoesNotContain("split", AuthoringRequest.States);
        Assert.Equal(["accepted", "noChange"], AuthoringRequest.States.SkipWhile(state => state != "accepted").Take(2));
    }

    [Theory]
    [InlineData("accepted", true)]
    [InlineData("noChange", true)]
    [InlineData("dropped", true)]
    [InlineData("failed", true)]
    [InlineData("blocked", false)]
    [InlineData("ready", false)]
    [InlineData("planning", false)]
    public void Ends_is_true_for_the_states_that_end_a_request(string requestState, bool ends) =>
        Assert.Equal(ends, EngineRequestState.Ends(requestState));

    // A document that waits on the questions of a round, as the conformance cases hold one.
    private static JsonObject Asking(string? stage, string id = "a7.2") => JsonNode.Parse(
        $$"""
        {
          "state": "awaitingApproval",
          "pending": [{ "id": "{{id}}", "kind": "needPerson", "next": null, "reason": "question", "ref": "r1", "text": "The round has questions for a person." }],
          "questions": { "stage": {{(stage is null ? "null" : $"\"{stage}\"")}}, "ref": "r1", "noChange": false,
            "items": [{ "question": "Which close?", "options": ["Read again", "Retry"], "recommended": 1 }] }
        }
        """)!.AsObject();

    [Theory]
    [InlineData("implement")]
    [InlineData("fix")]
    public void OpenQuestions_gives_the_items_of_a_question_of_the_work(string stage)
    {
        var items = EngineRequestState.OpenQuestions(Asking(stage));

        Assert.Equal("Which close?", Assert.Single(items!)!["question"]!.GetValue<string>());
        Assert.Equal("r1", EngineRequestState.OpenQuestionRef(Asking(stage)));
    }

    [Fact]
    public void OpenQuestions_is_null_for_a_plans_questions_and_for_no_need()
    {
        var plan = JsonNode.Parse(
            """{ "state": "awaitingApproval", "pending": [{ "id": "a5.2", "kind": "needPerson", "reason": "question", "ref": "a4.2" }], "plan": { "questions": [{ "question": "Which?" }] } }""")!.AsObject();
        var noNeed = Asking("implement");
        noNeed["pending"] = new JsonArray();

        Assert.Null(EngineRequestState.OpenQuestions(plan));
        Assert.Null(EngineRequestState.OpenQuestions(Asking(null)));
        Assert.Null(EngineRequestState.OpenQuestions(noNeed));
        Assert.Null(EngineRequestState.OpenQuestionRef(plan));
    }

    [Fact]
    public void NewQuestions_gives_the_items_of_a_need_that_the_step_adds_and_none_for_one_already_open()
    {
        var working = JsonNode.Parse("""{ "state": "working", "pending": [] }""")!.AsObject();

        Assert.NotNull(EngineRequestState.NewQuestions(working, Asking("implement")));
        Assert.NotNull(EngineRequestState.NewQuestions(Asking("implement", "a7.2"), Asking("fix", "a9.1")));
        Assert.Null(EngineRequestState.NewQuestions(Asking("implement", "a7.2"), Asking("implement", "a7.2")));
        Assert.Null(EngineRequestState.NewQuestions(Asking("implement"), working));
        Assert.Null(EngineRequestState.NewQuestions(working, Asking(null)));
    }

    private static JsonObject Paused() => JsonNode.Parse(
        """
        {
          "state": "working",
          "pending": [{ "id": "a4.1", "kind": "wait", "next": null, "until": "2026-11-23T16:00:00Z", "wait": "w4.1" }],
          "waits": [{ "for": "usageLimit", "id": "w4.1", "on": null, "until": "2026-11-23T16:00:00Z" }]
        }
        """)!.AsObject();

    [Fact]
    public void PausedUntil_gives_the_wait_s_time_only_when_the_newest_step_is_limited()
    {
        var until = new DateTimeOffset(2026, 11, 23, 16, 0, 0, TimeSpan.Zero);
        var noPending = Paused();
        noPending["pending"] = new JsonArray();

        Assert.Equal(until, EngineRequestState.PausedUntil(Paused(), "limited"));
        Assert.Equal(until, EngineRequestState.PausedUntil(noPending, "limited"));
        Assert.Null(EngineRequestState.PausedUntil(Paused(), "done"));
        Assert.Null(EngineRequestState.PausedUntil(Paused(), null));
        Assert.Null(EngineRequestState.PausedUntil(JsonNode.Parse("""{ "state": "working", "pending": [], "waits": [] }""")!.AsObject(), "limited"));
    }

    [Fact]
    public void Diagnosing_is_true_only_for_a_pending_fix_session_with_checks_to_diagnose()
    {
        static JsonObject Run(string stage, string diagnose) => JsonNode.Parse(
            $$"""{ "state": "fixing", "pending": [{ "id": "a5.1", "kind": "runAgent", "stage": "{{stage}}", "diagnose": {{diagnose}} }] }""")!.AsObject();

        Assert.True(EngineRequestState.Diagnosing(Run("fix", """[{ "check": "build" }]""")));
        Assert.False(EngineRequestState.Diagnosing(Run("fix", "[]")));
        Assert.False(EngineRequestState.Diagnosing(Run("implement", """[{ "check": "build" }]""")));
        Assert.False(EngineRequestState.Diagnosing(JsonNode.Parse("""{ "state": "working", "pending": [] }""")!.AsObject()));
    }

    // Each row: the states of a split request's parts and the state the request reads.
    public static TheoryData<string, string> SplitStates => new()
    {
        { "accepted", "accepted" },
        { "noChange", "noChange" },
        { "dropped", "dropped" },
        { "accepted,dropped,dropped", "accepted" },
        { "noChange,dropped,noChange", "noChange" },
        { "accepted,noChange,dropped", "accepted" },
        { "dropped,dropped", "dropped" },
        { "accepted,blocked,dropped", "working" },
        { "accepted,planning", "working" },
        { "accepted,failed,dropped", "working" },
        { "failed", "working" },
        { "dropped,dropped,failed", "working" },
        { "noChange,ready,accepted", "working" },
    };

    [Theory]
    [MemberData(nameof(SplitStates))]
    public void A_split_request_is_working_while_a_part_has_not_ended_and_then_accepted_before_no_change_before_dropped(string parts, string expected)
    {
        Assert.Equal(expected, EngineRequestState.SplitStateOf(parts.Split(',')));
        Assert.Equal(expected != "working", EngineRequestState.Ends(expected));
    }

    [Fact]
    public void A_split_request_with_no_part_has_no_state_and_no_request_state_is_split()
    {
        Assert.Throws<ArgumentException>(() => EngineRequestState.SplitStateOf([]));
        Assert.DoesNotContain("split", AuthoringRequest.States);
    }
}
