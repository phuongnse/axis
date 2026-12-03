using Xunit.Sdk;

namespace Axis.Configuration.Tests;

public sealed class CommandAssertTests
{
    [Fact]
    public void A_matching_exit_code_passes()
    {
        CommandAssert.Exit(0, 0, "any output");
    }

    [Fact]
    public void A_mismatch_prints_both_codes_and_the_output()
    {
        var message = Assert.ThrowsAny<XunitException>(() => CommandAssert.Exit(0, 1, "first line\nsecond line")).Message;

        Assert.Contains("Exit code: expected 0, actual 1", message);
        Assert.Contains("  first line\n  second line", message);
    }
}
