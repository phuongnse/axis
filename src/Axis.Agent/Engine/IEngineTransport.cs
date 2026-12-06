namespace Axis.Agent.Engine;

/// <summary>
/// Carries one call to NexKit's engine: the request as JSON text out, the answer as JSON text back. Over HTTP it is
/// <c>POST /&lt;call&gt;</c> to <c>nexkit-engine serve</c>, and as a command it is <c>nexkit-engine &lt;call&gt;</c> with the request on
/// standard input. Both take the same request and give the same answer, see <c>docs/reference/authoring-request-engine.md#the-calls</c>.
/// </summary>
public interface IEngineTransport
{
    /// <exception cref="EngineCallException">The engine could not be reached, failed, or refused the call.</exception>
    Task<string> SendAsync(string callName, string requestJson, CancellationToken cancellationToken);
}
