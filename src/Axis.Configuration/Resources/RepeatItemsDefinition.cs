namespace Axis.Configuration.Resources;

/// <summary>
/// The items a <c>repeat</c> step runs for, as <c>forEach</c> gives them: the name of a child collection or a
/// <c>references</c> field of the subject (<see cref="Field"/>), or a data source (<see cref="DataSource"/>).
/// Exactly one is set.
/// </summary>
public sealed record RepeatItemsDefinition
{
    /// <summary>The name of a child collection or <c>references</c> field of the subject entity, or null when the items come from a data source.</summary>
    public string? Field { get; init; }

    /// <summary>The name of the data source the items come from, or null when they come from a field.</summary>
    public string? DataSource { get; init; }
}
