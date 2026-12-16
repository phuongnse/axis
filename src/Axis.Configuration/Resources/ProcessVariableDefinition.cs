namespace Axis.Configuration.Resources;

/// <summary>
/// A process variable as written in the process file: its <c>name</c>, its scalar field <c>type</c>
/// and whether it is a <c>list</c> of that type, see <c>docs/reference/processes.md#variables</c>.
/// </summary>
public sealed record ProcessVariableDefinition
{
    public required string Name { get; init; }

    /// <summary>The type as written. The compiler checks that it is a scalar field type.</summary>
    public required string Type { get; init; }

    /// <summary>True when the variable holds a list of <see cref="Type"/>, or null for a single value.</summary>
    public bool? List { get; init; }
}
