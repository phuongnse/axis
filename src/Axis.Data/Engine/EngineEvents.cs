using System.Globalization;
using System.Text.Json.Nodes;

namespace Axis.Data.Engine;

/// <summary>
/// Builds the protocol 1.1 events that Studio's routes and the agent host's turns send to NexKit's engine, in one envelope, see
/// <c>docs/reference/authoring-request-engine.md#events</c>. A turn's events take their id from what they say, so an event that is sent twice is the same
/// event: <c>tick</c> from its wait, <c>actionStarted</c> and <c>actionFinished</c> from the action, see <c>docs/reference/authoring-request-engine.md#actions</c>.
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

    private static string? TextOf(JsonObject action, string name) => action[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
}
