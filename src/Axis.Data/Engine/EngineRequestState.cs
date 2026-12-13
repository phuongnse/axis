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
    // because it still waits for earlier parts, and a split request reads working until a later part of #5840 derives how it ends.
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

    private static string? TextOf(JsonObject node, string name) => node[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
}
