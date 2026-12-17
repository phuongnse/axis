namespace Axis.Configuration.Resources;

/// <summary>
/// An entry of a step's <c>onError</c> as written: the kind of failure and the step to go on at when the step fails for
/// that kind. See <see href="docs/reference/processes.md#error-paths"/>.
/// </summary>
public sealed record StepErrorDefinition
{
    /// <summary>A connector or package call that failed.</summary>
    public const string Call = "call";

    /// <summary>A record write that was refused.</summary>
    public const string Record = "record";

    /// <summary>An expression that failed.</summary>
    public const string Expression = "expression";

    /// <summary>A limit that was reached.</summary>
    public const string Limit = "limit";

    /// <summary>Any failure that the other entries of the step do not name.</summary>
    public const string Any = "any";

    /// <summary>The kinds an entry may name, matched exactly and case-sensitively.</summary>
    public static readonly IReadOnlySet<string> Kinds = new HashSet<string>(StringComparer.Ordinal) { Call, Record, Expression, Limit, Any };

    /// <summary>The kind of failure, one of <see cref="Kinds"/>. The compiler reports any other.</summary>
    public required string Error { get; init; }

    /// <summary>The step of the same list to go on at.</summary>
    public required string Next { get; init; }
}
