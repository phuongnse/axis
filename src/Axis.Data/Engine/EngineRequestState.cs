using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Axis.Data.Engine;

/// <summary>
/// How the 14 states of protocol 1.1 map to a request's <c>state</c> column, and which request states end the request, see
/// <c>docs/reference/authoring-request-engine.md#states</c>. The engine's <c>new</c> is stored as <c>planning</c>, its <c>accepting</c> as <c>ready</c>, while the
/// request's <c>accept</c> step runs, and its <c>split</c> as <c>working</c>, because no request is stored as <c>split</c>. Every other engine state has a request
/// state of the same name. <c>blocked</c> is a request state and not an engine state.
/// </summary>
public static class EngineRequestState
{
    // The request states in which a request has ended, see docs/reference/authoring-request-engine.md#the-state-document. A blocked request is not among them,
    // because it still waits for earlier parts. A split request ends through SplitStateOf, from how its parts ended.
    private static readonly string[] _ending = ["accepted", "noChange", "dropped", "failed"];

    /// <summary>The request state that the engine state is stored as.</summary>
    /// <exception cref="ArgumentException">The name is not one of the engine's 14 states.</exception>
    public static string RequestStateOf(string engineState)
    {
        ArgumentNullException.ThrowIfNull(engineState);

        return engineState switch
        {
            "new" => "planning",
            "accepting" => "ready",
            "split" => "working",
            "planning" or "awaitingApproval" or "working" or "checking" or "reviewing" or "fixing" or "ready" or "accepted" or "noChange" or "dropped" or "failed" =>
                engineState,
            _ => throw new ArgumentException($"'{engineState}' is not a state of the engine.", nameof(engineState)),
        };
    }

    /// <summary>
    /// The request state of a state document: <c>blocked</c> when its <c>state</c> is <c>new</c> and its <c>waits</c> hold a wait <c>for</c> a <c>blocker</c>, which the engine
    /// opens for each part a part needs when <c>created</c> names its <c>blockers</c>, and <see cref="RequestStateOf(string)"/> of its <c>state</c> otherwise. See
    /// <c>docs/reference/authoring-request-engine.md#states</c>.
    /// </summary>
    /// <exception cref="ArgumentException">The document has no <c>state</c> that the engine knows.</exception>
    public static string RequestStateOf(JsonElement document)
    {
        if (document.ValueKind != JsonValueKind.Object
            || !document.TryGetProperty("state", out var name)
            || name.ValueKind != JsonValueKind.String)
        {
            throw new ArgumentException("The engine state document has no 'state'.", nameof(document));
        }

        var engineState = name.GetString()!;
        return engineState == "new"
            && document.TryGetProperty("waits", out var waits)
            && waits.ValueKind == JsonValueKind.Array
            && waits.EnumerateArray().Any(wait =>
                wait.ValueKind == JsonValueKind.Object
                && wait.TryGetProperty("for", out var kind)
                && kind.ValueKind == JsonValueKind.String
                && kind.GetString() == "blocker")
            ? "blocked"
            : RequestStateOf(engineState);
    }

    /// <summary>
    /// The request state of a split request, from the request states of its parts, see <c>docs/reference/authoring-requests.md#states</c>: <c>working</c> while a part has not ended, which
    /// a <c>failed</c> part has not, because its author can still drop it, and then <c>accepted</c> if a part was accepted, else <c>noChange</c> if a part needed no change, else
    /// <c>dropped</c>.
    /// </summary>
    /// <exception cref="ArgumentException">There is no part.</exception>
    public static string SplitStateOf(IReadOnlyCollection<string> partStates)
    {
        ArgumentNullException.ThrowIfNull(partStates);
        if (partStates.Count == 0)
        {
            throw new ArgumentException("A split request has at least one part.", nameof(partStates));
        }

        if (partStates.Any(state => state is not ("accepted" or "noChange" or "dropped")))
        {
            return "working";
        }

        return partStates.Contains("accepted") ? "accepted" : partStates.Contains("noChange") ? "noChange" : "dropped";
    }

    /// <summary>Whether a commit that leaves the request in this request state ends it: <c>accepted</c>, <c>noChange</c>, <c>dropped</c> or <c>failed</c>.</summary>
    public static bool Ends(string requestState) => _ending.Contains(requestState, StringComparer.Ordinal);

    /// <summary>
    /// The first pending <c>accept</c> of a state document, or null: the engine asks for it once its change is approved, and its refusal of an accept leaves none, see
    /// <c>docs/reference/authoring-request-engine.md#actions</c>. The agent host's turn and Studio's retry route both read it.
    /// </summary>
    public static JsonObject? PendingAccept(JsonObject document)
    {
        ArgumentNullException.ThrowIfNull(document);

        return (document["pending"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(pending => TextOf(pending, "kind") == "accept" && TextOf(pending, "id") is not null);
    }

    /// <summary>
    /// The first pending <c>runAgent</c> of a state document whose <c>stage</c> is <c>implement</c> or <c>fix</c>, or null: the engine asks for it while a request waits for its
    /// change, see <c>docs/reference/authoring-request-engine.md#actions</c>. The MCP server finishes it when an outside app ends its change, see <c>docs/reference/mcp-server.md#tools</c>.
    /// </summary>
    public static JsonObject? PendingChangeSession(JsonObject document)
    {
        ArgumentNullException.ThrowIfNull(document);

        return (document["pending"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(
            pending => TextOf(pending, "kind") == "runAgent" && TextOf(pending, "stage") is "implement" or "fix" && TextOf(pending, "id") is not null);
    }

    /// <summary>
    /// The first pending <c>createParts</c> of a state document, or null: the engine asks for it once the author approves a plan that is too large, see
    /// <c>docs/reference/authoring-request-engine.md#actions</c>. The approve route carries it out, and no turn of the agent host does.
    /// </summary>
    public static JsonObject? PendingCreateParts(JsonObject document)
    {
        ArgumentNullException.ThrowIfNull(document);

        return (document["pending"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(pending => TextOf(pending, "kind") == "createParts" && TextOf(pending, "id") is not null);
    }

    /// <summary>
    /// The questions that the engine asks the author during the work, or null when it asks none: <c>questions.items</c> of a document whose pending <c>needPerson</c> has the reason <c>question</c> and whose
    /// <c>questions.stage</c> is <c>implement</c> or <c>fix</c>. A plan's questions have no such stage and go through the change-plan route, see
    /// <c>docs/reference/authoring-request-engine.md#what-the-engine-adds</c>. The agent host's turn and Studio's answer route both read it.
    /// </summary>
    public static JsonArray? OpenQuestions(JsonObject document)
    {
        ArgumentNullException.ThrowIfNull(document);

        return OpenNeed(document) is not null && document["questions"] is JsonObject questions ? questions["items"] as JsonArray : null;
    }

    /// <summary>
    /// The <c>ref</c> of the open question of the work, which the engine's <c>answered</c> event names in <c>asked</c>, or null when none is open, see
    /// <c>docs/reference/authoring-request-engine.md#what-the-engine-adds</c>.
    /// </summary>
    public static string? OpenQuestionRef(JsonObject document)
    {
        ArgumentNullException.ThrowIfNull(document);

        return OpenNeed(document) is not null && document["questions"] is JsonObject questions ? TextOf(questions, "ref") : null;
    }

    /// <summary>
    /// The questions that the step from <paramref name="before"/> to <paramref name="after"/> adds, or null: <see cref="OpenQuestions"/> of <paramref name="after"/> when its <c>needPerson</c> is not
    /// the one that <paramref name="before"/> already had open, see <c>docs/reference/authoring-requests.md#steps</c>.
    /// </summary>
    public static JsonArray? NewQuestions(JsonObject before, JsonObject after)
    {
        ArgumentNullException.ThrowIfNull(before);
        ArgumentNullException.ThrowIfNull(after);

        var need = OpenNeed(after);
        if (need is null)
        {
            return null;
        }

        return OpenNeed(before) is { } known && TextOf(known, "id") == TextOf(need, "id") ? null : OpenQuestions(after);
    }

    /// <summary>
    /// The time a request paused at the usage limit carries on, or null: the <c>until</c> of the pending <c>wait</c>, else of the document's <c>usageLimit</c> wait, and only when the newest step's outcome is
    /// <c>limited</c>, so a wait for another reason shows no pause, see <c>docs/reference/authoring-request-engine.md#what-the-engine-adds</c>.
    /// </summary>
    public static DateTimeOffset? PausedUntil(JsonObject document, string? newestStepOutcome)
    {
        ArgumentNullException.ThrowIfNull(document);

        if (newestStepOutcome != "limited")
        {
            return null;
        }

        var pending = (document["pending"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(node => TextOf(node, "kind") == "wait" && UntilOf(node) is not null);
        if (pending is not null)
        {
            return UntilOf(pending);
        }

        var wait = (document["waits"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(node => TextOf(node, "for") == "usageLimit" && UntilOf(node) is not null);
        return wait is null ? null : UntilOf(wait);
    }

    /// <summary>
    /// Whether the request is diagnosing: a pending <c>runAgent</c> of the <c>fix</c> stage has a non-empty <c>diagnose</c> list, the checks to find out why they failed, see
    /// <c>docs/reference/authoring-request-engine.md#what-the-engine-adds</c>.
    /// </summary>
    public static bool Diagnosing(JsonObject document)
    {
        ArgumentNullException.ThrowIfNull(document);

        return (document["pending"] as JsonArray)?.OfType<JsonObject>().Any(node =>
            TextOf(node, "kind") == "runAgent" && TextOf(node, "stage") == "fix" && node["diagnose"] is JsonArray { Count: > 0 }) == true;
    }

    // The pending needPerson that asks a question of the work, or null.
    private static JsonObject? OpenNeed(JsonObject document) =>
        document["questions"] is JsonObject questions && TextOf(questions, "stage") is "implement" or "fix"
            ? (document["pending"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(node => TextOf(node, "kind") == "needPerson" && TextOf(node, "reason") == "question")
            : null;

    private static DateTimeOffset? UntilOf(JsonObject node) =>
        TextOf(node, "until") is { } text && DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var until) ? until : null;

    private static string? TextOf(JsonObject node, string name) => node[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
}
