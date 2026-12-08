using System.Text.Json.Nodes;

namespace Axis.Data.Engine;

/// <summary>
/// The result of the engine's <c>accept</c> action, as the agent host's executors and Studio's retry route finish it, see
/// <c>docs/reference/authoring-request-engine.md#actions</c>. The result is <c>{ accepted, refusal, text }</c>.
/// </summary>
public static class EngineAcceptResults
{
    /// <summary>The text of an accept that the publisher refused with a conflict: the folder changed since the draft was made.</summary>
    public const string ConflictText = "The folder changed since the draft was made.";

    /// <summary>The result of an accept that the publisher carried out.</summary>
    public static JsonObject Accepted() => new() { ["accepted"] = true, ["refusal"] = null, ["text"] = "The change was accepted." };

    /// <summary>The result of an accept that the engine's <paramref name="refusal"/> names, such as <c>conflict</c>, with the <paramref name="text"/> that the engine shows a person.</summary>
    public static JsonObject Refused(string refusal, string text)
    {
        ArgumentException.ThrowIfNullOrEmpty(refusal);
        ArgumentException.ThrowIfNullOrEmpty(text);

        return new JsonObject { ["accepted"] = false, ["refusal"] = refusal, ["text"] = text };
    }
}
