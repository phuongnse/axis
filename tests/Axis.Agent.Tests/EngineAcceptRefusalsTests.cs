using Axis.Agent.Engine;
using Axis.Data.Engine;

namespace Axis.Agent.Tests;

/// <summary>
/// The refusals of the engine's <c>accept</c> action map to the outcomes of the request's <c>accept</c> step, see
/// <c>docs/reference/authoring-request-engine.md#actions</c>.
/// </summary>
public sealed class EngineAcceptRefusalsTests
{
    [Theory]
    [InlineData("conflict", "conflict")]
    [InlineData("notAccepted", "notAccepted")]
    [InlineData("checkFailed", "notAccepted")]
    [InlineData("needsPerson", "refused")]
    [InlineData("transient", null)]
    [InlineData("waitingForChecks", null)]
    [InlineData("behind", null)]
    [InlineData("headMoved", null)]
    [InlineData("untrusted", null)]
    public void Each_refusal_gives_the_outcome_of_the_docs_table_or_none(string refusal, string? outcome) =>
        Assert.Equal(outcome, EngineAcceptRefusals.StepOutcomeOf(refusal));

    [Theory]
    [InlineData("")]
    [InlineData("Conflict")]
    [InlineData("rejected")]
    public void An_unknown_refusal_is_refused(string refusal) =>
        Assert.Throws<ArgumentException>(() => EngineAcceptRefusals.StepOutcomeOf(refusal));

    [Theory]
    [InlineData("Accepted", null)]
    [InlineData("Refused", "needsPerson")]
    [InlineData("Conflict", "conflict")]
    [InlineData("NotAccepted", "notAccepted")]
    public void Each_accept_outcome_of_the_host_gives_one_engine_refusal(string outcome, string? refusal) =>
        Assert.Equal(refusal, EngineActions.RefusalOf(Enum.Parse<DraftAcceptOutcome>(outcome)));

    [Fact]
    public void Each_refusal_that_the_host_answers_gives_a_step_outcome()
    {
        foreach (var outcome in Enum.GetValues<DraftAcceptOutcome>().Where(outcome => outcome != DraftAcceptOutcome.Accepted))
        {
            Assert.NotNull(EngineAcceptRefusals.StepOutcomeOf(EngineActions.RefusalOf(outcome)!));
        }
    }
}
