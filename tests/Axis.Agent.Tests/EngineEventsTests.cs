using Axis.Data.Engine;

namespace Axis.Agent.Tests;

/// <summary>
/// The events that the agent host's turn sends when a lease lapses or the author's sign-in ends, in the shared envelope, see
/// <c>docs/reference/authoring-request-engine.md#events</c>. The fields are those of the pinned conformance suite.
/// </summary>
public sealed class EngineEventsTests
{
    private static readonly Guid _item = Guid.Parse("2deb5acd-dfd8-4c5a-b546-a1aa03df6964");
    private static readonly DateTimeOffset _at = new(2026, 12, 6, 10, 30, 15, 900, TimeSpan.FromHours(2));

    [Fact]
    public void An_actionLost_names_its_action_and_leaves_what_a_lapsed_lease_does_not_record_null()
    {
        var @event = EngineEvents.ActionLost(_item, "a2.1", _at);

        Assert.Equal("actionLost", (string?)@event["kind"]);
        Assert.Equal("lost-a2.1", (string?)@event["id"]);
        Assert.Equal("a2.1", (string?)@event["action"]);
        Assert.Equal(_item.ToString("D"), (string?)@event["item"]);
        Assert.Equal("2026-12-06T08:30:15Z", (string?)@event["at"]);
        Assert.Equal(1, (int?)@event["protocol"]);
        // The engine refuses an actionLost that lacks these fields, so they are present and null.
        Assert.Contains("changeVersion", @event.Select(property => property.Key));
        Assert.Null(@event["changeVersion"]);
        Assert.Contains("tokens", @event.Select(property => property.Key));
        Assert.Null(@event["tokens"]);
        Assert.Contains("seconds", @event.Select(property => property.Key));
        Assert.Null(@event["seconds"]);
    }

    [Fact]
    public void An_actionLost_has_the_same_id_each_time_it_is_built_for_an_action_and_another_for_the_next_action()
    {
        Assert.Equal((string?)EngineEvents.ActionLost(_item, "a2.1", _at)["id"], (string?)EngineEvents.ActionLost(_item, "a2.1", _at.AddMinutes(5))["id"]);
        Assert.NotEqual((string?)EngineEvents.ActionLost(_item, "a2.1", _at)["id"], (string?)EngineEvents.ActionLost(_item, "a4.1", _at)["id"]);
    }

    [Fact]
    public void A_stopped_names_its_outcome_and_text_and_takes_its_id_from_the_outcome()
    {
        var @event = EngineEvents.Stopped(_item, "tokenEnded", "The author's sign-in ended.", _at);

        Assert.Equal("stopped", (string?)@event["kind"]);
        Assert.Equal("stopped-tokenEnded", (string?)@event["id"]);
        Assert.Equal("tokenEnded", (string?)@event["outcome"]);
        Assert.Equal("The author's sign-in ended.", (string?)@event["text"]);
        Assert.Equal(_item.ToString("D"), (string?)@event["item"]);
        Assert.Equal("2026-12-06T08:30:15Z", (string?)@event["at"]);
        Assert.Equal(1, (int?)@event["protocol"]);
    }

    [Fact]
    public void A_held_and_its_released_take_their_ids_from_the_reason_and_a_requested_has_no_person()
    {
        var held = EngineEvents.Held(_item, "moved", _at);
        var released = EngineEvents.Released(_item, "moved", _at);
        var requested = EngineEvents.Requested(_item, "review", "moved", _at);

        Assert.Equal(("held", "held-moved", "moved"), ((string?)held["kind"], (string?)held["id"], (string?)held["reason"]));
        Assert.Equal(("released", "released-moved"), ((string?)released["kind"], (string?)released["id"]));
        Assert.Equal(("requested", "requested-review-moved", "review"), ((string?)requested["kind"], (string?)requested["id"], (string?)requested["what"]));
        // The engine requires by, note and plan on a requested, and no person sends this one.
        Assert.Contains("by", requested.Select(property => property.Key));
        Assert.Null(requested["by"]);
        Assert.Equal("", (string?)requested["note"]);
        Assert.Contains("plan", requested.Select(property => property.Key));
        Assert.Null(requested["plan"]);
        Assert.Equal("2026-12-06T08:30:15Z", (string?)requested["at"]);
    }

    [Fact]
    public void An_event_without_its_action_outcome_or_text_is_refused()
    {
        Assert.Throws<ArgumentException>(() => EngineEvents.Held(_item, "", _at));
        Assert.Throws<ArgumentException>(() => EngineEvents.Requested(_item, "", "moved", _at));
        Assert.Throws<ArgumentException>(() => EngineEvents.Requested(_item, "review", "", _at));
        Assert.Throws<ArgumentException>(() => EngineEvents.ActionLost(_item, "", _at));
        Assert.Throws<ArgumentException>(() => EngineEvents.Stopped(_item, "", "Text.", _at));
        Assert.Throws<ArgumentException>(() => EngineEvents.Stopped(_item, "tokenEnded", "", _at));
    }
}
