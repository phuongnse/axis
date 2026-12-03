namespace Axis.ControlPlane.Integration.Tests;

/// <summary>
/// A clock fixed at the time it is given, which a test moves by setting <see cref="Now"/>. A test that needs today's date takes it from here, see <c>docs/testing.md#rules-for-tests</c>.
/// </summary>
internal sealed class MovedClock(DateTimeOffset now) : TimeProvider
{
    public DateTimeOffset Now { get; set; } = now;

    public override DateTimeOffset GetUtcNow() => Now;
}
