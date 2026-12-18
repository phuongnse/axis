using System.Globalization;
using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Expressions.Evaluation;

namespace Axis.Processes.Instances;

/// <summary>
/// The one mapping from the CLR value of a parameter or a variable to its stored JSON form, and the one error of
/// a stored decimal that cannot be held exactly. See
/// <see href="docs/reference/process-tables.md#process-instances">process tables</see>.
/// </summary>
internal static class ProcessValues
{
    private const string DateFormat = "yyyy-MM-dd";

    private const string DateTimeFormat = "yyyy-MM-dd'T'HH:mm:ss.ffffff'Z'";

    /// <summary>
    /// Maps the CLR <paramref name="value"/> of <paramref name="type"/> to its stored JSON form. An integer fills a decimal.
    /// Returns false, with a null <paramref name="node"/>, when the value is missing or its type does not fit.
    /// </summary>
    public static bool TryToStored(FieldType type, object? value, out JsonValue? node)
    {
        node = (type, value) switch
        {
            (FieldType.Text, string text) => JsonValue.Create(text),
            (FieldType.Integer, long number) => JsonValue.Create(number),
            (FieldType.Decimal, decimal number) => JsonValue.Create(number),
            // The checker lets an integer expression fill a decimal parameter, and the interpreter gives a long.
            (FieldType.Decimal, long number) => JsonValue.Create((decimal)number),
            (FieldType.Boolean, bool flag) => JsonValue.Create(flag),
            (FieldType.Date, DateOnly date) => JsonValue.Create(date.ToString(DateFormat, CultureInfo.InvariantCulture)),
            (FieldType.DateTime, DateTimeOffset time) => JsonValue.Create(time.UtcDateTime.ToString(DateTimeFormat, CultureInfo.InvariantCulture)),
            _ => null,
        };
        return node is not null;
    }

    /// <summary>The error of a stored decimal of the <paramref name="kind"/> (<c>parameter</c> or <c>variable</c>) <paramref name="name"/> that cannot be held exactly.</summary>
    public static ExpressionRuntimeError InexactError(string kind, string name) =>
        new(
            ExpressionRuntimeErrorKind.DecimalOverflow,
            $"The stored value of the {kind} '{name}' cannot be held exactly as a decimal at character 1.",
            0);
}
