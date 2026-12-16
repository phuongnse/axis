using Axis.Configuration.Model;
using Axis.Processes.Instances;

namespace Axis.Processes.Tests;

public sealed class TaskGroupRuleTests
{
    private static readonly TaskCompletionModel _any = new(TaskCompletionRules.Any, null, "reject");
    private static readonly TaskCompletionModel _all = new(TaskCompletionRules.All, null, "reject");
    private static readonly TaskCompletionModel _majority = new(TaskCompletionRules.Majority, null, "reject");

    private static TaskCompletionModel Count(int count) => new(TaskCompletionRules.Count, count, "reject");

    [Fact]
    public void Any_decides_on_the_first_answer()
    {
        Assert.Equal("approve", TaskGroupRule.Decide(_any, ["approve"], 2));
    }

    [Fact]
    public void All_decides_when_every_person_agrees()
    {
        Assert.Equal("approve", TaskGroupRule.Decide(_all, ["approve", "approve"], 0));
    }

    [Fact]
    public void All_waits_while_the_answers_agree_and_some_are_open()
    {
        Assert.Null(TaskGroupRule.Decide(_all, ["approve"], 1));
    }

    [Fact]
    public void All_takes_otherwise_when_two_answers_differ()
    {
        Assert.Equal("reject", TaskGroupRule.Decide(_all, ["approve", "reject"], 1));
    }

    [Fact]
    public void Majority_of_three_waits_after_one_answer()
    {
        Assert.Null(TaskGroupRule.Decide(_majority, ["approve"], 2));
    }

    [Fact]
    public void Majority_of_three_decides_on_two_agreeing_answers()
    {
        Assert.Equal("approve", TaskGroupRule.Decide(_majority, ["approve", "approve"], 1));
    }

    [Fact]
    public void Majority_of_three_waits_when_two_answers_differ_and_one_is_open()
    {
        Assert.Null(TaskGroupRule.Decide(_majority, ["approve", "reject"], 1));
    }

    [Fact]
    public void Majority_of_four_takes_otherwise_at_two_to_two()
    {
        Assert.Equal("reject", TaskGroupRule.Decide(_majority, ["approve", "approve", "hold", "hold"], 0));
    }

    [Fact]
    public void Count_decides_on_the_second_matching_answer_after_a_differing_one()
    {
        Assert.Null(TaskGroupRule.Decide(Count(2), ["approve", "reject"], 1));
        Assert.Equal("approve", TaskGroupRule.Decide(Count(2), ["approve", "reject", "approve"], 0));
    }

    [Fact]
    public void Count_takes_otherwise_when_the_group_cannot_reach_it()
    {
        Assert.Equal("reject", TaskGroupRule.Decide(Count(3), ["approve"], 1));
    }

    [Fact]
    public void The_latest_answer_wins_when_two_outcomes_reach_the_threshold()
    {
        Assert.Equal("reject", TaskGroupRule.Decide(Count(1), ["approve", "reject"], 0));
    }

    [Fact]
    public void An_unknown_rule_is_refused()
    {
        Assert.Throws<InvalidOperationException>(
            () => TaskGroupRule.Decide(new TaskCompletionModel("most", null, "reject"), ["approve"], 1));
    }
}
