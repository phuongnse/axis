using System.Text.Json.Nodes;
using Axis.Agent.Engine;
using Axis.Configuration.Tests;
using Axis.Data.Engine;

namespace Axis.Agent.Tests;

/// <summary>
/// The <c>prompt</c> request of the engine's turn carries Axis's checklist, the words and workspace that may reach the model, the plan, the request text and the comments,
/// see <c>docs/reference/authoring-request-engine.md#axiss-policies</c> and <c>docs/reference/authoring-requests.md#what-reaches-the-model</c>.
/// </summary>
public sealed class EnginePromptsTests
{
    private const string Text = "Add a cost centre to purchases.\nKeep the old view.";
    private const string Plan = "{\"summary\":\"Purchases get a cost centre.\"}";

    private static readonly Guid _requestId = Guid.Parse("c3a1f4d2-0b7e-4a52-8e91-5d7b6a2f1c40");
    private static readonly EngineSettings _settings = EngineSettings.Load(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build());

    [Fact]
    public void The_request_carries_the_checklist_in_order_word_for_word_and_the_stage_of_the_action()
    {
        var request = Request("implement", Document(), Action("implement"), ["Make it blue."]);

        Assert.Equal("implement", request["stage"]!.GetValue<string>());
        Assert.Equal(PlanShape.ChecklistItems, request["policies"]!["checklist"]!.AsArray().Select(item => item!.GetValue<string>()));
        Assert.Equal(4, PlanShape.ChecklistItems.Count);
    }

    [Fact]
    public void A_stage_after_the_plan_carries_the_plan_the_request_text_and_the_comments_oldest_first_with_the_role_as_author()
    {
        var request = Request("implement", Document(), Action("implement"), ["Make it blue.", "Then make it green."]);
        var inputs = request["inputs"]!;

        Assert.Equal(Plan, inputs["plan"]!.GetValue<string>());
        Assert.Equal(Text, inputs["item"]!["body"]!.GetValue<string>());
        Assert.Equal("Add a cost centre to purchases.", inputs["item"]!["title"]!.GetValue<string>());
        Assert.Equal(["Make it blue.", "Then make it green."], inputs["discussion"]!["item"]!.AsArray().Select(entry => entry!["text"]!.GetValue<string>()));
        Assert.All(inputs["discussion"]!["item"]!.AsArray(), entry => Assert.Equal("the author", entry!["author"]!.GetValue<string>()));
        Assert.Contains("Axis", request["words"]!["systemName"]!.GetValue<string>(), StringComparison.Ordinal);
        Assert.Equal(["compile", "packages", "scenarios"], inputs["workspace"]!["checks"]!.AsArray().Select(check => check!["name"]!.GetValue<string>()));
    }

    [Fact]
    public void The_plan_stage_carries_the_earlier_plan_as_previousPlan_with_the_comments_that_asked_for_another_plan()
    {
        var request = Request("plan", Document(), Action("plan"), ["Not for the change comments."], planChanges: ["Plan it smaller."]);
        var inputs = request["inputs"]!;

        Assert.Null(inputs["plan"]);
        Assert.Equal(Plan, inputs["previousPlan"]!["text"]!.GetValue<string>());
        Assert.Equal(["Plan it smaller."], inputs["discussion"]!["item"]!.AsArray().Select(entry => entry!["text"]!.GetValue<string>()));
        Assert.Null(inputs["diff"]);
    }

    [Fact]
    public void Every_stage_after_the_plan_carries_the_comments_as_notes_oldest_first_and_the_plan_stage_and_a_request_without_comments_carry_empty_notes()
    {
        const string expected = "The author asked for these changes, oldest first:\n- Make it blue.\n- Then make it green.";

        foreach (var stage in new[] { "implement", "fix", "review" })
        {
            var request = Request(stage, Document(), Action(stage), ["Make it blue.", "Then make it green."]);

            Assert.Equal(expected, request["inputs"]!["notes"]!.GetValue<string>());
            Assert.Equal("", Request(stage, Document(), Action(stage), [])["inputs"]!["notes"]!.GetValue<string>());
        }

        var plan = Request("plan", Document(), Action("plan"), ["Not for the change comments."], planChanges: ["Plan it smaller."]);

        Assert.Equal("", plan["inputs"]!["notes"]!.GetValue<string>());
    }

    [Fact]
    public void A_fix_round_and_a_review_carry_the_diff_note_and_the_failed_checks_of_the_latest_check()
    {
        const string latest = """{"compile":{"outcome":"failed","diagnostics":[{"code":"AXC0001"}]},"packages":{"outcome":"notRun","items":[]},"scenarios":{"outcome":"passed","items":[]}}""";

        foreach (var stage in new[] { "fix", "review" })
        {
            var request = Request(stage, Document(), Action(stage), [], checks: latest);
            var results = request["inputs"]!["checks"]!["results"]!.AsArray();

            Assert.Equal(["compile", "scenarios"], results.Select(result => result!["name"]!.GetValue<string>()));
            Assert.False(results[0]!["passed"]!.GetValue<bool>());
            Assert.Contains("AXC0001", results[0]!["output"]!.GetValue<string>(), StringComparison.Ordinal);
            Assert.True(results[1]!["passed"]!.GetValue<bool>());
            Assert.Contains("diff_draft", request["inputs"]!["diff"]!["text"]!.GetValue<string>(), StringComparison.Ordinal);
        }
    }

    [Fact]
    public void A_fix_round_that_diagnoses_names_the_checks_to_diagnose_with_the_signature_the_document_keeps()
    {
        var document = Document();
        document["rounds"] = new JsonObject { ["signatures"] = new JsonArray("compile: AXC0071", "scenarios: failed") };
        var action = Action("fix");
        action["diagnose"] = new JsonArray("compile", "packages");

        var request = EnginePrompts.Request(document, action, Build("fix", [], [], null, Text), _settings);

        var diagnose = request["inputs"]!["checks"]!["diagnose"]!.AsArray();
        Assert.Equal(["compile", "packages"], diagnose.Select(check => check!["name"]!.GetValue<string>()));
        Assert.Equal(["compile: AXC0071", "packages"], diagnose.Select(check => check!["signature"]!.GetValue<string>()));
        Assert.Null(Request("review", document, Action("review"), [])["inputs"]!["checks"]!["diagnose"]);
    }

    [Fact]
    public void The_request_holds_the_document_and_the_plan_stage_names_the_implement_time()
    {
        var document = Document();
        var request = Request("plan", document, Action("plan"), []);

        JsonAssert.Equal(document, request["state"]);
        Assert.Equal(_settings.RequestTimeout.TotalSeconds, request["policies"]!["budgets"]!["implement"]!["seconds"]!.GetValue<long>());
    }

    [Fact]
    public void The_title_is_cut_to_eighty_characters_and_an_action_without_a_stage_is_refused()
    {
        var long80 = new string('a', 200);
        var request = Request("implement", Document(), Action("implement"), [], text: long80);

        Assert.Equal(80, request["inputs"]!["item"]!["title"]!.GetValue<string>().Length);
        Assert.Throws<ArgumentException>(() => EnginePrompts.Request(Document(), new JsonObject { ["kind"] = "runAgent" }, Build("implement", [], [], null, Text), _settings));
    }

    private static JsonObject Request(
        string stage, JsonObject document, JsonObject action, IReadOnlyList<string> changes, IReadOnlyList<string>? planChanges = null, string? checks = null, string text = Text) =>
        EnginePrompts.Request(document, action, Build(stage, changes, planChanges ?? [], checks, text), _settings);

    // The request row as the claim reads it. It holds no name of a person, so the prompt request can hold none.
    private static AuthoringRequestToWork Build(string stage, IReadOnlyList<string> changes, IReadOnlyList<string> planChanges, string? checks, string text) =>
        new(
            _requestId,
            stage == "plan" ? "planning" : "working",
            DateTimeOffset.Parse("2026-12-01T09:00:00Z", System.Globalization.CultureInfo.InvariantCulture),
            Guid.NewGuid(),
            text,
            Plan,
            null,
            planChanges,
            stage is "fix" or "review" ? Guid.NewGuid() : null,
            checks,
            0,
            null,
            ChangeRequests: changes);

    private static JsonObject Document() => new() { ["state"] = "working", ["revision"] = 3, ["pending"] = new JsonArray() };

    private static JsonObject Action(string stage) => new() { ["id"] = "a-1", ["kind"] = "runAgent", ["stage"] = stage };
}
