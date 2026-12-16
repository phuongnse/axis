namespace Axis.Configuration.Resources;

/// <summary>
/// When a parallel step is complete, as written: a rule and what it needs. See
/// <c>docs/reference/process-blocks.md#parallel-step</c>.
/// </summary>
public sealed record ParallelCompletionDefinition
{
    /// <summary>The rule that a parallel step is complete when every started branch has ended.</summary>
    public const string All = "all";

    /// <summary>The rule: <c>all</c>, <c>any</c>, <c>count</c> or <c>condition</c>.</summary>
    public required string Rule { get; init; }

    /// <summary>The number of branches that must end, for the rule <c>count</c>, or null.</summary>
    public int? Count { get; init; }

    /// <summary>The boolean expression that makes the step complete, for the rule <c>condition</c>, or null.</summary>
    public string? Condition { get; init; }
}
