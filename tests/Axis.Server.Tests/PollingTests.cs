using Xunit.Sdk;

namespace Axis.Server.Tests;

public sealed class PollingTests
{
    [Fact]
    public async Task It_returns_once_the_condition_holds()
    {
        var calls = 0;

        await Polling.WaitUntilAsync(() => ++calls >= 3, "The condition did not hold.");

        Assert.Equal(3, calls);
    }

    [Fact]
    public async Task It_fails_with_the_caller_message_when_the_deadline_passes()
    {
        var exception = await Assert.ThrowsAnyAsync<XunitException>(
            () => Polling.WaitUntilAsync(() => false, "The entry was not logged.", TimeSpan.FromMilliseconds(200)));

        Assert.Contains("The entry was not logged.", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task It_returns_the_first_value_that_meets_until()
    {
        var reads = 0;

        var value = await Polling.WaitForAsync(() => ++reads, n => n >= 3, "The count did not rise.");

        Assert.Equal(3, value);
        Assert.Equal(3, reads);
    }

    [Fact]
    public async Task It_fails_with_the_caller_text_and_the_last_value_on_one_line()
    {
        var exception = await Assert.ThrowsAnyAsync<XunitException>(
            () => Polling.WaitForAsync(
                () => Task.FromResult("running"),
                state => state == "done",
                "The instance did not finish.",
                TimeSpan.FromMilliseconds(200)));

        Assert.Equal("The instance did not finish. Last value: running", exception.Message);
    }

    [Fact]
    public async Task It_prints_a_list_as_its_items_on_a_time_out()
    {
        var exception = await Assert.ThrowsAnyAsync<XunitException>(
            () => Polling.WaitForAsync(
                () => new List<string> { "a", "b" },
                items => false,
                "The list did not match.",
                TimeSpan.FromMilliseconds(200)));

        Assert.Equal("The list did not match. Last value: [a, b]", exception.Message);
    }

    [Fact]
    public async Task It_prints_null_as_null_on_a_time_out()
    {
        var exception = await Assert.ThrowsAnyAsync<XunitException>(
            () => Polling.WaitForAsync(
                () => (string?)null,
                text => text is not null,
                "The value did not arrive.",
                TimeSpan.FromMilliseconds(200)));

        Assert.Equal("The value did not arrive. Last value: null", exception.Message);
    }
}
