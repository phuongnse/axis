namespace Axis.Configuration.Resources;

/// <summary>
/// A validation rule as written in the entity file. Whether the expression is a valid boolean
/// expression over the entity's fields, and whether <see cref="Field"/>, when given, names one of them, is
/// checked by <see cref="Compilation.ApplicationCompiler"/>.
/// </summary>
public sealed record ValidationDefinition
{
    /// <summary>The name of the validation, unique in the entity's validations ignoring letter case.</summary>
    public required string Name { get; init; }

    public required string Expression { get; init; }

    /// <summary>The text whose key is the message of a failure.</summary>
    public required TextReference Message { get; init; }

    /// <summary>
    /// The field a failure is reported on. Null leaves it out of the file: the validation then holds for the whole record,
    /// see docs/reference/entity-logic-and-sequences.md#entity-logic.
    /// </summary>
    public string? Field { get; init; }
}
