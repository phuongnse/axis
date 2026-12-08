using System.Text.Json.Nodes;
using Axis.Agent.Engine;
using Axis.Configuration.Tests;
using Axis.Data.Engine;

namespace Axis.Agent.Tests;

/// <summary>Axis's policies as protocol 1.1 gives them to NexKit's engine, see <c>docs/reference/authoring-request-engine.md#axiss-policies</c>.</summary>
public sealed class EnginePoliciesTests
{
    private static readonly AiSettings _defaults = new() { Bindings = new Dictionary<string, ModelBinding>() };

    // Each row: the application's setting, the request's ask, and the value of accept and conflicts that follows.
    public static TheoryData<bool, bool, string, string> Combinations => new()
    {
        { true, true, "autoWhenPassed", "redo" },
        { true, false, "person", "person" },
        { false, true, "person", "person" },
        { false, false, "person", "person" },
    };

    [Theory]
    [MemberData(nameof(Combinations))]
    public void Step_gives_each_value_of_the_policies_page(bool applicationAllows, bool requestAsks, string accept, string conflicts)
    {
        var policies = EnginePolicies.Step(_defaults.Engine, applicationAllows, requestAsks);

        var expected = new JsonObject
        {
            ["planApproval"] = "person",
            ["answers"] = "never",
            ["reviewAfterFailingChecks"] = "onlyAfterPassing",
            ["accept"] = accept,
            ["fixRounds"] = AiSettings.DefaultFixRounds,
            ["budgets"] = new JsonObject
            {
                ["item"] = new JsonObject { ["tokens"] = AiSettings.DefaultRequestTokenBudget, ["seconds"] = 1800 },
            },
            ["whenRoundsRunOut"] = "failed",
            ["conflicts"] = conflicts,
            ["splits"] = true,
            ["parentEnd"] = "whenPartAccepted",
            ["afterFailure"] = "person",
            ["lostWaits"] = new JsonArray(0, 30, 60),
        };
        JsonAssert.Equal(expected, policies);
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, true)]
    public void AuthorAccepted_gives_autoWhenPassed_and_redo_whatever_the_application_and_the_request_allow(bool applicationAllows, bool requestAsks)
    {
        var policies = EnginePolicies.AuthorAccepted(_defaults.Engine);

        Assert.Equal("autoWhenPassed", policies["accept"]!.GetValue<string>());
        Assert.Equal("redo", policies["conflicts"]!.GetValue<string>());
        Assert.Equal(EnginePolicies.Step(_defaults.Engine, true, true).ToJsonString(), policies.ToJsonString());
        Assert.NotNull(EnginePolicies.Step(_defaults.Engine, applicationAllows, requestAsks));
    }

    [Fact]
    public void Step_leaves_out_the_policies_the_page_does_not_name()
    {
        var policies = EnginePolicies.Step(_defaults.Engine, applicationAllowsAutoAccept: true, requestAsksAutoAccept: true);

        Assert.False(policies.ContainsKey("conflictRounds"));
    }

    [Fact]
    public void Step_follows_the_fix_rounds_and_the_budgets_of_the_settings()
    {
        var settings = new AiSettings
        {
            Bindings = new Dictionary<string, ModelBinding>(),
            FixRounds = 5,
            RequestTokenBudget = 123_456,
            RequestTimeout = TimeSpan.FromMinutes(45),
        };

        var policies = EnginePolicies.Step(settings.Engine, applicationAllowsAutoAccept: false, requestAsksAutoAccept: false);

        Assert.Equal(5, policies["fixRounds"]!.GetValue<int>());
        var item = policies["budgets"]!["item"]!;
        Assert.Equal(123_456, item["tokens"]!.GetValue<long>());
        Assert.Equal(2700, item["seconds"]!.GetValue<long>());
    }

    [Fact]
    public void Step_rounds_a_part_of_a_second_up_so_the_limit_stays_at_least_one_second()
    {
        var settings = new AiSettings { Bindings = new Dictionary<string, ModelBinding>(), RequestTimeout = TimeSpan.FromMilliseconds(1) };

        var policies = EnginePolicies.Step(settings.Engine, applicationAllowsAutoAccept: false, requestAsksAutoAccept: false);

        Assert.Equal(1, policies["budgets"]!["item"]!["seconds"]!.GetValue<long>());
    }

    [Fact]
    public void Sweep_takes_its_parallel_starts_from_the_steps_of_a_turn_and_has_no_priority()
    {
        var policies = EnginePolicies.Sweep(AgentFairShare.StepsPerTurn);

        Assert.Equal(AgentFairShare.StepsPerTurn, policies["maxParallel"]!.GetValue<int>());
        Assert.Empty(policies["priority"]!.AsArray());
    }
}
