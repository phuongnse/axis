using System.Collections;
using System.Globalization;

namespace Axis.Server.Tests;

/// <summary>
/// Waits for an effect another thread or process writes, such as a worker's row or log entry.
/// <c>WaitForAsync</c> returns the first value that meets its condition. On a time-out it fails
/// with the caller's text and the last value it read.
/// </summary>
internal static class Polling
{
    public static Task WaitUntilAsync(Func<bool> condition, string failure, TimeSpan? timeout = null) =>
        WaitUntilAsync(() => Task.FromResult(condition()), failure, timeout);

    public static async Task WaitUntilAsync(Func<Task<bool>> condition, string failure, TimeSpan? timeout = null)
    {
        var deadline = DateTime.UtcNow + (timeout ?? TimeSpan.FromSeconds(30));
        while (!await condition())
        {
            Assert.True(DateTime.UtcNow < deadline, failure);
            await Task.Delay(TimeSpan.FromMilliseconds(50), TestContext.Current.CancellationToken);
        }
    }

    public static Task<T> WaitForAsync<T>(Func<T> read, Func<T, bool> until, string failure, TimeSpan? timeout = null) =>
        WaitForAsync(() => Task.FromResult(read()), until, failure, timeout);

    public static async Task<T> WaitForAsync<T>(Func<Task<T>> read, Func<T, bool> until, string failure, TimeSpan? timeout = null)
    {
        var deadline = DateTime.UtcNow + (timeout ?? TimeSpan.FromSeconds(30));
        while (true)
        {
            var value = await read();
            if (until(value))
            {
                return value;
            }

            if (DateTime.UtcNow >= deadline)
            {
                Assert.Fail($"{failure} Last value: {Describe(value)}");
            }

            await Task.Delay(TimeSpan.FromMilliseconds(50), TestContext.Current.CancellationToken);
        }
    }

    private static string Describe(object? value)
    {
        if (value is null)
        {
            return "null";
        }

        if (value is string text)
        {
            return text;
        }

        if (value is IEnumerable items)
        {
            return "[" + string.Join(", ", items.Cast<object?>().Select(Describe)) + "]";
        }

        return Convert.ToString(value, CultureInfo.InvariantCulture) ?? "null";
    }
}
