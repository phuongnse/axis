using Axis.Data.Storage;

namespace Axis.Data.Tests;

/// <summary>
/// The move of a request that stores a notice for its author, see <c>docs/reference/notifications.md#tenant-notices</c>.
/// </summary>
public sealed class AuthoringRequestNoticesTests
{
    [Theory]
    [InlineData("planning", "planning", "awaitingApproval", "awaitingApproval", AuthoringRequestNotice.PlanReady)]
    [InlineData("awaitingApproval", "awaitingApproval", "awaitingApproval", "awaitingApproval", null)]
    [InlineData("reviewing", "reviewing", "ready", "ready", AuthoringRequestNotice.DraftReady)]
    [InlineData("ready", "accepting", "ready", "ready", AuthoringRequestNotice.DraftReady)]
    [InlineData("reviewing", "reviewing", "accepting", "ready", null)]
    [InlineData("ready", "ready", "accepting", "ready", null)]
    [InlineData("working", "working", "failed", "failed", AuthoringRequestNotice.Failed)]
    [InlineData("failed", "failed", "failed", "failed", null)]
    [InlineData("working", "working", "checking", "checking", null)]
    [InlineData("accepted", "ready", "failed", "failed", null)]
    [InlineData("planning", null, "planning", "planning", null)]
    public void A_move_chooses_its_notice_from_the_state_before_and_after(
        string oldState, string? oldEngineState, string newEngineState, string newState, AuthoringRequestNotice? expected) =>
        Assert.Equal(expected, AuthoringRequestNotices.Of(oldState, oldEngineState, newEngineState, newState));
}
