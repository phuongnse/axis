using Microsoft.Extensions.Logging;

namespace Axis.Agent.Engine;

/// <summary>
/// Gives each open request of a tenant that has no engine state document one, see <c>docs/reference/authoring-request-engine.md#moving-open-requests</c>.
/// Each request moves in its own transaction. A request that already has a document, or has ended, is skipped, so a second run changes nothing. A request
/// whose document cannot be built, such as one over the size limit, keeps none and stays as it was, and the others still move. The <see cref="EngineTurn"/> runs it
/// once per process before its first turn for a tenant, and again on the next turn when it throws. It must run before that turn, because a document that was built earlier goes stale
/// when the row changes before the turn reads it, and the routes answer <c>409</c> for a request without a document, see <c>docs/reference/authoring-request-engine.md#moving-open-requests</c>. A moved document is pending nothing, so the turn gives it the event that makes the engine ask for its next action, see <see cref="EngineTurn.AwaitsFirstEvent"/>.
/// </summary>
public sealed partial class OpenRequestMove(AuthoringRequestStore store, ILogger<OpenRequestMove> logger)
{
    /// <summary>Moves the open requests of the tenant and answers how many it moved and how many failed.</summary>
    /// <exception cref="InvalidOperationException">The tenant is not configured, or its role fails the runtime role check.</exception>
    public async Task<(int Moved, int Failed)> MoveAsync(string tenantId, CancellationToken cancellationToken = default)
    {
        var moved = 0;
        var failed = 0;
        foreach (var id in await store.ListUnmovedOpenRequestsAsync(tenantId, cancellationToken))
        {
            try
            {
                if (await store.MoveToEngineAsync(tenantId, id, request => EngineStateDocument.FromRequest(request).ToJsonString(), cancellationToken))
                {
                    moved++;
                }
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                // The message could quote the request's text, so the log names the request and the kind of failure only.
                failed++;
                LogMoveFailed(logger, id, exception.GetType().Name);
            }
        }

        return (moved, failed);
    }

    [LoggerMessage(LogLevel.Warning, "The request {RequestId} was not moved to the engine ({ExceptionType}). It keeps no state document and stays as it was.")]
    private static partial void LogMoveFailed(ILogger logger, Guid requestId, string exceptionType);
}
