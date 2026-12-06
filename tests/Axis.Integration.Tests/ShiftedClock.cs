namespace Axis.Integration.Tests;

/// <summary>The real clock moved by a set time, so timers and the poll interval run as they do and a test can pass the time of a wait or a usage limit's reset.</summary>
internal sealed class ShiftedClock : TimeProvider
{
    private long _shiftTicks;

    public void Shift(TimeSpan by) => Interlocked.Add(ref _shiftTicks, by.Ticks);

    public override DateTimeOffset GetUtcNow() => base.GetUtcNow() + TimeSpan.FromTicks(Interlocked.Read(ref _shiftTicks));
}
