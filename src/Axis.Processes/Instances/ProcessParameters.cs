using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Data.Records;
using Axis.Expressions.Evaluation;

namespace Axis.Processes.Instances;

/// <summary>
/// Reads the stored parameter values of a process without a subject and evaluates its expressions
/// over them. The expressions read no record, so no record is locked or read. In the body of a <c>repeat</c> step
/// they read the pass's <c>number</c> and <c>item</c> id, see
/// <see href="docs/reference/process-blocks.md#repeat-step">the repeat step</see>. A path through the item is not read.
/// </summary>
internal static class ProcessParameters
{
    /// <summary>
    /// Maps the CLR <paramref name="values"/> of a trigger, by parameter name ignoring letter case, to the
    /// stored JSON form of each parameter the process declares. An integer fills a decimal parameter. Returns null when a value is missing or
    /// its type does not fit the parameter's type.
    /// </summary>
    public static JsonObject? ToJson(ProcessModel process, IReadOnlyDictionary<string, object?> values)
    {
        ArgumentNullException.ThrowIfNull(process);
        ArgumentNullException.ThrowIfNull(values);
        var json = new JsonObject();
        foreach (var parameter in process.Parameters)
        {
            var value = values.FirstOrDefault(entry => string.Equals(entry.Key, parameter.Name, StringComparison.OrdinalIgnoreCase)).Value;
            ProcessValues.TryToStored(parameter.Type, value, out var node);
            if (node is null)
            {
                return null;
            }

            json[parameter.Name] = node;
        }

        return json;
    }

    /// <summary>
    /// Maps each parameter the process declares to the CLR value the interpreter reads, matching names
    /// ignoring letter case. A parameter the values lack reads as null. The <paramref name="variables"/> join the
    /// values, see <see href="docs/reference/processes.md#variables">variables</see>. A parameter cannot share a variable's name (AXC0387).
    /// The <paramref name="pass"/> is the pass of the <c>repeat</c> step an expression runs in. Its name joins the values after the
    /// parameters and variables, so one of the same name wins, as in the checker's scope.
    /// </summary>
    public static ParameterValues Values(ProcessModel process, JsonObject? parameters, VariableValues? variables = null, ExpressionPass? pass = null)
    {
        ArgumentNullException.ThrowIfNull(process);
        var values = new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase);
        string? inexact = null;
        string? inexactVariable = null;
        if (variables is not null)
        {
            foreach (var (name, value) in variables.Values)
            {
                values[name] = value;
            }

            inexactVariable = variables.Inexact;
        }

        foreach (var parameter in process.Parameters)
        {
            var node = parameters?.FirstOrDefault(entry => string.Equals(entry.Key, parameter.Name, StringComparison.OrdinalIgnoreCase)).Value;
            if (!RecordClrValues.TryFromStored(parameter.Type, node, out var value))
            {
                inexact ??= parameter.Name;
            }

            values[parameter.Name] = value;
        }

        if (pass is not null)
        {
            values.TryAdd(pass.Name, ExpressionPass.Key);
        }

        return new ParameterValues(new ExpressionValues(values), inexact, inexactVariable, pass);
    }

    /// <summary>
    /// The resolver of the pass's own target, or null without a pass, so an expression that names a record still fails as before.
    /// </summary>
    private static ExpressionRecordResolver? PassRecords(ExpressionPass? pass) =>
        pass is null
            ? null
            : (target, id) => pass.TryResolve(target, out var passValues)
                ? passValues
                : throw new InvalidOperationException($"The record '{id}' of '{target}' is not read in a process without a subject.");

    /// <summary>
    /// Evaluates <paramref name="expression"/> over <paramref name="values"/>, with <paramref name="now"/> as
    /// the time of <c>now()</c> and <paramref name="timeZone"/> as the zone of <c>today()</c> and <c>toDate</c>, and <paramref name="accountability"/> as what <c>accountableUser()</c> and <c>decisionTask()</c> give. A parameter or variable that holds a decimal that cannot be held exactly is a
    /// <see cref="ExpressionRuntimeErrorKind.DecimalOverflow"/> error, as it is for a record field.
    /// </summary>
    public static ExpressionEvaluationResult Evaluate(ExpressionModel expression, ParameterValues values, DateTimeOffset now, TimeZoneInfo timeZone, ExpressionAccountability? accountability = null)
    {
        ArgumentNullException.ThrowIfNull(expression);
        ArgumentNullException.ThrowIfNull(values);
        ArgumentNullException.ThrowIfNull(timeZone);
        return values.InexactError() is { } inexact
            ? new ExpressionEvaluationResult(null, inexact)
            : ExpressionInterpreter.Evaluate(expression.Syntax, expression.Check, values.Values, PassRecords(values.Pass), now, timeZone, accountability: accountability);
    }
}

/// <summary>
/// The values of a process's parameters and variables, the name of the first parameter that cannot be held exactly as a decimal, or null,
/// the name of the first variable that cannot, or null, and the pass of the repeat step the expression runs in, or null.
/// </summary>
internal sealed record ParameterValues(ExpressionValues Values, string? Inexact, string? InexactVariable = null, ExpressionPass? Pass = null)
{
    /// <summary>The run-time error of the first stored decimal that cannot be held exactly, or null when all can.</summary>
    public ExpressionRuntimeError? InexactError() =>
        Inexact is { } parameter ? ProcessValues.InexactError("parameter", parameter)
        : InexactVariable is { } variable ? ProcessValues.InexactError("variable", variable)
        : null;
}
