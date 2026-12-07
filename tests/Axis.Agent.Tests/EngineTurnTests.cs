using System.Text.Json.Nodes;
using Axis.Agent.Engine;

namespace Axis.Agent.Tests;

/// <summary>
/// The engine turn finds the action that a lapsed lease lost: a pending action that the turn carries out and that is marked as started, see
/// <c>docs/reference/authoring-request-engine.md#events</c>. The turn never starts such an action itself, so <see cref="EngineTurn.NextAction"/> skips it. A <c>wait</c> that a
/// usage limit asks for is next only from its reset, see <c>docs/reference/authoring-request-engine.md#what-the-engine-adds</c>.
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

    [Fact]
    public void A_wait_for_a_usage_limit_is_the_next_action_only_from_its_reset()
    {
        var reset = _now.AddHours(2);
        var document = Document(new JsonObject { ["id"] = "a12.1", ["kind"] = "wait", ["wait"] = "w12.1", ["until"] = reset.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", System.Globalization.CultureInfo.InvariantCulture) });

        Assert.Null(EngineTurn.NextAction(document, reset.AddSeconds(-1)));
        Assert.Equal("a12.1", (string?)EngineTurn.NextAction(document, reset)?["id"]);
        Assert.Equal("a12.1", (string?)EngineTurn.NextAction(document, reset.AddMinutes(5))?["id"]);
        Assert.Null(EngineTurn.LostAction(document));
    }

    [Fact]
    public void A_wait_without_a_time_is_never_due()
    {
        Assert.Null(EngineTurn.NextAction(Document(Action("a12.1", "wait", started: null)), _now));
    }

    [Theory]
    [InlineData("planning", false)]
    [InlineData("working", false)]
    [InlineData("checking", false)]
    [InlineData("reviewing", false)]
    [InlineData("fixing", false)]
    [InlineData("ready", true)]
    public void A_moved_document_that_carries_on_by_itself_awaits_its_first_event(string state, bool autoAccept)
    {
        Assert.True(EngineTurn.AwaitsFirstEvent(Moved(state, autoAccept)));
    }

    [Theory]
    [InlineData("awaitingApproval", false)]
    [InlineData("ready", false)]
    public void A_moved_document_that_waits_for_its_author_awaits_no_event(string state, bool autoAccept)
    {
        Assert.False(EngineTurn.AwaitsFirstEvent(Moved(state, autoAccept)));
    }

    [Fact]
    public void A_document_with_a_pending_action_a_wait_or_an_event_awaits_no_event()
    {
        var pending = Moved("working", false);
        pending["pending"] = new JsonArray(Action("a2.1", "runAgent", started: null));
        var waiting = Moved("working", false);
        waiting["waits"] = new JsonArray(new JsonObject { ["id"] = "w1.1", ["for"] = "time", ["until"] = "2026-12-06T12:00:00Z" });
        var answered = Moved("working", false);
        answered["recentEvents"] = new JsonArray("e1");
        var later = Moved("working", false);
        later["revision"] = 2;

        Assert.False(EngineTurn.AwaitsFirstEvent(pending));
        Assert.False(EngineTurn.AwaitsFirstEvent(waiting));
        Assert.False(EngineTurn.AwaitsFirstEvent(answered));
        Assert.False(EngineTurn.AwaitsFirstEvent(later));
    }

    [Fact]
    public void A_document_with_only_a_notice_pending_awaits_its_first_event_and_one_with_attention_does_not()
    {
        var notice = Moved("working", false);
        notice["pending"] = new JsonArray(Action("a2.1", "show", started: null));
        var attention = Moved("working", false);
        attention["attention"] = new JsonObject { ["reason"] = "question", ["text"] = "Which?", ["ref"] = null };

        Assert.True(EngineTurn.AwaitsFirstEvent(notice));
        Assert.False(EngineTurn.AwaitsFirstEvent(attention));
        Assert.False(EngineTurn.AwaitsFirstEvent(new JsonObject()));
    }

    // The document of a request that the move built, from a plan with no questions.
    private static JsonObject Moved(string state, bool autoAccept) =>
        EngineStateDocument.FromRequest(new AuthoringRequestToMove(
            Guid.NewGuid(),
            state,
            Guid.NewGuid(),
            """{"summary":"Add a field.","questions":[],"changes":["Add the field."],"decisions":[],"risks":[],"checks":["The form shows it."],"checklist":[],"details":[]}""",
            1,
            100,
            autoAccept,
            0));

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
