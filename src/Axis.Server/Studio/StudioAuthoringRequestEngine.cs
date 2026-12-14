using System.Text.Json.Nodes;
using Axis.Data.Engine;

namespace Axis.Server.Studio;

/// <summary>
/// The events that Studio's authoring request routes (approve, change plan, request changes, answer, retry and drop), and the users disable route for <c>stopped</c>, send to NexKit's engine, see <c>docs/reference/authoring-request-engine.md#events</c>: the change routes send theirs for
/// a request that has a state document (the approve route sends <c>requested</c> <c>go</c> in place of <c>planApproved</c> for an outside app's request), the send route sends <c>created</c> and the engine's <c>start</c> for a request it is about to store, and the MCP server's
/// <c>propose_plan</c> sends <c>created</c> alone. A route sends them after its checks and commits the engine's answer itself. This type
/// carries out three of the engine's actions and no other: the stored document keeps the rest for the agent host's turns. It finishes an <c>accept</c> that the publisher
/// already carried out, when the author retries a conflicted accept, and the <c>createParts</c> of an approved split plan, see <c>docs/reference/authoring-requests.md#routes</c>.
/// It also finishes the <c>implement</c> or <c>fix</c> session of an outside app's change, and the <c>publish</c> or <c>updateChange</c> after it, when the app's own check passes,
/// see <c>docs/reference/mcp-server.md#tools</c>.
/// </summary>
internal static class StudioAuthoringRequestEngine
{
    /// <summary>What a route asks of the engine. Accept has none, because it stores a publish request and sends no event.</summary>
    internal enum Event
    {
        Approve,
        Go,
        ChangePlan,
        RequestChanges,
        Answer,
        Retry,
        Drop,
    }

    /// <summary>
    /// The author's answer to the engine's questions of the work: the <c>answers</c> as the engine's <c>answered</c> takes them, <c>[{ question, option }]</c> with both numbers counted from 1, and the
    /// optional note. The note stays in the step row as well, and the event carries it as text.
    /// </summary>
    internal sealed record Answers(JsonArray Items, string? Note);

    // The ref of the plan's words when the document names none. The document of a request that waits for approval always does, see EngineStateDocument.
    private const string DefaultPlanRef = "plan";

    // What the engine's summary of an outside app's work says. No screen shows it.
    private const string OutsideAppSummary = "The outside app ended its change with a passing check.";

    /// <summary>
    /// Sends the events of <paramref name="kind"/> for the request, each with the policies of <see cref="EnginePolicies.Step"/>, and feeds each answer's
    /// state into the next call. The author is the person who decides, see <c>docs/reference/authoring-request-engine.md#events</c>. The comment's words
    /// stay in the step row: the event carries only their name and a ref. An <see cref="Event.Go"/> is the approval of an outside app's plan, which waits in <c>new</c> where <c>planApproved</c> does not apply. A <see cref="Event.Answer"/> sends <c>answered</c> with the author's <paramref name="answers"/> for the open question of the work. A <see cref="Event.Retry"/> of a <c>ready</c> document, whose newest accept the publisher refused
    /// with the publish request <paramref name="conflictedAccept"/>, sends the events of <c>RetryConflictedAsync</c> instead.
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
        Guid? conflictedAccept,
        Answers? answers,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(engine);
        ArgumentNullException.ThrowIfNull(settings);
        ArgumentNullException.ThrowIfNull(time);

        var state = JsonNode.Parse(document) as JsonObject
            ?? throw new EngineCallException("step", "The engine state document is not a JSON object.");
        var policies = EnginePolicies.Step(settings, applicationAllowsAutoAccept, requestAsksAutoAccept);
        if (kind == Event.Retry && conflictedAccept is { } accept && TextOf(state, "state") == "ready")
        {
            return (await RetryConflictedAsync(engine, settings, time, requestId, userId, state, accept, cancellationToken)).ToJsonString();
        }

        var by = new JsonObject { ["id"] = userId, ["role"] = "decides" };
        return (await RunAsync(engine, state, Events(kind, requestId, by, state, time, answers), policies, cancellationToken)).ToJsonString();
    }

    /// <summary>
    /// Sends the engine's <c>stopped</c> event with the <paramref name="outcome"/> for a request that has a state document, with the policies of <see cref="EnginePolicies.Step"/>,
    /// through the one loop of the server's calls. The disable route sends it with <c>authorDisabled</c> for each open request of the disabled person, see
    /// <c>docs/reference/authoring-request-engine.md#events</c>. The engine moves the request to <c>failed</c>.
    /// </summary>
    /// <returns>The state document of the answer, as JSON text.</returns>
    /// <exception cref="EngineCallException">The call failed, or the answer holds no state.</exception>
    public static async Task<string> StopAsync(
        EngineClient engine,
        EngineSettings settings,
        TimeProvider time,
        Guid requestId,
        string outcome,
        string text,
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
        return (await RunAsync(
            engine,
            state,
            [EngineEvents.Stopped(requestId, outcome, text, time.GetUtcNow())],
            EnginePolicies.Step(settings, applicationAllowsAutoAccept, requestAsksAutoAccept),
            cancellationToken)).ToJsonString();
    }

    // The author's retry of a ready request whose accept the publisher refused with a conflict, see docs/reference/authoring-requests.md#routes. The engine's document still
    // reads ready, so the route tells it what the publisher already did: the author approved the change, and the accept was refused with conflict. All three events use the
    // policies of the settle, see EnginePolicies.AuthorAccepted. Probe of the pinned engine: under redo these events end in working with cancel and replaceChange pending, and no
    // order of them reaches fixing. The route sends no requested retry, which the engine refuses for a document that is not failed. The changeApproved has its own id,
    // taken from the conflicted accept, because the engine ignores an id it has seen and the settle's approved-{request} must stay free for the author's next accept.
    private static async Task<JsonObject> RetryConflictedAsync(
        EngineClient engine, EngineSettings settings, TimeProvider time, Guid requestId, string userId, JsonObject state, Guid conflictedAccept, CancellationToken cancellationToken)
    {
        var policies = EnginePolicies.AuthorAccepted(settings);
        var now = time.GetUtcNow();
        state = await RunAsync(
            engine, state, [EngineEvents.ChangeApproved(requestId, userId, state, now, id: "approved-" + conflictedAccept.ToString("D"))], policies, cancellationToken);
        var accept = EngineRequestState.PendingAccept(state)
            ?? throw new EngineCallException("step", "The engine asks for no accept after the author's approval.");
        var actionId = accept["id"]!.GetValue<string>();
        return await RunAsync(
            engine,
            state,
            [
                EngineEvents.ActionStarted(requestId, actionId, now),
                EngineEvents.ActionFinished(requestId, accept, EngineAcceptResults.Refused("conflict", EngineAcceptResults.ConflictText), now),
            ],
            policies,
            cancellationToken);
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
        return (await RunAsync(
            engine,
            null,
            [EngineEvents.Created(requestId, text, now), EngineEvents.Start(requestId, now)],
            EnginePolicies.Step(settings, applicationAllowsAutoAccept, requestAsksAutoAccept),
            cancellationToken)).ToJsonString();
    }

    /// <summary>
    /// Steps the engine for a request that an outside app proposes a plan for: <c>created</c> from no document and nothing more, with the policies of
    /// <see cref="EnginePolicies.Step"/>, see <c>docs/reference/authoring-request-engine.md#states</c>. The answer stays in <c>new</c> with nothing pending, so no agent
    /// host turn offers or claims it, and the caller stores it at revision 1 with the request in <c>awaitingApproval</c>.
    /// </summary>
    /// <returns>The state document of the answer, as JSON text.</returns>
    /// <exception cref="EngineCallException">The call failed, or the answer holds no state.</exception>
    public static async Task<string> CreateAsync(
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

        return (await RunAsync(
            engine,
            null,
            [EngineEvents.Created(requestId, text, time.GetUtcNow())],
            EnginePolicies.Step(settings, applicationAllowsAutoAccept, requestAsksAutoAccept),
            cancellationToken)).ToJsonString();
    }

    /// <summary>
    /// Steps the engine for one part of a split that the approve route creates, with the policies of <see cref="EnginePolicies.Step"/>: <c>created</c> from no document, which
    /// names the part's <paramref name="blockers"/>, the parts it needs, and its <paramref name="depth"/>, then the engine's <c>start</c> with no person when the part needs none.
    /// A part with a blocker stays in <c>new</c> with an open wait for each blocker, and the commit stores it as <c>blocked</c>. A part with none starts its plan session, as a
    /// sent request does. See <c>docs/reference/authoring-request-engine.md#actions</c>.
    /// </summary>
    /// <param name="text">The part's words, the summary of its place in the plan.</param>
    /// <param name="depth">How many levels below the request first split the part is.</param>
    /// <param name="blockers">The ids of the parts that this part needs.</param>
    /// <returns>The state document of the last answer, as JSON text.</returns>
    /// <exception cref="EngineCallException">The call failed, or an answer holds no state.</exception>
    public static async Task<string> CreatePartAsync(
        EngineClient engine,
        EngineSettings settings,
        TimeProvider time,
        Guid partId,
        string text,
        int depth,
        IReadOnlyList<Guid> blockers,
        bool applicationAllowsAutoAccept,
        bool requestAsksAutoAccept,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(engine);
        ArgumentNullException.ThrowIfNull(settings);
        ArgumentNullException.ThrowIfNull(time);
        ArgumentNullException.ThrowIfNull(text);
        ArgumentNullException.ThrowIfNull(blockers);

        var now = time.GetUtcNow();
        List<JsonObject> events = [EngineEvents.Created(partId, text, now, depth, blockers)];
        if (blockers.Count == 0)
        {
            events.Add(EngineEvents.Start(partId, now));
        }

        return (await RunAsync(engine, null, events, EnginePolicies.Step(settings, applicationAllowsAutoAccept, requestAsksAutoAccept), cancellationToken)).ToJsonString();
    }

    /// <summary>
    /// Finishes the split request's pending <c>createParts</c> <paramref name="action"/> with the ids of the parts it made, <c>{ parts: [{ key, item }] }</c>: it sends
    /// <c>actionStarted</c> and <c>actionFinished</c>, with the policies of <see cref="EnginePolicies.Step"/>. The engine then lists the parts and waits for them in <c>split</c>, see
    /// <c>docs/reference/authoring-request-engine.md#actions</c>.
    /// </summary>
    /// <param name="document">The split request's state document after <c>planApproved</c>, which holds the action.</param>
    /// <param name="parts">Each part's <c>key</c>, its place in the plan counted from 1, and its request id.</param>
    /// <returns>The state document of the last answer, as JSON text.</returns>
    /// <exception cref="EngineCallException">The call failed, or an answer holds no state.</exception>
    public static async Task<string> FinishCreatePartsAsync(
        EngineClient engine,
        EngineSettings settings,
        TimeProvider time,
        Guid requestId,
        string document,
        JsonObject action,
        IReadOnlyList<(int Key, Guid Id)> parts,
        bool applicationAllowsAutoAccept,
        bool requestAsksAutoAccept,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(engine);
        ArgumentNullException.ThrowIfNull(settings);
        ArgumentNullException.ThrowIfNull(time);
        ArgumentNullException.ThrowIfNull(action);
        ArgumentNullException.ThrowIfNull(parts);

        var state = JsonNode.Parse(document) as JsonObject
            ?? throw new EngineCallException("step", "The engine state document is not a JSON object.");
        var actionId = TextOf(action, "id") ?? throw new EngineCallException("step", "The createParts action has no id.");
        var now = time.GetUtcNow();
        var result = new JsonObject
        {
            ["parts"] = new JsonArray([.. parts.Select(part => (JsonNode)new JsonObject { ["key"] = part.Key, ["item"] = part.Id.ToString("D") })]),
        };
        return (await RunAsync(
            engine,
            state,
            [EngineEvents.ActionStarted(requestId, actionId, now), EngineEvents.ActionFinished(requestId, action, result, now)],
            EnginePolicies.Step(settings, applicationAllowsAutoAccept, requestAsksAutoAccept),
            cancellationToken)).ToJsonString();
    }

    /// <summary>
    /// Finishes an outside app's change, see <c>docs/reference/mcp-server.md#tools</c> and <c>docs/reference/authoring-requests.md#states</c>. The app works on its own account, so the
    /// pending <c>runAgent</c> of the stage <c>implement</c> or <c>fix</c> is finished with 0 tokens and 0 seconds, and the draft's <paramref name="tip"/> is its change version. The engine
    /// then asks for a <c>publish</c> or an <c>updateChange</c>, and the agent host never claims an outside app's request in <c>working</c> or <c>fixing</c>, so this carries out each such action
    /// with the draft's <paramref name="draft"/> and <paramref name="tip"/> too. Each step uses the policies of <see cref="EnginePolicies.Step"/>. The answer asks for <c>runChecks</c>.
    /// </summary>
    /// <returns>The state document of the last answer, as JSON text.</returns>
    /// <exception cref="EngineCallException">The call failed, an answer holds no state, or the document has no change session pending.</exception>
    public static async Task<string> FinishChangeAsync(
        EngineClient engine,
        EngineSettings settings,
        TimeProvider time,
        Guid requestId,
        string document,
        Guid draft,
        string tip,
        bool applicationAllowsAutoAccept,
        bool requestAsksAutoAccept,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(engine);
        ArgumentNullException.ThrowIfNull(settings);
        ArgumentNullException.ThrowIfNull(time);
        ArgumentException.ThrowIfNullOrEmpty(tip);

        var state = JsonNode.Parse(document) as JsonObject
            ?? throw new EngineCallException("step", "The engine state document is not a JSON object.");
        var session = EngineRequestState.PendingChangeSession(state)
            ?? throw new EngineCallException("step", "The engine asks for no change session.");
        var policies = EnginePolicies.Step(settings, applicationAllowsAutoAccept, requestAsksAutoAccept);
        var now = time.GetUtcNow();
        var output = TextOf(session, "stage") == "fix" ? EngineChangeResults.Fix(OutsideAppSummary) : EngineChangeResults.Implement(OutsideAppSummary);
        state = await RunAsync(
            engine,
            state,
            [
                EngineEvents.ActionStarted(requestId, session["id"]!.GetValue<string>(), now),
                EngineEvents.ActionFinished(requestId, session, EngineChangeResults.RunAgentDone(output, tip, TextOf(session, "session")), now),
            ],
            policies,
            cancellationToken);

        // The engine asks for the change once the work is done. A bound keeps a document that asks for it again from looping.
        for (var round = 0; round < 4 && PendingDraftChange(state) is { } change; round++)
        {
            state = await RunAsync(
                engine,
                state,
                [
                    EngineEvents.ActionStarted(requestId, change["id"]!.GetValue<string>(), now),
                    EngineEvents.ActionFinished(requestId, change, EngineChangeResults.DraftChange(draft, tip), now),
                ],
                policies,
                cancellationToken);
        }

        return state.ToJsonString();
    }

    // The first pending publish or updateChange of a document.
    private static JsonObject? PendingDraftChange(JsonObject state) =>
        (state["pending"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(
            pending => TextOf(pending, "kind") is "publish" or "updateChange" && TextOf(pending, "id") is not null);

    // The one loop of the server's calls: each event is stepped with the policies, and the state of each answer is the state of the next call.
    private static async Task<JsonObject> RunAsync(
        EngineClient engine, JsonObject? state, IEnumerable<JsonObject> events, JsonObject policies, CancellationToken cancellationToken)
    {
        foreach (var @event in events)
        {
            var answer = await engine.StepAsync(
                new JsonObject
                {
                    // A node has one parent, so each call gets a copy of the state and of the policies.
                    ["state"] = state?.DeepClone(),
                    ["event"] = @event,
                    ["policies"] = policies.DeepClone(),
                },
                cancellationToken);
            state = answer["state"] as JsonObject
                ?? throw new EngineCallException("step", "The engine's 'step' call failed: the answer holds no state.");
        }

        return state ?? throw new EngineCallException("step", "No event was sent.");
    }

    private static IEnumerable<JsonObject> Events(Event kind, Guid requestId, JsonObject by, JsonObject state, TimeProvider time, Answers? answers)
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
            case Event.Go:
                yield return Requested("go");
                break;
            case Event.ChangePlan:
                yield return Make("commented", @event => @event["text"] = Words(@event));
                yield return Requested("plan");
                break;
            case Event.RequestChanges:
                yield return Make("changesRequested", @event => @event["note"] = Words(@event));
                break;
            case Event.Answer:
                // The engine ignores an answer whose asked is not its open question, so the route's 409 check and this ref come from the same document.
                yield return Make("answered", @event =>
                {
                    @event["asked"] = EngineRequestState.OpenQuestionRef(state);
                    @event["answers"] = answers!.Items.DeepClone();
                    @event["note"] = answers.Note ?? "";
                });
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

    private static string? TextOf(JsonObject node, string name) => node[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
}
