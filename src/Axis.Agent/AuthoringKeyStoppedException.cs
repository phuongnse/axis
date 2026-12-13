namespace Axis.Agent;

/// <summary>
/// The request cannot run on its author's own key, so it stops. <see cref="Outcome"/> is the step outcome and the <c>stopped</c> reason: <c>noKey</c> when the author has no usable AI
/// connection, or its secret does not open, and <c>keyRefused</c> when the provider answered 401 or 403 to the key, see <c>docs/reference/authoring-requests.md#states</c>. The engine turn writes the step and ends the request <c>failed</c>, see
/// <c>docs/reference/authoring-request-engine.md#events</c>. It is not an <see cref="InvalidOperationException"/>, so the runner's catch of that does not swallow it. The message names no key.
/// </summary>
public sealed class AuthoringKeyStoppedException(string outcome) : Exception(outcome == "keyRefused" ? "The provider refused the author's AI key." : "The author has no usable AI key.")
{
    /// <summary>The step outcome and the <c>stopped</c> reason.</summary>
    public string Outcome { get; } = outcome;
}
