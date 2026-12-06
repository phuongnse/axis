using System.Text;
using System.Text.Json.Nodes;
using Axis.Agent.Engine;
using Axis.Configuration.Releases;
using Axis.Data.Engine;

namespace Axis.Agent.Tests;

/// <summary>The engine state document that an open request gets, see <c>docs/reference/authoring-request-engine.md#moving-open-requests</c>.</summary>
public sealed class EngineStateDocumentTests
{
    private static readonly Guid _id = Guid.Parse("0197a6c2-5b1e-7c3a-9d41-6f2b8e0a1c55");
    private static readonly Guid _draft = Guid.Parse("0197a6c2-9f00-7a11-8b22-3c44d55e6677");

    private const string Plan =
        """
        { "summary": "Add a field.", "questions": [{ "question": "Which label?", "options": ["Name", "Title"], "recommended": 2 }],
          "changes": ["Add the field."], "decisions": [], "risks": [], "checks": ["The form shows it.", "The list shows it."], "checklist": [], "details": [] }
        """;

    public static TheoryData<string> OpenStates => [.. EngineStateDocument.OpenStates];

    [Theory]
    [MemberData(nameof(OpenStates))]
    public void Each_open_state_gives_the_engine_state_of_the_same_name_with_the_round_the_tokens_and_the_draft(string state)
    {
        var document = EngineStateDocument.FromRequest(new AuthoringRequestToMove(_id, state, _draft, Plan, 2, 12_345, false, 1));

        Assert.Equal(state, document["state"]!.GetValue<string>());
        Assert.Equal(1, document["schemaVersion"]!.GetValue<int>());
        Assert.Equal(1, document["revision"]!.GetValue<int>());
        Assert.Equal(_id.ToString("D"), document["item"]!.GetValue<string>());
        Assert.Equal(_draft.ToString("D"), document["change"]!["id"]!.GetValue<string>());
        Assert.Equal(2, document["rounds"]!["started"]!.GetValue<int>());
        Assert.Equal(2, document["rounds"]!["counted"]!.GetValue<int>());
        Assert.Equal(1, document["rounds"]!["conflicts"]!.GetValue<int>());
        Assert.Equal(12_345, document["used"]!["tokens"]!["input"]!.GetValue<long>());
        Assert.Equal(0, document["used"]!["tokens"]!["output"]!.GetValue<int>());
        Assert.Equal(0, document["used"]!["seconds"]!.GetValue<int>());
        Assert.Null(document["used"]!["since"]);
        Assert.Equal(2, document["plan"]!["criteria"]!.GetValue<int>());
        Assert.Equal(state is not ("planning" or "awaitingApproval"), document["plan"]!["approved"]!.GetValue<bool>());
        Assert.Empty(document["policies"]!.AsObject());
    }

    [Fact]
    public void A_request_with_no_draft_has_no_change_and_one_with_no_plan_has_no_plan()
    {
        var document = EngineStateDocument.FromRequest(new AuthoringRequestToMove(_id, "planning", null, null, 0, 0, false, 0));

        Assert.Null(document["change"]);
        Assert.Null(document["plan"]);
        Assert.Null(document["attention"]);
    }

    [Fact]
    public void A_request_that_waits_for_approval_asks_the_person_to_answer_the_questions_or_to_approve()
    {
        var withQuestions = EngineStateDocument.FromRequest(new AuthoringRequestToMove(_id, "awaitingApproval", _draft, Plan, 0, 0, false, 0));
        var without = EngineStateDocument.FromRequest(new AuthoringRequestToMove(_id, "awaitingApproval", _draft, """{ "summary": "x", "checks": [] }""", 0, 0, false, 0));

        Assert.Equal("question", withQuestions["attention"]!["reason"]!.GetValue<string>());
        Assert.Equal(withQuestions["plan"]!["text"]!["ref"]!.GetValue<string>(), withQuestions["attention"]!["ref"]!.GetValue<string>());
        Assert.Equal(["Name", "Title"], withQuestions["plan"]!["questions"]![0]!["options"]!.AsArray().Select(option => option!.GetValue<string>()));
        Assert.Equal(2, withQuestions["plan"]!["questions"]![0]!["recommended"]!.GetValue<int>());
        Assert.Equal("approval", without["attention"]!["reason"]!.GetValue<string>());
        Assert.Empty(without["plan"]!["questions"]!.AsArray());
    }

    [Fact]
    public void A_ready_request_waits_for_the_authors_accept_unless_it_asked_for_auto_accept()
    {
        var author = EngineStateDocument.FromRequest(new AuthoringRequestToMove(_id, "ready", _draft, Plan, 0, 0, false, 0));
        var auto = EngineStateDocument.FromRequest(new AuthoringRequestToMove(_id, "ready", _draft, Plan, 0, 0, true, 0));

        Assert.Equal("accept", author["attention"]!["reason"]!.GetValue<string>());
        Assert.Equal("ready", auto["state"]!.GetValue<string>());
        Assert.Null(auto["attention"]);
    }

    [Theory]
    [InlineData("accepted")]
    [InlineData("dropped")]
    [InlineData("failed")]
    [InlineData("nowhere")]
    public void A_state_that_is_not_open_is_refused(string state) =>
        Assert.Throws<ArgumentException>(() => EngineStateDocument.FromRequest(new AuthoringRequestToMove(_id, state, null, null, 0, 0, false, 0)));

    [Fact]
    public void A_request_that_waits_for_approval_with_no_plan_is_refused()
    {
        Assert.Throws<ArgumentException>(() => EngineStateDocument.FromRequest(new AuthoringRequestToMove(_id, "awaitingApproval", null, null, 0, 0, false, 0)));
    }

    [Fact]
    public void A_typical_plan_gives_a_document_far_under_the_size_limit()
    {
        var plan = new JsonObject
        {
            ["summary"] = new string('s', 500),
            ["questions"] = new JsonArray(Enumerable.Range(0, 3).Select(n => (JsonNode)new JsonObject
            {
                ["question"] = new string('q', 400),
                ["options"] = new JsonArray("a", "b", "c"),
                ["recommended"] = 1,
            }).ToArray()),
            ["checks"] = new JsonArray(Enumerable.Range(0, 20).Select(n => (JsonNode)JsonValue.Create(new string('c', 200))!).ToArray()),
        };

        var document = EngineStateDocument.FromRequest(new AuthoringRequestToMove(_id, "awaitingApproval", _draft, plan.ToJsonString(), 3, 900_000, false, 2));

        using var parsed = System.Text.Json.JsonDocument.Parse(document.ToJsonString());
        Assert.True(Encoding.UTF8.GetByteCount(JsonCanonicalizer.Canonicalize(parsed.RootElement)) < AuthoringRequestStore.MaxEngineStateBytes / 10);
    }
}
