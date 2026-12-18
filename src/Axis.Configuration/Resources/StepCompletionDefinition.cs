namespace Axis.Configuration.Resources;

/// <summary>
/// When a step is complete, as written. A <c>parallel</c> step takes a <see cref="Rule"/> and, for the rules
/// <c>count</c> and <c>condition</c>, a <see cref="Count"/> or a <see cref="Condition"/>, see
/// <c>docs/reference/process-blocks.md#parallel-step</c>. A task for several people takes a <see cref="Rule"/>, the
/// <see cref="Count"/> the rule <c>count</c> needs, and the outcome <see cref="Otherwise"/> taken when no outcome can
/// win, see <c>docs/reference/processes.md#steps</c>. The schema of a task lets any value through, so
/// <see cref="Compilation.ApplicationCompiler"/> reports a wrong one.
/// </summary>
public sealed record StepCompletionDefinition
{
    /// <summary>The rule that a parallel step is complete when every started branch has ended.</summary>
    public const string All = "all";

    /// <summary>The rule that a parallel step is complete when one started branch has ended.</summary>
    public const string Any = "any";

    /// <summary>The rule that a parallel step is complete when <see cref="Count"/> started branches have ended.</summary>
    public const string CountRule = "count";

    /// <summary>The rule that a parallel step is complete when its <see cref="Condition"/> is true.</summary>
    public const string ConditionRule = "condition";

    /// <summary>The rule: <c>all</c>, <c>any</c>, <c>count</c> or <c>condition</c> for a parallel step, <c>all</c>, <c>any</c>, <c>majority</c> or <c>count</c> for a task. Null only in a task that gave none.</summary>
    public string? Rule { get; init; }

    /// <summary>The number of branches that must end or people that must agree, for the rule <c>count</c>, or null.</summary>
    public decimal? Count { get; init; }

    /// <summary>The boolean expression that makes a parallel step complete, for the rule <c>condition</c>, or null.</summary>
    public string? Condition { get; init; }

    /// <summary>The outcome a task takes when no outcome can win, or null for a parallel step.</summary>
    public string? Otherwise { get; init; }
}
