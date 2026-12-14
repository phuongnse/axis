using System.Globalization;
using System.Text.Json.Nodes;

namespace Axis.Data.Engine;

/// <summary>
/// Builds the protocol 1.1 events that Studio's routes and the agent host's turns send to NexKit's engine, in one envelope, see
/// <c>docs/reference/authoring-request-engine.md#events</c>. A turn's events take their id from what they say, so an event that is sent twice is the same
/// event: <c>tick</c> from its wait, <c>actionStarted</c>, <c>actionFinished</c> and <c>actionLost</c> from the action, see
/// <c>docs/reference/authoring-request-engine.md#actions</c>, <c>stopped</c> from its outcome, <c>changeApproved</c> from the request, <c>partEnded</c> and <c>blockerClosed</c> from the part that ended, and <c>held</c>, <c>released</c> and
/// <c>requested</c> from what the turn sends them for, see <c>docs/reference/authoring-request-engine.md#moving-open-requests</c>.
/// </summary>
public static class EngineEvents
{
    /// <summary>The envelope of every event: <c>protocol</c>, <c>kind</c>, <c>id</c>, <c>item</c> and <c>at</c>, the time as UTC to the second.</summary>
    /// <param name="kind">The event's kind.</param>
    /// <param name="id">The event's id, which the engine uses to ignore an event that comes twice.</param>
    /// <param name="item">The request, which the engine calls the item.</param>
    /// <param name="at">When the event happened.</param>
    public static JsonObject Envelope(string kind, string id, Guid item, DateTimeOffset at)
    {
        ArgumentException.ThrowIfNullOrEmpty(kind);
        ArgumentException.ThrowIfNullOrEmpty(id);

        return new JsonObject
        {
            ["protocol"] = EngineClient.ProtocolMajor,
            ["kind"] = kind,
            ["id"] = id,
            ["item"] = item.ToString("D"),
            ["at"] = at.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture),
        };
    }

    /// <summary>The most characters of a request's title, see <c>docs/reference/authoring-request-engine.md#events</c>.</summary>
    public const int TitleLength = 80;

    /// <summary>
    /// The title of a request: the first line of its <paramref name="text"/>, cut to <see cref="TitleLength"/> characters. The <c>created</c> event and the engine's prompt
    /// share it, so the two never differ.
    /// </summary>
    public static string Title(string text)
    {
        ArgumentNullException.ThrowIfNull(text);

        var line = text.Split('\n', 2)[0].Trim();
        return line.Length <= TitleLength ? line : line[..TitleLength].TrimEnd();
    }

    /// <summary>
    /// The <c>created</c> event of the request <paramref name="item"/> that the send route steps first, see <c>docs/reference/authoring-request-engine.md#events</c>. The engine
    /// itself acts as the plan, change and review actor, the item is a change, and its words are the request's text, which the event names and refers to by the request's id.
    /// Its <c>title</c> is <see cref="Title"/> of the <paramref name="text"/>. A document that holds only this event stays in <c>new</c> with nothing pending.
    /// </summary>
    /// <param name="item">The request, which the engine calls the item.</param>
    /// <param name="text">The request's text.</param>
    /// <param name="at">When the request was sent.</param>
    /// <param name="depth">How many levels below the request first split the item is: 0 for a request that is no part, and 1 for a part of it. The event names it only for a part.</param>
    /// <param name="blockers">The ids of the parts that a part needs, which the engine opens one wait for each of, see <c>docs/reference/authoring-request-engine.md#states</c>. The event names them only when there are some.</param>
    public static JsonObject Created(Guid item, string text, DateTimeOffset at, int depth = 0, IReadOnlyList<Guid>? blockers = null)
    {
        var created = Envelope("created", "created-" + item.ToString("D"), item, at);
        created["actors"] = new JsonObject { ["plan"] = "engine", ["change"] = "engine", ["review"] = "engine" };
        created["change"] = null;
        created["itemKind"] = "change";
        created["plan"] = null;
        created["text"] = new JsonObject { ["name"] = "body", ["ref"] = item.ToString("D") };
        created["title"] = Title(text);
        if (depth > 0)
        {
            created["depth"] = depth;
        }

        if (blockers is { Count: > 0 })
        {
            created["blockers"] = new JsonArray([.. blockers.Select(blocker => (JsonNode)blocker.ToString("D"))]);
        }

        return created;
    }

    /// <summary>
    /// The <c>requested</c> of the kind <c>start</c> that the send route steps after <see cref="Created"/>, with no person, as NexKit's sweep starts an item that waits to
    /// start, see <c>docs/reference/authoring-request-engine.md#events</c>. The engine then asks for the plan session.
    /// </summary>
    public static JsonObject Start(Guid item, DateTimeOffset at)
    {
        var start = Envelope("requested", "start-" + item.ToString("D"), item, at);
        start["what"] = "start";
        start["by"] = null;
        start["note"] = "";
        start["plan"] = null;
        return start;
    }

    /// <summary>
    /// A <c>partEnded</c> that tells the split request <paramref name="split"/> that its part <paramref name="part"/> ended as <paramref name="outcome"/>, one of <c>accepted</c>,
    /// <c>noChange</c> and <c>dropped</c>, see <c>docs/reference/authoring-request-engine.md#events</c>. Its id comes from the part, so a part's end that is sent twice is one event. The
    /// event never names <c>stated</c>, which <see cref="EngineClient"/> refuses.
    /// </summary>
    public static JsonObject PartEnded(Guid split, Guid part, string outcome, DateTimeOffset at)
    {
        ArgumentException.ThrowIfNullOrEmpty(outcome);

        var ended = Envelope("partEnded", PartEndedId(part), split, at);
        ended["part"] = part.ToString("D");
        ended["state"] = outcome;
        return ended;
    }

    /// <summary>The id of the <c>partEnded</c> event of a part, which the split request's document records once the engine took it.</summary>
    public static string PartEndedId(Guid part) => "partEnded-" + part.ToString("D");

    /// <summary>
    /// A <c>blockerClosed</c> that tells <paramref name="item"/>, a part, that the part <paramref name="blocker"/> it waits for ended, see
    /// <c>docs/reference/authoring-request-engine.md#events</c>. <paramref name="completed"/> is false for a part that was dropped. Its id comes from the blocker, so the same end
    /// sent twice is one event.
    /// </summary>
    public static JsonObject BlockerClosed(Guid item, Guid blocker, bool completed, DateTimeOffset at)
    {
        var closed = Envelope("blockerClosed", "blockerClosed-" + blocker.ToString("D"), item, at);
        closed["blocker"] = blocker.ToString("D");
        closed["completed"] = completed;
        return closed;
    }

    /// <summary>A <c>tick</c> that ends the wait with the id <paramref name="wait"/>, which holds a time that has come.</summary>
    public static JsonObject Tick(Guid item, string wait, DateTimeOffset at)
    {
        ArgumentException.ThrowIfNullOrEmpty(wait);

        var @event = Envelope("tick", "tick-" + wait, item, at);
        @event["wait"] = wait;
        return @event;
    }

    /// <summary>An <c>actionStarted</c> for the action with the id <paramref name="actionId"/>, which the agent host starts after its claim.</summary>
    public static JsonObject ActionStarted(Guid item, string actionId, DateTimeOffset at)
    {
        ArgumentException.ThrowIfNullOrEmpty(actionId);

        var @event = Envelope("actionStarted", "started-" + actionId, item, at);
        @event["action"] = actionId;
        return @event;
    }

    /// <summary>
    /// An <c>actionFinished</c> for <paramref name="action"/> with its <paramref name="result"/>. Its <c>changeVersion</c> is the action's own, or null when the
    /// action has none.
    /// </summary>
    /// <exception cref="ArgumentException">The action has no <c>id</c>.</exception>
    public static JsonObject ActionFinished(Guid item, JsonObject action, JsonObject result, DateTimeOffset at)
    {
        ArgumentNullException.ThrowIfNull(action);
        ArgumentNullException.ThrowIfNull(result);

        var id = TextOf(action, "id") ?? throw new ArgumentException("The action has no id.", nameof(action));
        var @event = Envelope("actionFinished", "finished-" + id, item, at);
        @event["action"] = id;
        @event["changeVersion"] = TextOf(action, "changeVersion");
        @event["result"] = result;
        return @event;
    }

    /// <summary>
    /// An <c>actionLost</c> for the action with the id <paramref name="actionId"/>, whose lease lapsed after the agent host started it, see
    /// <c>docs/reference/authoring-request-engine.md#events</c>. The engine requires <c>changeVersion</c>, <c>tokens</c> and <c>seconds</c>. <c>tokens</c> and <c>seconds</c> are null, because a
    /// lapsed lease leaves no record of what the lost session spent. <c>changeVersion</c> is the lost action's own, <paramref name="changeVersion"/>, which the engine requires of an action
    /// that acts on a version of the draft, such as a fix, and it is null for an action that has none, such as the first work. Under the <c>lostWaits</c> policy the engine asks for the action again with a new action id, see <see cref="EnginePolicies.Step"/>.
    /// The event also sets <c>startAgain</c>, so a run of a round that the author started, such as the work after the approval, starts again under <c>lostWaits</c> as the engine's own lost work does
    /// and does not wait for a person, see <c>docs/reference/authoring-request-engine.md#axiss-policies</c>.
    /// </summary>
    public static JsonObject ActionLost(Guid item, string actionId, DateTimeOffset at, string? changeVersion = null)
    {
        ArgumentException.ThrowIfNullOrEmpty(actionId);

        var @event = Envelope("actionLost", "lost-" + actionId, item, at);
        @event["action"] = actionId;
        @event["changeVersion"] = changeVersion;
        @event["tokens"] = null;
        @event["seconds"] = null;
        @event["startAgain"] = true;
        return @event;
    }

    /// <summary>
    /// A <c>stopped</c> with the <paramref name="outcome"/> that the agent host met, such as <c>tokenEnded</c>, and the <paramref name="text"/> that the engine shows a person. The
    /// engine moves the request to <c>failed</c>, see <c>docs/reference/authoring-request-engine.md#events</c>. The event names no action, so its id comes from the outcome.
    /// </summary>
    public static JsonObject Stopped(Guid item, string outcome, string text, DateTimeOffset at)
    {
        ArgumentException.ThrowIfNullOrEmpty(outcome);
        ArgumentException.ThrowIfNullOrEmpty(text);

        var @event = Envelope("stopped", "stopped-" + outcome, item, at);
        @event["outcome"] = outcome;
        @event["text"] = text;
        return @event;
    }

    /// <summary>
    /// A <c>held</c> with the <paramref name="reason"/>, which puts the request on hold. The agent host sends it only before <see cref="Released"/> on a request that it moved onto the
    /// engine, see <c>docs/reference/authoring-request-engine.md#moving-open-requests</c>.
    /// </summary>
    public static JsonObject Held(Guid item, string reason, DateTimeOffset at)
    {
        ArgumentException.ThrowIfNullOrEmpty(reason);

        var @event = Envelope("held", "held-" + reason, item, at);
        @event["reason"] = reason;
        return @event;
    }

    /// <summary>A <c>released</c> that takes the hold off, after which the engine asks for the action that the request's state needs next.</summary>
    public static JsonObject Released(Guid item, string heldReason, DateTimeOffset at) => Envelope("released", "released-" + heldReason, item, at);

    /// <summary>
    /// A <c>requested</c> of the kind <paramref name="what"/> that no person sends, with <c>by</c>, <c>note</c> and <c>plan</c> empty. Its id comes from the kind and the
    /// <paramref name="reason"/> the agent host sends it for.
    /// </summary>
    public static JsonObject Requested(Guid item, string what, string reason, DateTimeOffset at)
    {
        ArgumentException.ThrowIfNullOrEmpty(what);
        ArgumentException.ThrowIfNullOrEmpty(reason);

        var @event = Envelope("requested", $"requested-{what}-{reason}", item, at);
        @event["what"] = what;
        @event["by"] = null;
        @event["note"] = "";
        @event["plan"] = null;
        return @event;
    }

    /// <summary>
    /// A <c>changeApproved</c> by the request's author with the role <c>decides</c>, which the agent host's turn sends after the publisher accepted the author's accept, see
    /// <c>docs/reference/authoring-request-engine.md#events</c>. The engine reads the approval only for the change the document holds, so <c>changeId</c> and
    /// <c>changeVersion</c> are those of the document's <c>change</c>. The event names no action, so its id comes from the request: sent again after a crash, it is the same event.
    /// </summary>
    /// <param name="item">The request, which the engine calls the item.</param>
    /// <param name="by">The id of the request's author.</param>
    /// <param name="state">The request's state document, which holds the change.</param>
    /// <param name="at">When the event happened.</param>
    /// <param name="id">The event's own id, or null for <see cref="ChangeApprovedId"/>. The engine ignores an id it has seen, so the retry of a conflicted accept gives its own, and the settle after the author's next accept is not ignored.</param>
    /// <exception cref="ArgumentException">The document holds no change.</exception>
    public static JsonObject ChangeApproved(Guid item, string by, JsonObject state, DateTimeOffset at, string? id = null)
    {
        ArgumentException.ThrowIfNullOrEmpty(by);
        ArgumentNullException.ThrowIfNull(state);

        var change = state["change"] as JsonObject;
        var changeId = change is null ? null : TextOf(change, "id");
        var version = change is null ? null : TextOf(change, "version");
        if (changeId is null || version is null)
        {
            throw new ArgumentException("The state document holds no change to approve.", nameof(state));
        }

        var @event = Envelope("changeApproved", id ?? ChangeApprovedId(item), item, at);
        @event["by"] = new JsonObject { ["id"] = by, ["role"] = "decides" };
        @event["changeId"] = changeId;
        @event["changeVersion"] = version;
        return @event;
    }

    /// <summary>The id of the request's <c>changeApproved</c>, which its <c>recentEvents</c> holds once the engine took it.</summary>
    public static string ChangeApprovedId(Guid item) => "approved-" + item.ToString("D");

    private static string? TextOf(JsonObject action, string name) => action[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
}
