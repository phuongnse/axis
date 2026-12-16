namespace Axis.Configuration.Resources;

/// <summary>
/// How a task for several people is decided, as written: its <see cref="Rule"/>, the <see cref="Count"/>
/// the rule <c>count</c> needs, and the outcome <see cref="Otherwise"/> taken when no outcome can win.
/// The schema lets any value through, so <see cref="Compilation.ApplicationCompiler"/> reports a wrong one.
/// See <c>docs/reference/processes.md#steps</c>.
/// </summary>
public sealed record TaskCompletionDefinition
{
    public string? Rule { get; init; }

    public decimal? Count { get; init; }

    public string? Otherwise { get; init; }
}
