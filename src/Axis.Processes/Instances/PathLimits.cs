namespace Axis.Processes.Instances;

/// <summary>How the worker limits the paths of one instance, see docs/reference/process-execution.md#paths.</summary>
/// <param name="MaxPathsAtOnce">
/// The paths one instance may run at once, which are its <c>running</c> and <c>waiting</c> paths. At least 1.
/// </param>
public sealed record PathLimits(int MaxPathsAtOnce)
{
    /// <summary>The default of <c>Worker:MaxPathsAtOnce</c>.</summary>
    public const int DefaultMaxPathsAtOnce = 100;

    /// <summary>The limits a host that reads no worker settings uses.</summary>
    public static readonly PathLimits Default = new(DefaultMaxPathsAtOnce);
}
