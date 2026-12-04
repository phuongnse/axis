using Axis.Server.Tests;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// Waits for the lease of one work item to end by the database clock. The claim in <c>WorkItemQueue</c> takes an item whose
/// <c>lease_expires_at</c> is at or before <c>now()</c>, so once the lease has ended a new claim succeeds. A test that waits out a
/// lease uses this wait, not a sleep, see docs/testing.md#rules-for-tests.
/// </summary>
internal static class WorkItemLeases
{
    /// <summary>
    /// Waits until the item's lease end is at or before the database's <c>now()</c>, and returns both values. A time-out fails with
    /// the lease end and the database time it last read.
    /// </summary>
    public static Task<(DateTime? LeaseExpiresAt, DateTime Now)> WaitUntilEndedAsync(NpgsqlDataSource dataSource, Guid itemId) =>
        Polling.WaitForAsync<(DateTime? LeaseExpiresAt, DateTime Now)>(
            () => ReadAsync(dataSource, itemId),
            state => state.LeaseExpiresAt is { } end && end <= state.Now,
            "The lease of the work item did not end by the database clock.");

    private static async Task<(DateTime? LeaseExpiresAt, DateTime Now)> ReadAsync(NpgsqlDataSource dataSource, Guid itemId)
    {
        await using var command = dataSource.CreateCommand("SELECT lease_expires_at, now() FROM axis.process_work_items WHERE id = @id");
        command.Parameters.AddWithValue("id", itemId);
        await using var reader = await command.ExecuteReaderAsync(TestContext.Current.CancellationToken);
        if (!await reader.ReadAsync(TestContext.Current.CancellationToken))
        {
            throw new InvalidOperationException($"The work item {itemId} is not in the queue.");
        }

        var leaseExpiresAt = reader.IsDBNull(0) ? (DateTime?)null : reader.GetDateTime(0);
        return (leaseExpiresAt, reader.GetDateTime(1));
    }
}
