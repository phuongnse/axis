using System.Threading.Channels;
using Npgsql;
using Xunit.Sdk;

namespace Axis.Integration.Tests;

/// <summary>A connection to the platform database that runs <c>LISTEN axis_work</c> and keeps the tenant ids it is sent.</summary>
internal sealed class WorkSignalListener : IAsyncDisposable
{
    private readonly string _platform;
    private readonly NpgsqlConnection _connection;
    private readonly Channel<string> _signals = Channel.CreateUnbounded<string>();
    private readonly CancellationTokenSource _stop = new();
    private Task _loop = Task.CompletedTask;

    private WorkSignalListener(string platform, NpgsqlConnection connection)
    {
        _platform = platform;
        _connection = connection;
    }

    public static async Task<WorkSignalListener> StartAsync(string platformConnectionString)
    {
        var connection = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(platformConnectionString) { Pooling = false }.ConnectionString);
        var listener = new WorkSignalListener(platformConnectionString, connection);
        connection.Notification += (_, notification) => listener._signals.Writer.TryWrite(notification.Payload);
        await connection.OpenAsync(TestContext.Current.CancellationToken);
        await using (var listen = new NpgsqlCommand("LISTEN axis_work", connection))
        {
            await listen.ExecuteNonQueryAsync(TestContext.Current.CancellationToken);
        }

        listener._loop = listener.WaitAsync();
        return listener;
    }

    /// <summary>Waits up to <paramref name="within"/> for a signal that names <paramref name="tenant"/>. Other signals are skipped.</summary>
    public async Task<bool> ReceivesAsync(string tenant, TimeSpan within)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);
        timeout.CancelAfter(within);
        try
        {
            while (await _signals.Reader.WaitToReadAsync(timeout.Token))
            {
                if (_signals.Reader.TryRead(out var payload) && payload == tenant)
                {
                    return true;
                }
            }
        }
        catch (OperationCanceledException) when (!TestContext.Current.CancellationToken.IsCancellationRequested)
        {
        }

        return false;
    }

    /// <summary>Forgets the signals received so far.</summary>
    public void Drain()
    {
        while (_signals.Reader.TryRead(out _))
        {
        }
    }

    /// <summary>
    /// Sends a marker from another connection and returns the tenant ids of the signals that arrived before it, in order. The
    /// marker is committed after every signal committed before the call, and PostgreSQL delivers the notifications in commit order,
    /// so each of those signals has arrived when the marker does. A test that checks no signal came by a step uses it after the step,
    /// see docs/testing.md#rules-for-tests.
    /// </summary>
    public async Task<IReadOnlyList<string>> SignalsBeforeMarkerAsync()
    {
        var token = TestContext.Current.CancellationToken;
        var marker = $"marker-{Guid.NewGuid():N}";
        await using (var connection = new NpgsqlConnection(_platform))
        {
            await connection.OpenAsync(token);
            await using var notify = new NpgsqlCommand("SELECT pg_notify('axis_work', @marker)", connection);
            notify.Parameters.AddWithValue("marker", marker);
            await notify.ExecuteNonQueryAsync(token);
        }

        var before = new List<string>();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(10));
        try
        {
            while (true)
            {
                var payload = await _signals.Reader.ReadAsync(timeout.Token);
                if (payload == marker)
                {
                    return before;
                }

                before.Add(payload);
            }
        }
        catch (OperationCanceledException) when (!token.IsCancellationRequested)
        {
            throw new XunitException("The marker signal did not arrive on the listener within 10 seconds.");
        }
    }

    public async ValueTask DisposeAsync()
    {
        await _stop.CancelAsync();
        try
        {
            await _loop;
        }
        catch (OperationCanceledException)
        {
        }

        await _connection.DisposeAsync();
        _stop.Dispose();
    }

    private async Task WaitAsync()
    {
        while (!_stop.IsCancellationRequested)
        {
            await _connection.WaitAsync(_stop.Token);
        }
    }
}
