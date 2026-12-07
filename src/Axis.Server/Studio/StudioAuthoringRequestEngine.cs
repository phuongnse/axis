using System.Text.Json.Nodes;
using Axis.Data.Engine;

namespace Axis.Server.Studio;

/// <summary>
/// The events that Studio's authoring request routes send to NexKit's engine, see <c>docs/reference/authoring-request-engine.md#events</c>: the change routes send theirs for
/// a request that has a state document, and the send route sends <c>created</c> and the engine's <c>start</c> for a request it is about to store. A route sends them after
/// its checks and commits the engine's answer itself. This type
/// carries out none of the engine's actions: the stored document keeps them for the agent host's turns.
/// </summary>
internal static class StudioAuthoringRequestEngine
{
    /// <summary>What a route asks of the engine. Accept has none, because it stores a publish request and sends no event.</summary>
    internal enum Event
    {
        Approve,
        ChangePlan,
        RequestChanges,
        Retry,
        Drop,
    }

    // The ref of the plan's words when the document names none. The document of a request that waits for approval always does, see EngineStateDocument.
    private const string DefaultPlanRef = "plan";

    /// <summary>
    /// Sends the events of <paramref name="kind"/> for the request, each with the policies of <see cref="EnginePolicies.Step"/>, and feeds each answer's
    /// state into the next call. The author is the person who decides, see <c>docs/reference/authoring-request-engine.md#events</c>. The comment's words
    /// stay in the step row: the event carries only their name and a ref.
    /// </summary>
    /// <returns>The state document of the last answer, as JSON text.</returns>
    /// <exception cref="EngineCallException">The call failed, or an answer holds no state.</exception>
    public static async Task<string> StepAsync(
        EngineClient engine,
        EngineSettings settings,
        TimeProvider time,
        Event kind,
        Guid requestId,
        string userId,
        string document,
        bool applicationAllowsAutoAccept,
        bool requestAsksAutoAccept,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(engine);
        ArgumentNullException.ThrowIfNull(settings);
        ArgumentNullException.ThrowIfNull(time);

        var state = JsonNode.Parse(document) as JsonObject
            ?? throw new EngineCallException("step", "The engine state document is not a JSON object.");
        var by = new JsonObject { ["id"] = userId, ["role"] = "decides" };
        return await RunAsync(engine, settings, state, Events(kind, requestId, by, state, time), applicationAllowsAutoAccept, requestAsksAutoAccept, cancellationToken);
    }

    /// <summary>
    /// Steps the engine for a request that was just sent: <c>created</c> from no document, then the engine's <c>start</c> with no person, as NexKit's sweep starts an item that
    /// waits to start, see <c>docs/reference/authoring-request-engine.md#events</c>. Each step uses the policies of <see cref="EnginePolicies.Step"/>. The answer is the
    /// document in <c>planning</c> whose pending action is the plan session. A document that holds only <c>created</c> stays in <c>new</c> with nothing pending, so no turn
    /// would offer it.
    /// </summary>
    /// <returns>The state document of the last answer, as JSON text.</returns>
    /// <exception cref="EngineCallException">The call failed, or an answer holds no state.</exception>
    public static async Task<string> SendAsync(
        EngineClient engine,
        EngineSettings settings,
        TimeProvider time,
        Guid requestId,
        string text,
        bool applicationAllowsAutoAccept,
        bool requestAsksAutoAccept,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(engine);
        ArgumentNullException.ThrowIfNull(settings);
        ArgumentNullException.ThrowIfNull(time);
        ArgumentNullException.ThrowIfNull(text);

        var now = time.GetUtcNow();
        return await RunAsync(
            engine, settings, null, [EngineEvents.Created(requestId, text, now), EngineEvents.Start(requestId, now)], applicationAllowsAutoAccept, requestAsksAutoAccept, cancellationToken);
    }

    // The one loop of the server's calls: each event is stepped with the policies, and the state of each answer is the state of the next call.
    private static async Task<string> RunAsync(
        EngineClient engine,
        EngineSettings settings,
        JsonObject? state,
        IEnumerable<JsonObject> events,
        bool applicationAllowsAutoAccept,
        bool requestAsksAutoAccept,
        CancellationToken cancellationToken)
    {
        foreach (var @event in events)
        {
            var answer = await engine.StepAsync(
                new JsonObject
                {
                    // A node has one parent, so each call gets a copy of the state.
                    ["state"] = state?.DeepClone(),
                    ["event"] = @event,
                    ["policies"] = EnginePolicies.Step(settings, applicationAllowsAutoAccept, requestAsksAutoAccept),
                },
                cancellationToken);
            state = answer["state"] as JsonObject
                ?? throw new EngineCallException("step", "The engine's 'step' call failed: the answer holds no state.");
        }

        return (state ?? throw new EngineCallException("step", "No event was sent.")).ToJsonString();
    }

    private static IEnumerable<JsonObject> Events(Event kind, Guid requestId, JsonObject by, JsonObject state, TimeProvider time)
    {
        JsonObject Make(string name, Action<JsonObject> fill)
        {
            var @event = EngineEvents.Envelope(name, Guid.CreateVersion7().ToString("D"), requestId, time.GetUtcNow());
            @event["by"] = by.DeepClone();
            fill(@event);
            return @event;
        }

        // The words of a comment stay in the step row. The event names them and refers to them by the event's id.
        JsonObject Words(JsonObject @event) => new() { ["name"] = "comment", ["ref"] = @event["id"]!.GetValue<string>() };

        JsonObject Requested(string what) => Make("requested", @event =>
        {
            @event["what"] = what;
            @event["note"] = "";
            @event["plan"] = null;
        });

        switch (kind)
        {
            case Event.Approve:
                yield return Make("planApproved", @event => @event["plan"] = PlanRef(state));
                break;
            case Event.ChangePlan:
                yield return Make("commented", @event => @event["text"] = Words(@event));
                yield return Requested("plan");
                break;
            case Event.RequestChanges:
                yield return Make("changesRequested", @event => @event["note"] = Words(@event));
                break;
            case Event.Retry:
                yield return Requested("retry");
                break;
            default:
                yield return Make("dropRequested", @event => @event["reason"] = "");
                break;
        }
    }

    private static string PlanRef(JsonObject state) =>
        state["plan"] is JsonObject { } plan && plan["text"] is JsonObject { } text && text["ref"] is JsonValue value && value.TryGetValue<string>(out var reference)
            ? reference
            : DefaultPlanRef;
}
