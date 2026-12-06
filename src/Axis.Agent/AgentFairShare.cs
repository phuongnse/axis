namespace Axis.Agent;

/// <summary>
/// The agent host's fair share, see <c>docs/reference/authoring-requests.md#durable-requests</c>: each turn runs one step of one request,
/// and every tenant has the same share. <see cref="AgentService"/> takes its turns by it, and the engine's <c>sweep</c> reads it as
/// <c>maxParallel</c>, see <c>docs/reference/authoring-request-engine.md#axiss-policies</c>.
/// </summary>
public static class AgentFairShare
{
    /// <summary>The steps one tenant gets in one turn.</summary>
    public const int StepsPerTurn = 1;

    /// <summary>The weight of every tenant.</summary>
    public const int TenantWeight = 1;
}
