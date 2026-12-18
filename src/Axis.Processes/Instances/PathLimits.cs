namespace Axis.Processes.Instances;

/// <summary>How the worker limits the paths of one instance and the items and passes of one repeat, see docs/reference/process-execution.md#paths.</summary>
/// <param name="MaxPathsAtOnce">
/// The paths one instance may run at once, which are its <c>running</c> and <c>waiting</c> paths. At least 1.
/// </param>
/// <param name="MaxRepeatItems">The items of a <c>forEach</c> repeat, and the number of a <c>times</c> repeat. At least 1.</param>
/// <param name="MaxRepeatPasses">The passes of one repeat. At least 1.</param>
public sealed record PathLimits(int MaxPathsAtOnce, int MaxRepeatItems, int MaxRepeatPasses)
{
    /// <summary>The default of <c>Worker:MaxPathsAtOnce</c>.</summary>
    public const int DefaultMaxPathsAtOnce = 100;

    /// <summary>The default of <c>Worker:MaxRepeatItems</c>.</summary>
    public const int DefaultMaxRepeatItems = 1000;

    /// <summary>The default of <c>Worker:MaxRepeatPasses</c>.</summary>
    public const int DefaultMaxRepeatPasses = 1000;

    /// <summary>The limits a host that reads no worker settings uses.</summary>
    public static readonly PathLimits Default = new(DefaultMaxPathsAtOnce, DefaultMaxRepeatItems, DefaultMaxRepeatPasses);
}
