using System.Text.Json.Nodes;
using Axis.Data.Storage;

namespace Axis.Agent.Tests;

public sealed class PlanShapeTests
{
    private static JsonObject Input(Action<JsonObject>? change = null, Action<JsonObject>? changePlan = null)
    {
        var input = new JsonObject
        {
            ["application"] = "PurchaseRequests",
            ["title"] = "Add a cost centre",
            ["plan"] = new JsonObject
            {
                ["summary"] = "Purchases get a cost centre.",
                ["changes"] = new JsonArray("Add a Cost centre field to the purchase form."),
                ["checklist"] = new JsonArray([.. PlanShape.ChecklistItems.Select(item => (JsonNode)new JsonObject { ["item"] = item, ["how"] = "It does." })]),
            },
        };
        changePlan?.Invoke((JsonObject)input["plan"]!);
        change?.Invoke(input);
        return input;
    }

    [Fact]
    public void A_valid_plan_is_accepted_with_all_eight_groups()
    {
        Assert.True(PlanShape.TryRead(Input(), out var title, out var plan, out var error), error);

        Assert.Equal("Add a cost centre", title);
        Assert.Equal(["summary", "questions", "changes", "decisions", "risks", "checks", "checklist", "details"], plan!.Select(pair => pair.Key));
        Assert.Equal("Purchases get a cost centre.", (string?)plan!["summary"]);
        Assert.Empty((JsonArray)plan["questions"]!);
        Assert.Single((JsonArray)plan["changes"]!);
        Assert.Equal(PlanShape.ChecklistItems.Count, ((JsonArray)plan["checklist"]!).Count);
        Assert.False(plan.ContainsKey("noChange"));
    }

    [Fact]
    public void Every_group_of_a_full_plan_is_accepted_and_kept()
    {
        var input = Input(changePlan: plan =>
        {
            plan["questions"] = new JsonArray(new JsonObject { ["question"] = "Which team?", ["options"] = new JsonArray("Sales", "Finance"), ["recommended"] = 2 });
            plan["decisions"] = new JsonArray(new JsonObject { ["decision"] = "Use a list", ["reason"] = "It is shorter." });
            plan["risks"] = new JsonArray("Old purchases have none.");
            plan["checks"] = new JsonArray("A scenario sets a cost centre.");
            plan["details"] = new JsonArray("Edit forms/purchase.json.");
        });

        Assert.True(PlanShape.TryRead(input, out _, out var plan, out var error), error);

        Assert.Equal(2, (int)plan!["questions"]![0]!["recommended"]!);
        Assert.Equal("It is shorter.", (string?)plan["decisions"]![0]!["reason"]);
        Assert.Equal("Old purchases have none.", (string?)plan["risks"]![0]);
        Assert.Equal("Edit forms/purchase.json.", (string?)plan["details"]![0]);
    }

    [Fact]
    public void A_title_of_80_characters_is_accepted_and_one_of_81_is_refused()
    {
        Assert.True(PlanShape.TryRead(Input(input => input["title"] = new string('a', 80)), out _, out _, out _));

        Assert.False(PlanShape.TryRead(Input(input => input["title"] = new string('a', 81)), out _, out var plan, out var error));
        Assert.Null(plan);
        Assert.Contains("80", error);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void A_blank_or_missing_title_is_refused(string? title)
    {
        Assert.False(PlanShape.TryRead(Input(input => input["title"] = title), out _, out _, out var error));
        Assert.Contains("title", error);
    }

    [Fact]
    public void A_plan_with_no_summary_is_refused()
    {
        Assert.False(PlanShape.TryRead(Input(changePlan: plan => plan.Remove("summary")), out _, out _, out var error));
        Assert.Contains("summary", error);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void A_plan_with_no_changes_is_refused(bool listed)
    {
        Assert.False(PlanShape.TryRead(Input(changePlan: plan =>
        {
            if (listed)
            {
                plan["changes"] = new JsonArray();
            }
            else
            {
                plan.Remove("changes");
            }
        }), out _, out _, out var error));
        Assert.Contains("changes", error);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void A_plan_with_no_change_is_accepted_with_empty_or_missing_changes_and_keeps_the_text(bool listed)
    {
        var input = Input(changePlan: plan =>
        {
            plan["noChange"] = "Purchases already have a cost centre.";
            if (listed)
            {
                plan["changes"] = new JsonArray();
            }
            else
            {
                plan.Remove("changes");
            }
        });

        Assert.True(PlanShape.TryRead(input, out _, out var plan, out var error), error);

        Assert.Equal("Purchases already have a cost centre.", (string?)plan!["noChange"]);
        Assert.Empty((JsonArray)plan["changes"]!);
        Assert.Equal(PlanShape.ChecklistItems.Count, ((JsonArray)plan["checklist"]!).Count);
    }

    [Fact]
    public void A_plan_with_changes_and_no_change_is_accepted()
    {
        Assert.True(PlanShape.TryRead(Input(changePlan: plan => plan["noChange"] = "Part of it exists."), out _, out var plan, out var error), error);

        Assert.Single((JsonArray)plan!["changes"]!);
        Assert.Equal("Part of it exists.", (string?)plan["noChange"]);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData(7)]
    public void A_blank_or_wrong_no_change_is_refused_even_with_changes(object noChange)
    {
        var input = Input(changePlan: plan => plan["noChange"] = noChange switch { string text => text, int number => number, _ => null });

        Assert.False(PlanShape.TryRead(input, out _, out var plan, out var error));
        Assert.Null(plan);
        Assert.Contains("noChange", error);
    }

    [Fact]
    public void A_wrong_checklist_is_refused()
    {
        var reworded = Input(changePlan: plan => plan["checklist"]![1]!["item"] = "A change that a module covers uses it.");
        var swapped = Input(changePlan: plan =>
        {
            var checklist = (JsonArray)plan["checklist"]!;
            var first = checklist[0]!;
            checklist.RemoveAt(0);
            checklist.Add(first);
        });
        var short_ = Input(changePlan: plan => ((JsonArray)plan["checklist"]!).RemoveAt(3));
        var missing = Input(changePlan: plan => plan.Remove("checklist"));
        var blankHow = Input(changePlan: plan => plan["checklist"]![2]!["how"] = " ");

        foreach (var input in new[] { reworded, swapped, short_, missing, blankHow })
        {
            Assert.False(PlanShape.TryRead(input, out _, out var plan, out var error));
            Assert.Null(plan);
            Assert.Contains("checklist", error);
        }
    }

    [Fact]
    public void An_unknown_property_is_refused_at_each_level()
    {
        Assert.False(PlanShape.TryRead(Input(input => input["extra"] = 1), out _, out _, out var inputError));
        Assert.Contains("extra", inputError);

        Assert.False(PlanShape.TryRead(Input(changePlan: plan => plan["extra"] = new JsonArray()), out _, out _, out var planError));
        Assert.Contains("extra", planError);

        Assert.False(PlanShape.TryRead(Input(changePlan: plan => plan["checklist"]![0]!["extra"] = "x"), out _, out _, out var entryError));
        Assert.Contains("checklist", entryError);
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(3)]
    public void A_question_recommends_an_option_or_none(int recommended)
    {
        var input = Input(changePlan: plan =>
            plan["questions"] = new JsonArray(new JsonObject { ["question"] = "Which?", ["options"] = new JsonArray("A", "B"), ["recommended"] = recommended }));

        Assert.False(PlanShape.TryRead(input, out _, out _, out var error));
        Assert.Contains("recommended", error);
    }

    [Fact]
    public void A_question_with_no_recommended_number_is_refused_and_zero_means_none()
    {
        var question = () => new JsonObject { ["question"] = "Which?", ["options"] = new JsonArray("A") };
        Assert.False(PlanShape.TryRead(Input(changePlan: plan => plan["questions"] = new JsonArray(question())), out _, out _, out _));

        var none = question();
        none["recommended"] = 0;
        Assert.True(PlanShape.TryRead(Input(changePlan: plan => plan["questions"] = new JsonArray(none)), out _, out _, out var error), error);
    }

    [Fact]
    public void A_group_of_the_wrong_kind_is_refused()
    {
        Assert.False(PlanShape.TryRead(Input(changePlan: plan => plan["risks"] = "One risk."), out _, out _, out var risks));
        Assert.Contains("risks", risks);

        Assert.False(PlanShape.TryRead(Input(changePlan: plan => plan["decisions"] = new JsonArray("Use a list")), out _, out _, out var decisions));
        Assert.Contains("decisions", decisions);

        Assert.False(PlanShape.TryRead(Input(input => input["plan"] = "A plan in words."), out _, out _, out var text));
        Assert.Contains("plan", text);
    }

    [Fact]
    public void A_plan_over_64_KiB_is_refused_and_one_under_it_is_accepted()
    {
        Assert.True(PlanShape.TryRead(Input(changePlan: plan => plan["details"] = new JsonArray(new string('a', 60 * 1024))), out _, out _, out var error), error);

        Assert.False(PlanShape.TryRead(Input(changePlan: plan => plan["details"] = new JsonArray(new string('a', 64 * 1024))), out _, out var plan, out error));
        Assert.Null(plan);
        Assert.Contains("64 KiB", error);
    }

    private static JsonArray Parts(int count, Func<int, int[]>? needs = null) => new([.. Enumerable.Range(1, count).Select(number => (JsonNode)new JsonObject
    {
        ["title"] = $"Supplier part {number}",
        ["summary"] = $"Build part {number} of the suppliers.",
        ["needs"] = new JsonArray([.. (needs?.Invoke(number) ?? (number == 1 ? [] : [number - 1])).Select(need => (JsonNode)need)]),
    })]);

    [Theory]
    [InlineData(2)]
    [InlineData(10)]
    public void Two_to_ten_valid_parts_are_accepted_and_kept_after_the_details(int count)
    {
        Assert.True(PlanShape.TryRead(Input(changePlan: plan => plan["parts"] = Parts(count)), out _, out var plan, out var error), error);

        Assert.Equal(["summary", "questions", "changes", "decisions", "risks", "checks", "checklist", "details", "parts"], plan!.Select(pair => pair.Key));
        var parts = (JsonArray)plan!["parts"]!;
        Assert.Equal(count, parts.Count);
        Assert.Equal("Supplier part 1", (string?)parts[0]!["title"]);
        Assert.Equal("Build part 2 of the suppliers.", (string?)parts[1]!["summary"]);
        Assert.Empty((JsonArray)parts[0]!["needs"]!);
        Assert.Equal([1], ((JsonArray)parts[1]!["needs"]!).Select(need => (int)need!));
    }

    [Fact]
    public void A_part_keeps_several_needs_and_its_trimmed_texts()
    {
        var parts = new JsonArray(
            new JsonObject { ["title"] = " One ", ["summary"] = " First. ", ["needs"] = new JsonArray() },
            new JsonObject { ["title"] = "Two", ["summary"] = "Second.", ["needs"] = new JsonArray(1) },
            new JsonObject { ["title"] = "Three", ["summary"] = "Third.", ["needs"] = new JsonArray(2, 1) });

        Assert.True(PlanShape.TryRead(Input(changePlan: plan => plan["parts"] = parts), out _, out var plan, out var error), error);

        Assert.Equal("One", (string?)plan!["parts"]![0]!["title"]);
        Assert.Equal("First.", (string?)plan["parts"]![0]!["summary"]);
        Assert.Equal([2, 1], ((JsonArray)plan["parts"]![2]!["needs"]!).Select(need => (int)need!));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    [InlineData(11)]
    public void Fewer_than_two_or_more_than_ten_parts_are_refused(int count)
    {
        Assert.False(PlanShape.TryRead(Input(changePlan: plan => plan["parts"] = Parts(count)), out _, out var plan, out var error));

        Assert.Null(plan);
        Assert.Contains("parts", error);
    }

    [Fact]
    public void Parts_that_are_not_a_list_are_refused()
    {
        Assert.False(PlanShape.TryRead(Input(changePlan: plan => plan["parts"] = "Two parts."), out _, out _, out var error));
        Assert.Contains("parts", error);
    }

    [Fact]
    public void A_plan_without_parts_has_no_parts_key()
    {
        Assert.True(PlanShape.TryRead(Input(), out _, out var plan, out var error), error);

        Assert.False(plan!.ContainsKey("parts"));
    }

    [Theory]
    [InlineData("title", null)]
    [InlineData("title", "")]
    [InlineData("title", "   ")]
    [InlineData("summary", null)]
    [InlineData("summary", " ")]
    public void A_part_with_a_blank_title_or_summary_is_refused(string property, string? value)
    {
        var parts = Parts(2);
        parts[1]![property] = value;

        Assert.False(PlanShape.TryRead(Input(changePlan: plan => plan["parts"] = parts), out _, out _, out var error));

        Assert.Contains("Part 2", error);
    }

    [Fact]
    public void A_part_with_a_missing_or_unknown_property_is_refused()
    {
        var missing = Parts(2);
        ((JsonObject)missing[1]!).Remove("needs");
        Assert.False(PlanShape.TryRead(Input(changePlan: plan => plan["parts"] = missing), out _, out _, out var error));
        Assert.Contains("Part 2", error);

        var extra = Parts(2);
        extra[0]!["body"] = "More.";
        Assert.False(PlanShape.TryRead(Input(changePlan: plan => plan["parts"] = extra), out _, out _, out error));
        Assert.Contains("Part 1", error);
    }

    [Theory]
    [InlineData(2, new[] { 2 })]
    [InlineData(2, new[] { 3 })]
    [InlineData(2, new[] { 0 })]
    [InlineData(1, new[] { 1 })]
    [InlineData(3, new[] { 1, 1 })]
    public void A_needs_that_is_not_before_its_part_or_is_repeated_is_refused(int part, int[] needs)
    {
        var parts = Parts(3, number => number == part ? needs : number == 1 ? [] : [number - 1]);

        Assert.False(PlanShape.TryRead(Input(changePlan: plan => plan["parts"] = parts), out _, out var plan, out var error));

        Assert.Null(plan);
        Assert.Contains($"part {part}", error, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void A_needs_that_is_not_a_whole_number_is_refused()
    {
        var parts = Parts(2);
        parts[1]!["needs"] = new JsonArray("1");

        Assert.False(PlanShape.TryRead(Input(changePlan: plan => plan["parts"] = parts), out _, out _, out var error));

        Assert.Contains("part 2", error, StringComparison.OrdinalIgnoreCase);
    }

    [Theory]
    [InlineData("Add a cost centre")]
    [InlineData("ADD A COST CENTRE: forms")]
    [InlineData("  add a cost centre ")]
    [InlineData("Add a cost centre to forms")]
    public void A_part_title_that_is_or_starts_with_the_request_title_is_refused_in_any_case(string title)
    {
        var parts = Parts(2);
        parts[1]!["title"] = title;

        Assert.False(PlanShape.TryRead(Input(changePlan: plan => plan["parts"] = parts), out _, out var plan, out var error));

        Assert.Null(plan);
        Assert.Contains("part 2", error, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void A_part_title_that_only_contains_the_request_title_is_accepted()
    {
        var parts = Parts(2);
        parts[1]!["title"] = "Forms: add a cost centre";

        Assert.True(PlanShape.TryRead(Input(changePlan: plan => plan["parts"] = parts), out _, out _, out var error), error);
    }

    [Fact]
    public void Parts_with_a_no_change_text_are_refused()
    {
        Assert.False(PlanShape.TryRead(Input(changePlan: plan =>
        {
            plan["noChange"] = "Purchases already have a cost centre.";
            plan["parts"] = Parts(2);
        }), out _, out _, out var error));

        Assert.Contains("noChange", error);
    }

    [Fact]
    public void Parts_with_questions_are_refused_and_parts_with_an_empty_list_of_questions_are_accepted()
    {
        var question = new JsonObject { ["question"] = "Which team?", ["options"] = new JsonArray("Sales", "Finance"), ["recommended"] = 1 };
        Assert.False(PlanShape.TryRead(Input(changePlan: plan =>
        {
            plan["questions"] = new JsonArray(question);
            plan["parts"] = Parts(2);
        }), out _, out _, out var error));
        Assert.Contains("questions", error);

        Assert.True(PlanShape.TryRead(Input(changePlan: plan =>
        {
            plan["questions"] = new JsonArray();
            plan["parts"] = Parts(2);
        }), out _, out _, out error), error);
    }

    [Fact]
    public void The_check_the_MCP_server_calls_refuses_parts_as_an_unknown_property()
    {
        var input = Input(changePlan: plan => plan["parts"] = Parts(2));

        Assert.False(AuthoringPlans.TryRead(input["title"], input["plan"], out _, out var plan, out var error));

        Assert.Null(plan);
        Assert.Contains("'parts'", error);
        Assert.True(AuthoringPlans.TryRead(input["title"], input["plan"], out _, out plan, out error, allowParts: true), error);
        Assert.True(plan!.ContainsKey("parts"));
    }

    [Fact]
    public void The_tool_schema_describes_when_a_plan_is_too_large_and_bounds_the_parts()
    {
        var parts = PlanShape.Tool.InputSchema.GetProperty("properties").GetProperty("plan").GetProperty("properties").GetProperty("parts");

        Assert.Equal(2, parts.GetProperty("minItems").GetInt32());
        Assert.Equal(10, parts.GetProperty("maxItems").GetInt32());
        Assert.Contains("too large", parts.GetProperty("description").GetString());
        Assert.Contains("resources alone", parts.GetProperty("description").GetString());
        Assert.False(parts.GetProperty("items").GetProperty("additionalProperties").GetBoolean());
    }

    [Fact]
    public void The_summary_says_what_changes_and_never_how_the_request_is_handled()
    {
        var summary = PlanShape.Tool.InputSchema.GetProperty("properties").GetProperty("plan").GetProperty("properties").GetProperty("summary");

        Assert.Contains("how the request is handled", summary.GetProperty("description").GetString());
    }
}
