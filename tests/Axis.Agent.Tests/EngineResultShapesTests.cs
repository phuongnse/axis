using System.Text.Json.Nodes;
using Axis.Agent.Engine;
using Axis.Configuration.Tests;

namespace Axis.Agent.Tests;

/// <summary>The runner's result of each stage follows the schema that its action names, see <c>docs/reference/model-bindings.md#the-runner</c>.</summary>
public sealed class EngineResultShapesTests
{
    [Fact]
    public void A_review_with_a_blocking_finding_requests_changes_and_maps_its_criteria_findings_and_checklist()
    {
        var review = new JsonObject
        {
            ["outcome"] = "findings",
            ["summary"] = "One thing is wrong.",
            ["findings"] = new JsonArray(
                new JsonObject { ["severity"] = "blocking", ["text"] = "Wrong.", ["file"] = "a.json", ["path"] = "fields/0" },
                new JsonObject { ["severity"] = "suggestion", ["text"] = "Rename it.", ["file"] = null, ["path"] = null }),
            ["criteria"] = new JsonArray(
                new JsonObject { ["check"] = "A scenario covers it.", ["outcome"] = "met", ["note"] = null },
                new JsonObject { ["check"] = "The text has both locales.", ["outcome"] = "notMet", ["note"] = "No German text." },
                new JsonObject { ["check"] = "It is fast.", ["outcome"] = "skipped", ["note"] = "Not measurable." }),
            ["checklist"] = new JsonArray(
                new JsonObject { ["item"] = "One.", ["outcome"] = "met", ["note"] = null },
                new JsonObject { ["item"] = "Two.", ["outcome"] = "notMet", ["note"] = "It is not." },
                new JsonObject { ["item"] = "Three.", ["outcome"] = "skipped", ["note"] = "Not needed." }),
            ["open"] = new JsonArray(),
        };

        var result = EngineResultShapes.Review(review);

        Assert.Equal("request_changes", (string?)result["verdict"]);
        Assert.Equal(["met", "unmet", "unverifiable"], result["criteria"]!.AsArray().Select(entry => (string?)entry!["status"]));
        Assert.Equal("The text has both locales.", (string?)result["criteria"]![1]!["criterion"]);
        Assert.Equal("No German text.", (string?)result["criteria"]![1]!["evidence"]);
        Assert.Equal("", (string?)result["criteria"]![0]!["evidence"]);
        Assert.Equal(["a.json:fields/0", ""], result["findings"]!.AsArray().Select(entry => (string?)entry!["location"]));
        Assert.Equal("Wrong.", (string?)result["findings"]![0]!["body"]);
        Assert.Equal(["met", "not_met", "not_applicable"], result["checklist"]!.AsArray().Select(entry => (string?)entry!["answer"]));
        Assert.Equal([1, 2, 3], result["checklist"]!.AsArray().Select(entry => (int)entry!["number"]!));
    }

    [Fact]
    public void A_review_that_no_model_ran_approves_and_leaves_each_criterion_unverifiable_and_each_checklist_item_not_applicable()
    {
        var result = EngineResultShapes.NotReviewed(["A scenario covers it.", "The text has both locales."]);

        Assert.Equal("approve", (string?)result["verdict"]);
        Assert.Contains("No review ran", (string?)result["summary"], StringComparison.Ordinal);
        Assert.Empty(result["findings"]!.AsArray());
        Assert.Equal(["A scenario covers it.", "The text has both locales."], result["criteria"]!.AsArray().Select(entry => (string?)entry!["criterion"]));
        Assert.All(result["criteria"]!.AsArray(), entry => Assert.Equal("unverifiable", (string?)entry!["status"]));
        Assert.Equal(PlanShape.ChecklistItems.Count, result["checklist"]!.AsArray().Count);
        Assert.All(result["checklist"]!.AsArray(), entry => Assert.Equal("not_applicable", (string?)entry!["answer"]));
    }

    [Fact]
    public void A_plan_maps_its_checks_and_details_and_its_questions_get_a_closes_of_zero()
    {
        var plan = new JsonObject
        {
            ["summary"] = "A plan.",
            ["questions"] = new JsonArray(new JsonObject { ["question"] = "Which?", ["options"] = new JsonArray("A", "B"), ["recommended"] = 1 }),
            ["changes"] = new JsonArray("Change it."),
            ["decisions"] = new JsonArray(),
            ["risks"] = new JsonArray("Risky."),
            ["checks"] = new JsonArray("A scenario."),
            ["checklist"] = new JsonArray(new JsonObject { ["item"] = "One.", ["how"] = "It does." }),
            ["details"] = new JsonArray("Note."),
        };

        var result = EngineResultShapes.Plan(plan);

        Assert.Equal(["A scenario."], result["acceptance_criteria"]!.AsArray().Select(entry => (string?)entry));
        Assert.Equal(["Note."], result["implementation_notes"]!.AsArray().Select(entry => (string?)entry));
        Assert.Equal(0, (int)result["questions"]![0]!["closes"]!);
        Assert.Equal("Which?", (string?)result["questions"]![0]!["question"]);
        Assert.Equal("It does.", (string?)result["checklist"]![0]!["how"]);
        JsonAssert.Equal(plan["changes"]!, result["changes"]!);
        Assert.NotSame(plan["changes"], result["changes"]);
        Assert.Equal("", (string?)result["no_change"]);
    }

    [Fact]
    public void A_plan_with_a_no_change_text_gives_it_as_no_change_and_an_empty_list_of_changes()
    {
        var plan = new JsonObject
        {
            ["summary"] = "A plan.",
            ["questions"] = new JsonArray(),
            ["changes"] = new JsonArray(),
            ["decisions"] = new JsonArray(),
            ["risks"] = new JsonArray(),
            ["checks"] = new JsonArray(),
            ["checklist"] = new JsonArray(new JsonObject { ["item"] = "One.", ["how"] = "It does." }),
            ["details"] = new JsonArray(),
            ["noChange"] = "Purchases already have a cost centre.",
        };

        var result = EngineResultShapes.Plan(plan);

        Assert.Equal("Purchases already have a cost centre.", (string?)result["no_change"]);
        Assert.Empty(result["changes"]!.AsArray());
    }

    [Fact]
    public void A_plan_with_parts_is_too_large_and_maps_them_to_a_split()
    {
        var plan = Plan();
        plan["parts"] = new JsonArray(
            new JsonObject { ["title"] = "Suppliers", ["summary"] = "Add suppliers.", ["needs"] = new JsonArray() },
            new JsonObject { ["title"] = "Purchases", ["summary"] = "Link purchases to suppliers.", ["needs"] = new JsonArray(1) },
            new JsonObject { ["title"] = "Report", ["summary"] = "Report spend by supplier.", ["needs"] = new JsonArray(1, 2) });

        var result = EngineResultShapes.Plan(plan);

        Assert.True((bool)result["too_large"]!);
        var split = result["split"]!.AsArray();
        Assert.Equal(["Suppliers", "Purchases", "Report"], split.Select(entry => (string?)entry!["title"]));
        Assert.Equal(["Add suppliers.", "Link purchases to suppliers.", "Report spend by supplier."], split.Select(entry => (string?)entry!["body"]));
        Assert.Equal([[], [1], [1, 2]], split.Select(entry => entry!["depends_on"]!.AsArray().Select(need => (int)need!).ToArray()));
        Assert.All(split, entry => Assert.Equal(["title", "body", "depends_on"], entry!.AsObject().Select(pair => pair.Key)));
        Assert.NotSame(plan["parts"]![2]!["needs"], split[2]!["depends_on"]);
    }

    [Fact]
    public void A_plan_without_parts_is_not_too_large_and_has_an_empty_split()
    {
        var result = EngineResultShapes.Plan(Plan());

        Assert.False((bool)result["too_large"]!);
        Assert.Empty(result["split"]!.AsArray());
    }

    private static JsonObject Plan() => new()
    {
        ["summary"] = "A plan.",
        ["questions"] = new JsonArray(),
        ["changes"] = new JsonArray("Change it."),
        ["decisions"] = new JsonArray(),
        ["risks"] = new JsonArray(),
        ["checks"] = new JsonArray(),
        ["checklist"] = new JsonArray(new JsonObject { ["item"] = "One.", ["how"] = "It does." }),
        ["details"] = new JsonArray(),
    };
}
