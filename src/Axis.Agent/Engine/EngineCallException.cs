namespace Axis.Agent.Engine;

/// <summary>
/// A call to NexKit's engine failed: the engine answered an error, refused the call, did not answer, or answered another
/// protocol version, or the request held a field that protocol 1.1 added. The message names the call and never holds the
/// engine's answer, the request, an address or a path, see <c>docs/reference/model-bindings.md#bindings</c>.
/// </summary>
public sealed class EngineCallException : Exception
{
    public EngineCallException(string call, string message)
        : base(message)
    {
        Call = call;
    }

    /// <summary>The call that failed: <c>describe</c>, <c>step</c>, <c>prompt</c> or <c>sweep</c>.</summary>
    public string Call { get; }

    internal static EngineCallException Failed(string call, string reason) => new(call, $"The engine's '{call}' call failed: {reason}.");
}
