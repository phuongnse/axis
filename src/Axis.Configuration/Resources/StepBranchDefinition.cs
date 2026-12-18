namespace Axis.Configuration.Resources;

/// <summary>
/// A branch of a decision or a parallel step as written. A decision branch has a <see cref="When"/> and a
/// <see cref="Next"/>. A parallel branch has a <see cref="Start"/> and its <see cref="Steps"/>, and may have a
/// <see cref="When"/>: see <c>docs/reference/process-blocks.md#parallel-step</c>.
/// </summary>
public sealed record StepBranchDefinition
{
    public required string Name { get; init; }

    /// <summary>The boolean expression over the subject record that makes a decision branch the one taken, or that makes a parallel branch start. Null for a parallel branch that always starts.</summary>
    public string? When { get; init; }

    /// <summary>The step a decision takes when the branch is true, or null for a parallel branch.</summary>
    public string? Next { get; init; }

    /// <summary>The name of the first step of a parallel branch, or null for a decision branch.</summary>
    public string? Start { get; init; }

    /// <summary>The steps of a parallel branch, which only its own transitions reach, or null for a decision branch.</summary>
    public IReadOnlyList<ProcessStepDefinition>? Steps { get; init; }

    /// <summary>The label of the branch, shown where the instance's graph names it, or null.</summary>
    public TextReference? Label { get; init; }
}
