namespace Axis.Configuration.Resources;

/// <summary>
/// What a <c>repeat</c> step gathers from its passes: the name of the list that receives one value from each
/// pass (<see cref="Into"/>) and the expression that gives that value, checked in the scope of the
/// repeat's body (<see cref="Value"/>). See <c>docs/reference/process-blocks.md#repeat-step</c>.
/// </summary>
public sealed record RepeatGatherDefinition
{
    /// <summary>The name of the list the values go into.</summary>
    public required string Into { get; init; }

    /// <summary>The expression of one pass's value.</summary>
    public required string Value { get; init; }
}
