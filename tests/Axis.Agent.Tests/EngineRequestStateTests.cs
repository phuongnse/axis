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
}
