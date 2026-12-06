using System.Text.Json.Nodes;
using Axis.Agent.Engine;

namespace Axis.Agent.Tests;

/// <summary>
/// The engine turn finds the action that a lapsed lease lost: a pending action that the turn carries out and that is marked as started, see
/// <c>docs/reference/authoring-request-engine.md#events</c>. The turn never starts such an action itself, so <see cref="EngineTurn.NextAction"/> skips it.
/// </summary>
public sealed class EngineTurnTests
{
    private static readonly DateTimeOffset _now = new(2026, 12, 6, 10, 0, 0, TimeSpan.Zero);

    [Fact]
    public void A_started_runAgent_is_the_lost_action_and_is_not_the_next_action()
    {
        var document = Document(Action("a2.1", "runAgent", started: true));

        Assert.Equal("a2.1", (string?)EngineTurn.LostAction(document)?["id"]);
        Assert.Null(EngineTurn.NextAction(document, _now));
    }

    [Fact]
    public void An_action_that_is_not_started_is_the_next_action_and_is_not_lost()
    {
        var document = Document(Action("a2.1", "runAgent", started: null));

        Assert.Null(EngineTurn.LostAction(document));
        Assert.Equal("a2.1", (string?)EngineTurn.NextAction(document, _now)?["id"]);
    }

    [Fact]
    public void A_started_false_action_is_not_lost()
    {
        Assert.Null(EngineTurn.LostAction(Document(Action("a2.1", "publish", started: false))));
    }

    [Fact]
    public void A_notice_is_never_lost_but_the_action_beside_it_is()
    {
        var notice = Action("a3.1", "show", started: true);
        var document = Document(notice, Action("a3.2", "runChecks", started: true));

        Assert.Equal("a3.2", (string?)EngineTurn.LostAction(document)?["id"]);
        Assert.Null(EngineTurn.LostAction(Document(notice)));
    }

    [Fact]
    public void An_action_the_turn_does_not_carry_out_or_that_has_no_id_is_not_lost()
    {
        Assert.Null(EngineTurn.LostAction(Document(Action("a2.1", "createParts", started: true))));
        Assert.Null(EngineTurn.LostAction(Document(new JsonObject { ["kind"] = "runAgent", ["started"] = true })));
        Assert.Null(EngineTurn.LostAction(new JsonObject()));
    }

    private static JsonObject Action(string id, string kind, bool? started)
    {
        var action = new JsonObject { ["id"] = id, ["kind"] = kind };
        if (started is { } flag)
        {
            action["started"] = flag;
        }

        return action;
    }

    private static JsonObject Document(params JsonObject[] pending) => new() { ["pending"] = new JsonArray(pending.Select(action => action.DeepClone()).ToArray()) };
}
