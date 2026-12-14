using System.Text.Json.Nodes;
using Axis.Data.Engine;

namespace Axis.Agent.Tests;

/// <summary>
/// The events that the send route and the agent host's turn send: a request's start, and what the turn sends when a lease lapses, the author's sign-in ends or the publisher accepted the author's accept, in the shared envelope, see
/// <c>docs/reference/authoring-request-engine.md#events</c>. The fields are those of the pinned conformance suite.
/// </summary>
public sealed class EngineEventsTests
{
    private static readonly Guid _item = Guid.Parse("2deb5acd-dfd8-4c5a-b546-a1aa03df6964");
    private static readonly DateTimeOffset _at = new(2026, 12, 6, 10, 30, 15, 900, TimeSpan.FromHours(2));

    [Fact]
    public void A_created_takes_its_id_from_the_request_and_its_title_from_the_first_line_of_the_text()
    {
        var @event = EngineEvents.Created(_item, "  Add a due date\nso that orders show it.", _at);

        Assert.Equal("created", (string?)@event["kind"]);
        Assert.Equal("created-" + _item.ToString("D"), (string?)@event["id"]);
        Assert.Equal(_item.ToString("D"), (string?)@event["item"]);
        Assert.Equal("Add a due date", (string?)@event["title"]);
        Assert.Equal("change", (string?)@event["itemKind"]);
        Assert.Null(@event["change"]);
        Assert.Null(@event["plan"]);
        Assert.Equal("engine", (string?)@event["actors"]!["plan"]);
        Assert.Equal("engine", (string?)@event["actors"]!["change"]);
        Assert.Equal("engine", (string?)@event["actors"]!["review"]);
        Assert.Equal("body", (string?)@event["text"]!["name"]);
        Assert.Equal(_item.ToString("D"), (string?)@event["text"]!["ref"]);
        Assert.Equal("2026-12-06T08:30:15Z", (string?)@event["at"]);
    }

    [Fact]
    public void A_created_of_a_part_names_its_depth_and_the_parts_it_needs_and_a_created_of_a_request_names_neither()
    {
        var first = Guid.Parse("11111111-1111-1111-1111-111111111111");
        var second = Guid.Parse("22222222-2222-2222-2222-222222222222");

        var part = EngineEvents.Created(_item, "Report spend by cost centre.", _at, depth: 1, blockers: [first, second]);
        var free = EngineEvents.Created(_item, "Add a cost centre.", _at, depth: 1, blockers: []);
        var request = EngineEvents.Created(_item, "Add a cost centre.", _at);

        Assert.Equal(1, (int?)part["depth"]);
        Assert.Equal([first.ToString("D"), second.ToString("D")], part["blockers"]!.AsArray().Select(blocker => (string?)blocker));
        Assert.Equal(1, (int?)free["depth"]);
        Assert.False(free.ContainsKey("blockers"));
        Assert.False(request.ContainsKey("depth"));
        Assert.False(request.ContainsKey("blockers"));
    }

    [Fact]
    public void A_title_is_cut_to_80_characters_and_loses_the_space_the_cut_leaves_at_its_end()
    {
        var text = new string('a', 79) + " bbbbb";

        var title = EngineEvents.Title(text);

        Assert.Equal(new string('a', 79), title);
        Assert.Equal(new string('a', 80), EngineEvents.Title(new string('a', 120)));
        Assert.Equal(new string('a', 80), (string?)EngineEvents.Created(_item, new string('a', 120), _at)["title"]);
        Assert.Equal(80, EngineEvents.TitleLength);
    }

    [Fact]
    public void A_start_is_a_requested_of_the_kind_start_with_no_person_and_takes_its_id_from_the_request()
    {
        var @event = EngineEvents.Start(_item, _at);

        Assert.Equal("requested", (string?)@event["kind"]);
        Assert.Equal("start-" + _item.ToString("D"), (string?)@event["id"]);
        Assert.Equal("start", (string?)@event["what"]);
        Assert.Contains("by", @event.Select(property => property.Key));
        Assert.Null(@event["by"]);
        Assert.Equal("", (string?)@event["note"]);
        Assert.Null(@event["plan"]);
        Assert.Equal(_item.ToString("D"), (string?)@event["item"]);
    }

    [Fact]
    public void An_actionLost_names_its_action_asks_to_start_again_and_leaves_what_a_lapsed_lease_does_not_record_null()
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
        // A run of the author's round starts again under lostWaits instead of waiting for a person.
        Assert.True((bool?)@event["startAgain"]);
    }

    [Fact]
    public void An_actionLost_carries_the_change_version_of_an_action_that_acts_on_a_version_of_the_draft()
    {
        var @event = EngineEvents.ActionLost(_item, "a14.2", _at, "bdab8da");

        Assert.Equal("bdab8da", (string?)@event["changeVersion"]);
        Assert.True((bool?)@event["startAgain"]);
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

    [Fact]
    public void A_changeApproved_is_by_the_author_with_the_role_decides_for_the_documents_change_and_takes_its_id_from_the_request()
    {
        var state = new JsonObject { ["change"] = new JsonObject { ["id"] = "308", ["version"] = "v1" } };

        var @event = EngineEvents.ChangeApproved(_item, "author-1", state, _at);

        Assert.Equal("changeApproved", (string?)@event["kind"]);
        Assert.Equal("approved-" + _item.ToString("D"), (string?)@event["id"]);
        Assert.Equal(EngineEvents.ChangeApprovedId(_item), (string?)@event["id"]);
        Assert.Equal("author-1", (string?)@event["by"]!["id"]);
        Assert.Equal("decides", (string?)@event["by"]!["role"]);
        Assert.Equal("308", (string?)@event["changeId"]);
        Assert.Equal("v1", (string?)@event["changeVersion"]);
        Assert.Equal(_item.ToString("D"), (string?)@event["item"]);
        Assert.Equal("2026-12-06T08:30:15Z", (string?)@event["at"]);
        Assert.Equal(1, (int?)@event["protocol"]);
    }

    [Fact]
    public void A_changeApproved_takes_the_id_it_is_given_over_the_one_of_the_request()
    {
        var state = new JsonObject { ["change"] = new JsonObject { ["id"] = "308", ["version"] = "v1" } };

        var @event = EngineEvents.ChangeApproved(_item, "author-1", state, _at, id: "approved-accept-1");

        Assert.Equal("approved-accept-1", (string?)@event["id"]);
        Assert.NotEqual(EngineEvents.ChangeApprovedId(_item), (string?)@event["id"]);
    }

    [Fact]
    public void A_changeApproved_without_an_author_or_a_change_in_the_document_is_refused()
    {
        var state = new JsonObject { ["change"] = new JsonObject { ["id"] = "308", ["version"] = "v1" } };

        Assert.Throws<ArgumentException>(() => EngineEvents.ChangeApproved(_item, "", state, _at));
        Assert.Throws<ArgumentException>(() => EngineEvents.ChangeApproved(_item, "author-1", new JsonObject { ["change"] = null }, _at));
        Assert.Throws<ArgumentException>(() => EngineEvents.ChangeApproved(_item, "author-1", new JsonObject { ["change"] = new JsonObject { ["id"] = "308" } }, _at));
    }

    [Fact]
    public void A_partEnded_names_the_part_and_how_it_ended_takes_its_id_from_the_part_and_never_states_parts()
    {
        var part = Guid.Parse("11111111-1111-1111-1111-111111111111");

        var @event = EngineEvents.PartEnded(_item, part, "noChange", _at);

        Assert.Equal("partEnded", (string?)@event["kind"]);
        Assert.Equal("partEnded-" + part.ToString("D"), (string?)@event["id"]);
        Assert.Equal(EngineEvents.PartEndedId(part), (string?)@event["id"]);
        Assert.Equal(_item.ToString("D"), (string?)@event["item"]);
        Assert.Equal(part.ToString("D"), (string?)@event["part"]);
        Assert.Equal("noChange", (string?)@event["state"]);
        Assert.False(@event.ContainsKey("stated"));
        Assert.Equal("2026-12-06T08:30:15Z", (string?)@event["at"]);
        Assert.Equal(EngineClient.ProtocolMajor, (int?)@event["protocol"]);
    }

    [Fact]
    public void A_blockerClosed_names_the_blocker_and_whether_it_completed_and_takes_its_id_from_the_blocker()
    {
        var blocker = Guid.Parse("22222222-2222-2222-2222-222222222222");

        var done = EngineEvents.BlockerClosed(_item, blocker, true, _at);
        var dropped = EngineEvents.BlockerClosed(_item, blocker, false, _at);

        Assert.Equal("blockerClosed", (string?)done["kind"]);
        Assert.Equal("blockerClosed-" + blocker.ToString("D"), (string?)done["id"]);
        Assert.Equal(_item.ToString("D"), (string?)done["item"]);
        Assert.Equal(blocker.ToString("D"), (string?)done["blocker"]);
        Assert.True((bool?)done["completed"]);
        Assert.False((bool?)dropped["completed"]);
        Assert.Equal("2026-12-06T08:30:15Z", (string?)done["at"]);
    }
}
