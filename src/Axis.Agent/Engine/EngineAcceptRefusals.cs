namespace Axis.Agent.Engine;

/// <summary>
/// How the refusals of the engine's <c>accept</c> action map to the outcomes of the request's <c>accept</c> step, see
/// <c>docs/reference/authoring-request-engine.md#actions</c> and <c>docs/reference/authoring-requests.md#states</c>.
/// </summary>
public static class EngineAcceptRefusals
{
    /// <summary>
    /// The outcome of the <c>accept</c> step for an engine refusal, or null when the step has no outcome: a <c>transient</c> refusal lets the lease lapse and a later turn runs
    /// the step again, and Axis never meets the others, because the publisher checks the draft against the folder as it is and the agent host's token is the author's.
    /// </summary>
    /// <exception cref="ArgumentException">The refusal is not one of protocol 1.1.</exception>
    public static string? StepOutcomeOf(string refusal)
    {
        ArgumentNullException.ThrowIfNull(refusal);

        return refusal switch
        {
            "conflict" => "conflict",
            "notAccepted" or "checkFailed" => "notAccepted",
            "needsPerson" => "refused",
            "transient" or "waitingForChecks" or "behind" or "headMoved" or "untrusted" => null,
            _ => throw new ArgumentException($"'{refusal}' is not a refusal of the engine's accept.", nameof(refusal)),
        };
    }
}
