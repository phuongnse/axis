using System.Text.Json.Nodes;

namespace Axis.Agent.Tests;

/// <summary>The review's shape, see <c>docs/reference/authoring-requests.md#states</c>.</summary>
public sealed class ReviewShapeTests
{
    private static readonly string[] _checks = ["A scenario sets a cost centre.", "A scenario refuses a blank one."];

    private static JsonObject Finding(string severity) => new() { ["severity"] = severity, ["text"] = "The finance scenario is missing.", ["file"] = null, ["path"] = null };

    private static JsonObject Answer(Action<JsonObject>? change = null, string severity = "suggestion", bool withFinding = false)
    {
        var answer = new JsonObject
        {
            ["outcome"] = severity == "blocking" ? "findings" : "passed",
            ["summary"] = "The draft does the request.",
            ["findings"] = new JsonArray(withFinding || severity == "blocking" ? [Finding(severity)] : []),
            ["criteria"] = new JsonArray([.. _checks.Select(check => (JsonNode)new JsonObject { ["check"] = check, ["outcome"] = "met", ["note"] = null })]),
            ["checklist"] = new JsonArray([.. PlanShape.ChecklistItems.Select(item => (JsonNode)new JsonObject { ["item"] = item, ["outcome"] = "met", ["note"] = null })]),
        };
        change?.Invoke(answer);
        return answer;
    }

    private static bool Read(JsonObject answer, out JsonObject? review, out string? error, IReadOnlyList<string>? checks = null) =>
        ReviewShape.TryRead(answer.ToJsonString(), checks ?? _checks, out review, out error);

    [Fact]
    public void A_review_with_a_blocking_finding_has_the_outcome_findings_and_no_open_findings()
    {
        Assert.True(Read(Answer(severity: "blocking"), out var review, out var error), error);
        Assert.NotNull(review);

        Assert.Equal(["outcome", "summary", "findings", "criteria", "checklist", "open"], review.Select(pair => pair.Key));
        Assert.Equal("findings", (string?)review["outcome"]);
        Assert.Equal("blocking", (string?)review["findings"]![0]!["severity"]);
        Assert.Empty((JsonArray)review["open"]!);
    }

    [Fact]
    public void A_review_with_only_suggestions_has_the_outcome_passed_and_holds_them_in_open()
    {
        Assert.True(Read(Answer(withFinding: true), out var review, out var error), error);
        Assert.NotNull(review);

        Assert.Equal("passed", (string?)review["outcome"]);
        var open = Assert.Single((JsonArray)review["open"]!);
        Assert.Equal("suggestion", (string?)open!["severity"]);
        Assert.Equal("The finance scenario is missing.", (string?)open["text"]);
    }

    [Fact]
    public void A_review_with_no_findings_passes_with_nothing_open()
    {
        Assert.True(Read(Answer(), out var review, out var error), error);
        Assert.NotNull(review);

        Assert.Equal("passed", (string?)review["outcome"]);
        Assert.Empty((JsonArray)review["open"]!);
    }

    [Fact]
    public void A_plan_without_checks_has_a_review_with_no_criteria()
    {
        Assert.True(Read(Answer(answer => answer["criteria"] = new JsonArray()), out var review, out var error, checks: []), error);
        Assert.NotNull(review);

        Assert.Empty((JsonArray)review["criteria"]!);
    }

    [Theory]
    [InlineData("```json\n{0}\n```")]
    [InlineData("```\n{0}\n```")]
    [InlineData("  \n```JSON\n{0}\n```\n  ")]
    public void An_answer_in_one_fenced_block_is_accepted(string template)
    {
        var text = template.Replace("{0}", Answer().ToJsonString(), StringComparison.Ordinal);

        Assert.True(ReviewShape.TryRead(text, _checks, out var review, out var error), error);
        Assert.NotNull(review);
        Assert.Equal("passed", (string?)review["outcome"]);
    }

    [Theory]
    [InlineData("PASSED")]
    [InlineData("")]
    [InlineData("[]")]
    [InlineData("Here it is: {}")]
    public void A_text_that_is_not_one_json_object_is_refused(string text)
    {
        Assert.False(ReviewShape.TryRead(text, _checks, out var review, out var error));
        Assert.Null(review);
        Assert.NotNull(error);
    }

    [Fact]
    public void Text_around_a_fenced_block_is_refused()
    {
        var text = "Here is the review:\n```json\n" + Answer().ToJsonString() + "\n```";

        Assert.False(ReviewShape.TryRead(text, _checks, out _, out _));
    }

    [Theory]
    [InlineData("open")]
    [InlineData("extra")]
    public void An_unknown_property_of_the_answer_is_refused(string name)
    {
        Assert.False(Read(Answer(answer => answer[name] = new JsonArray()), out var review, out var error));
        Assert.Null(review);
        Assert.Contains(name, error);
    }

    [Fact]
    public void An_unknown_property_of_a_finding_is_refused()
    {
        Assert.False(Read(Answer(answer => ((JsonObject)answer["findings"]![0]!)["fix"] = "Add it.", severity: "blocking"), out _, out var error));
        Assert.Contains("finding", error);
    }

    [Fact]
    public void A_wrong_severity_is_refused()
    {
        var answer = Answer(severity: "blocking");
        ((JsonObject)answer["findings"]![0]!)["severity"] = "major";

        Assert.False(Read(answer, out _, out var error));
        Assert.Contains("severity", error);
    }

    [Fact]
    public void A_finding_without_a_file_property_is_refused()
    {
        var answer = Answer(severity: "blocking");
        ((JsonObject)answer["findings"]![0]!).Remove("file");

        Assert.False(Read(answer, out _, out _));
    }

    [Fact]
    public void A_finding_may_name_a_file_and_a_path()
    {
        var answer = Answer(severity: "blocking");
        ((JsonObject)answer["findings"]![0]!)["file"] = "forms/purchase.json";
        ((JsonObject)answer["findings"]![0]!)["path"] = "fields/costCentre";

        Assert.True(Read(answer, out var review, out var error), error);
        Assert.NotNull(review);
        Assert.Equal("forms/purchase.json", (string?)review["findings"]![0]!["file"]);
        Assert.Equal("fields/costCentre", (string?)review["findings"]![0]!["path"]);
    }

    [Fact]
    public void A_blank_summary_is_refused()
    {
        Assert.False(Read(Answer(answer => answer["summary"] = " "), out _, out var error));
        Assert.Contains("summary", error);
    }

    [Fact]
    public void A_criteria_count_that_differs_from_the_plans_checks_is_refused()
    {
        Assert.False(Read(Answer(answer => ((JsonArray)answer["criteria"]!).RemoveAt(1)), out _, out var error));
        Assert.Contains("criteria", error);

        Assert.False(Read(Answer(), out _, out _, checks: ["Only one check."]));
    }

    [Fact]
    public void A_criterion_whose_check_is_not_the_plans_check_word_for_word_is_refused()
    {
        Assert.False(Read(Answer(answer => ((JsonObject)answer["criteria"]![0]!)["check"] = "A scenario sets a cost centre"), out _, out var error));
        Assert.Contains("A scenario sets a cost centre.", error);
    }

    [Fact]
    public void A_checklist_with_a_wrong_count_is_refused()
    {
        Assert.False(Read(Answer(answer => ((JsonArray)answer["checklist"]!).RemoveAt(3)), out _, out var error));
        Assert.Contains("checklist", error);
    }

    [Fact]
    public void A_checklist_item_that_is_not_Axiss_item_word_for_word_is_refused()
    {
        Assert.False(Read(Answer(answer => ((JsonObject)answer["checklist"]![2]!)["item"] = "Each behaviour has a scenario."), out _, out var error));
        Assert.Contains(PlanShape.ChecklistItems[2], error);
    }

    [Fact]
    public void An_outcome_that_is_not_met_notMet_or_skipped_is_refused()
    {
        Assert.False(Read(Answer(answer => ((JsonObject)answer["checklist"]![0]!)["outcome"] = "failed"), out _, out var error));
        Assert.Contains("outcome", error);
    }

    [Theory]
    [InlineData("criteria", "check")]
    [InlineData("checklist", "item")]
    public void A_met_entry_with_an_unknown_property_instead_of_a_note_is_refused(string name, string key)
    {
        Assert.False(
            Read(
                Answer(answer =>
                {
                    var entry = (JsonObject)answer[name]![0]!;
                    var text = (string)entry[key]!;
                    answer[name]![0] = new JsonObject { [key] = text, ["outcome"] = "met", ["notes"] = "x" };
                }),
                out _,
                out var error));
        Assert.Contains(name, error);
    }

    [Fact]
    public void A_met_entry_with_a_note_is_refused()
    {
        Assert.False(Read(Answer(answer => ((JsonObject)answer["criteria"]![0]!)["note"] = "Fine."), out _, out var error));
        Assert.Contains("null", error);
    }

    [Theory]
    [InlineData("notMet")]
    [InlineData("skipped")]
    public void A_not_met_or_skipped_entry_needs_a_note_and_keeps_it(string outcome)
    {
        Assert.False(Read(Answer(answer => ((JsonObject)answer["criteria"]![0]!)["outcome"] = outcome), out _, out _));

        Assert.True(
            Read(
                Answer(answer =>
                {
                    ((JsonObject)answer["criteria"]![0]!)["outcome"] = outcome;
                    ((JsonObject)answer["criteria"]![0]!)["note"] = "It could not be checked.";
                }),
                out var review,
                out var error),
            error);
        Assert.NotNull(review);
        Assert.Equal(outcome, (string?)review["criteria"]![0]!["outcome"]);
        Assert.Equal("It could not be checked.", (string?)review["criteria"]![0]!["note"]);
    }

    [Fact]
    public void An_outcome_passed_with_a_blocking_finding_is_refused()
    {
        Assert.False(Read(Answer(answer => answer["outcome"] = "passed", severity: "blocking"), out _, out var error));
        Assert.Contains("findings", error);
    }

    [Fact]
    public void An_outcome_findings_without_a_blocking_finding_is_refused()
    {
        Assert.False(Read(Answer(answer => answer["outcome"] = "findings", withFinding: true), out _, out var error));
        Assert.Contains("passed", error);
    }

    [Fact]
    public void PlanChecks_reads_the_checks_of_a_plan_and_gives_none_for_a_plan_without_them()
    {
        Assert.Equal(["One.", "Two."], ReviewShape.PlanChecks("""{"summary":"A plan.","checks":["One.","Two."]}"""));
        Assert.Empty(ReviewShape.PlanChecks("""{"summary":"A plan."}"""));
        Assert.Empty(ReviewShape.PlanChecks(null));
        Assert.Empty(ReviewShape.PlanChecks("A plan in words."));
    }

    [Fact]
    public void The_schema_refuses_other_properties_and_fixes_the_counts_of_criteria_and_checklist()
    {
        var schema = ReviewShape.Schema(_checks);

        Assert.False((bool)schema["additionalProperties"]!);
        Assert.Equal(["outcome", "summary", "findings", "criteria", "checklist"], ((JsonArray)schema["required"]!).Select(node => (string?)node));
        var criteria = schema["properties"]!["criteria"]!;
        Assert.Equal(_checks.Length, (int)criteria["minItems"]!);
        Assert.Equal(_checks.Length, (int)criteria["maxItems"]!);
        var checklist = schema["properties"]!["checklist"]!;
        Assert.Equal(PlanShape.ChecklistItems.Count, (int)checklist["minItems"]!);
        Assert.Equal(PlanShape.ChecklistItems.Count, (int)checklist["maxItems"]!);
        Assert.False((bool)schema["properties"]!["findings"]!["items"]!["additionalProperties"]!);
    }
}
