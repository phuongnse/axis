namespace Axis.Agent;

/// <summary>
/// The lease of a claim on an authoring request, which both turns of the agent host use, see <c>docs/reference/authoring-requests.md#durable-requests</c>:
/// the claim's value and its renewal while work runs. A host that stops, or work that throws, renews nothing more, so the lease lapses and a later claim takes the request.
/// </summary>
internal sealed partial class AuthoringLease(AuthoringRequestStore store, AuthoringLoopOptions options, TimeProvider time, ILogger<AuthoringLease> logger)
{
    /// <summary>The value of a new claim.</summary>
    public static string NewClaim() =>
        // A new value for each claim keeps the fence sound when the same host claims the request again, and where the process id is 1 and the machine name repeats.
        $"{Environment.MachineName}-{Environment.ProcessId}-{Guid.CreateVersion7():N}";

    /// <summary>
    /// Renews the lease every third of its length until <paramref name="linked"/> is cancelled, and cancels it when a renewal finds the claim gone, so the work beside it stops.
    /// A renewal that fails for another reason is tried again at the next tick.
    /// </summary>
    public async Task KeepAsync(string tenantId, Guid requestId, string claimedBy, CancellationTokenSource linked)
    {
        var interval = options.Lease / 3;
        try
        {
            while (true)
            {
                await Task.Delay(interval, time, linked.Token);
                try
                {
                    if (!await store.RenewAsync(tenantId, requestId, claimedBy, options.Lease, linked.Token))
                    {
                        LogClaimLost(requestId);
                        await linked.CancelAsync();
                        return;
                    }
                }
                catch (Exception exception) when (exception is not OperationCanceledException)
                {
                    // The next tick tries again. The claim is lost only when a renewal finds it gone.
                    LogRenewFailed(requestId, exception.GetType().Name);
                }
            }
        }
        catch (OperationCanceledException)
        {
            // The work ended or the host stopped.
        }
    }

    [LoggerMessage(LogLevel.Warning, "The agent host no longer holds the claim on authoring request {RequestId}. It writes nothing more to it.")]
    private partial void LogClaimLost(Guid requestId);

    [LoggerMessage(LogLevel.Warning, "Renewing the lease of authoring request {RequestId} failed ({Cause}). The host tries again.")]
    private partial void LogRenewFailed(Guid requestId, string cause);
}
