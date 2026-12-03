namespace Axis.Configuration.Tests;

/// <summary>
/// Checks the exit code of a command. A failure prints both codes and the command's output, so the cause shows in the log,
/// see docs/testing.md#rules-for-tests.
/// </summary>
internal static class CommandAssert
{
    public static void Exit(int expected, int actual, string output)
    {
        if (expected == actual)
        {
            return;
        }

        var indented = string.Join('\n', output.Split('\n').Select(line => "  " + line));
        Assert.Fail($"Exit code: expected {expected}, actual {actual}\nOutput:\n{indented}");
    }
}
