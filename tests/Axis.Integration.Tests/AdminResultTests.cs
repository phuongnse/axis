using Xunit.Sdk;

namespace Axis.Integration.Tests;

public sealed class AdminResultTests
{
    [Fact]
    public void A_matching_exit_code_passes()
    {
        new AdminResult(0, ["ok"], []).AssertExit(0);
    }

    [Fact]
    public void A_mismatch_prints_an_output_line_and_an_error_line()
    {
        var result = new AdminResult(1, ["the output line"], ["the error line"]);

        var message = Assert.ThrowsAny<XunitException>(() => result.AssertExit(0)).Message;

        Assert.Contains("Exit code: expected 0, actual 1", message);
        Assert.Contains("  the output line", message);
        Assert.Contains("  the error line", message);
    }
}
