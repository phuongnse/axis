using System.Text.Json.Nodes;
using Axis.Agent.Engine;
using Axis.Configuration.Tests;

namespace Axis.Agent.Tests;

/// <summary>
/// A finished <c>runAgent</c> action gives the request a step row and, for a plan, its plan and title, see <c>docs/reference/authoring-requests.md#steps</c> and
/// <c>docs/reference/authoring-request-engine.md#actions</c>.
/// </summary>
public sealed class RunAgentStepsTests
{
    [Theory]
    [InlineData("plan", "plan")]
    [InlineData("implement", "work")]
    [InlineData("review", "review")]
    [InlineData("fix", "fix")]
    public void Each_stage_has_its_own_kind_and_its_tokens_are_input_cached_and_output(string stage, string kind)
    {
        var step = RunAgentSteps.StepOf(stage, Answer(output: new JsonObject(), review: stage == "review" ? Review("passed") : null));

        Assert.Equal(kind, step.Kind);
        Assert.Equal(60 + 40 + 20, step.Tokens);
        Assert.True(step.Finished);
        Assert.Null(step.Messages);
    }

    [Fact]
    public void A_step_holds_the_model_messages_of_its_session()
    {
        const string messages = """[{"role":"user","content":[{"type":"text","text":"Plan it."}]}]""";

        Assert.Equal(messages, RunAgentSteps.StepOf("plan", Answer(output: new JsonObject(), plan: new JsonObject(), title: "A title", messages: messages)).Messages);
        Assert.Null(RunAgentSteps.StepOf("plan", Answer(output: null, timedOut: true)).Messages);
    }

    [Fact]
    public void A_step_holds_the_model_of_its_answer_and_none_when_the_answer_has_none()
    {
        Assert.Equal("model-1", RunAgentSteps.StepOf("implement", Answer(output: new JsonObject(), model: "model-1")).Model);
        Assert.Null(RunAgentSteps.StepOf("implement", Answer(output: new JsonObject())).Model);
    }

    [Theory]
    [InlineData("runAgent", "plan", "plan")]
    [InlineData("runAgent", "implement", "work")]
    [InlineData("runAgent", "review", "review")]
    [InlineData("runAgent", "fix", "fix")]
    [InlineData("runChecks", null, "check")]
    [InlineData("accept", null, "accept")]
    [InlineData("publish", null, "work")]
    [InlineData("updateChange", null, "work")]
    [InlineData("replaceChange", null, "work")]
    [InlineData("close", null, null)]
    [InlineData("cancel", null, null)]
    [InlineData("wait", null, null)]
    public void An_action_has_the_kind_of_the_step_it_belongs_to_or_none(string kind, string? stage, string? expected)
    {
        var action = new JsonObject { ["id"] = "a1.1", ["kind"] = kind };
        if (stage is not null)
        {
            action["stage"] = stage;
        }

        Assert.Equal(expected, RunAgentSteps.StepKindOf(action));
    }

    [Fact]
    public void A_stage_the_agent_host_does_not_run_has_no_step_row()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => RunAgentSteps.StepOf("split", Answer(output: new JsonObject())));
    }

    [Fact]
    public void A_plan_with_output_has_no_outcome_and_gives_its_plan_and_title()
    {
        var answer = Answer(output: new JsonObject(), plan: new JsonObject { ["summary"] = "A plan." }, title: "A title");

        Assert.Null(RunAgentSteps.StepOf("plan", answer).Outcome);
        Assert.Equal(("""{"summary":"A plan."}""", "A title"), RunAgentSteps.PlanOf("plan", answer));
    }

    [Theory]
    [InlineData("implement")]
    [InlineData("review")]
    [InlineData("fix")]
    public void Another_stage_gives_no_plan_and_a_plan_without_a_title_gives_none(string stage)
    {
        Assert.Null(RunAgentSteps.PlanOf(stage, Answer(output: new JsonObject(), plan: new JsonObject(), title: "A title")));
        Assert.Null(RunAgentSteps.PlanOf("plan", Answer(output: new JsonObject(), plan: new JsonObject())));
        Assert.Null(RunAgentSteps.PlanOf("plan", Answer(output: null)));
    }

    [Theory]
    [InlineData("plan", "noPlan")]
    [InlineData("implement", "unfinished")]
    [InlineData("review", "unfinished")]
    [InlineData("fix", "unfinished")]
    public void A_session_without_output_is_no_plan_for_a_plan_and_unfinished_for_another_stage(string stage, string outcome)
    {
        Assert.Equal(outcome, RunAgentSteps.StepOf(stage, Answer(output: null)).Outcome);
    }

    [Theory]
    [InlineData("plan")]
    [InlineData("implement")]
    [InlineData("fix")]
    public void A_session_that_timed_out_is_timedOut_with_or_without_output(string stage)
    {
        Assert.Equal("timedOut", RunAgentSteps.StepOf(stage, Answer(output: null, timedOut: true)).Outcome);
        Assert.Equal("timedOut", RunAgentSteps.StepOf(stage, Answer(output: new JsonObject(), timedOut: true)).Outcome);
    }

    [Theory]
    [InlineData("plan")]
    [InlineData("implement")]
    [InlineData("review")]
    [InlineData("fix")]
    public void A_session_that_the_usage_limit_stopped_is_limited_with_its_tokens_whether_or_not_it_gave_output(string stage)
    {
        var limited = new JsonObject { ["message"] = "The account's usage limit.", ["reset"] = "2026-11-24T04:40:00Z" };

        var without = RunAgentSteps.StepOf(stage, Answer(output: null, limit: limited));
        var with = RunAgentSteps.StepOf(stage, Answer(output: new JsonObject(), limit: limited.DeepClone().AsObject(), review: stage == "review" ? Review("passed") : null));

        Assert.Equal("limited", without.Outcome);
        Assert.Equal(120, without.Tokens);
        Assert.Equal("limited", with.Outcome);
        Assert.Equal(120, with.Tokens);
    }

    [Theory]
    [InlineData("plan")]
    [InlineData("implement")]
    [InlineData("review")]
    [InlineData("fix")]
    public void A_session_that_the_token_budget_stopped_is_overBudget_for_every_stage_and_a_plain_noResult_is_not(string stage)
    {
        var plain = RunAgentSteps.StepOf(stage, Answer(output: null));
        var over = RunAgentSteps.StepOf(stage, Answer(output: null, overBudget: true));

        Assert.Equal("overBudget", over.Outcome);
        Assert.Equal(120, over.Tokens);
        Assert.Equal(stage == "plan" ? "noPlan" : "unfinished", plain.Outcome);
    }

    [Fact]
    public void A_session_that_hit_the_usage_limit_or_timed_out_is_that_and_not_overBudget()
    {
        Assert.Equal("limited", RunAgentSteps.StepOf("implement", Answer(output: null, overBudget: true, limit: new JsonObject { ["reset"] = "2026-11-24T04:40:00Z" })).Outcome);
        Assert.Equal("timedOut", RunAgentSteps.StepOf("implement", Answer(output: null, overBudget: true, timedOut: true)).Outcome);
    }

    [Fact]
    public void A_session_that_timed_out_and_hit_the_limit_is_limited()
    {
        Assert.Equal("limited", RunAgentSteps.StepOf("plan", Answer(output: null, timedOut: true, limit: new JsonObject { ["reset"] = "2026-11-24T04:40:00Z" })).Outcome);
    }

    [Fact]
    public void A_null_limit_is_no_limit()
    {
        Assert.Equal("noPlan", RunAgentSteps.StepOf("plan", Answer(output: null)).Outcome);
        Assert.Null(RunAgentSteps.StepOf("implement", Answer(output: new JsonObject())).Outcome);
    }

    [Theory]
    [InlineData("passed")]
    [InlineData("findings")]
    public void A_review_takes_its_outcome_from_the_review_and_stores_the_whole_review_as_its_checks(string outcome)
    {
        var review = Review(outcome);

        var step = RunAgentSteps.StepOf("review", Answer(output: new JsonObject(), review: review));

        Assert.Equal(outcome, step.Outcome);
        var checks = Assert.IsType<JsonObject>(JsonNode.Parse(step.Checks!));
        Assert.Equal(["review"], checks.Select(pair => pair.Key));
        JsonAssert.Equal(review, checks["review"]!);
    }

    [Fact]
    public void Only_a_review_has_checks()
    {
        Assert.Null(RunAgentSteps.StepOf("implement", Answer(output: new JsonObject(), review: Review("passed"))).Checks);
        Assert.Null(RunAgentSteps.StepOf("review", Answer(output: null)).Checks);
    }

    [Fact]
    public void A_missing_token_count_is_zero()
    {
        var answer = new EngineRunnerAnswer(new JsonObject { ["output"] = new JsonObject(), ["timedOut"] = false }, null, null, null);

        Assert.Equal(0, RunAgentSteps.StepOf("implement", answer).Tokens);
    }

    private static JsonObject Review(string outcome) => new() { ["outcome"] = outcome, ["summary"] = "Reviewed.", ["open"] = new JsonArray() };

    private static EngineRunnerAnswer Answer(
        JsonObject? output, bool timedOut = false, JsonObject? plan = null, string? title = null, JsonObject? review = null, JsonObject? limit = null, string? messages = null,
        bool overBudget = false, string? model = null) =>
        new(
            new JsonObject
            {
                ["output"] = output,
                ["tokens"] = new JsonObject { ["input"] = 60, ["cached"] = 40, ["output"] = 20 },
                ["timedOut"] = timedOut,
                ["limit"] = limit,
            },
            plan,
            title,
            review,
            messages,
            overBudget,
            model);
}
