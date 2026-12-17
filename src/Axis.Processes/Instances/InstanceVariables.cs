using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Data.Records;

namespace Axis.Processes.Instances;

/// <summary>
/// The start values, the read values and the written values of the variables of a process instance. A variable
/// starts <c>null</c>, or <c>[]</c> when it is a list. See
/// <see href="docs/reference/processes.md#variables">variables</see> and
/// <see href="docs/reference/process-tables.md#process-instances">process tables</see>.
/// </summary>
internal static class InstanceVariables
{
    /// <summary>The start values of the variables the process declares: <c>null</c> for a scalar, <c>[]</c> for a list, and <c>{}</c> for none.</summary>
    public static JsonObject Start(ProcessModel process)
    {
        ArgumentNullException.ThrowIfNull(process);
        var json = new JsonObject();
        foreach (var variable in process.Variables)
        {
            json[variable.Name] = variable.List ? new JsonArray() : null;
        }

        return json;
    }

    /// <summary>
    /// Maps each non-list variable to the CLR value the interpreter reads, finding its stored value by name ignoring letter case.
    /// A variable the <paramref name="stored"/> object lacks, or all of them when it is <see langword="null"/>, reads as its start value, <c>null</c>.
    /// The first variable whose decimal cannot be held exactly is <see cref="VariableValues.Inexact"/>.
    /// </summary>
    public static VariableValues Values(ProcessModel process, JsonObject? stored)
    {
        ArgumentNullException.ThrowIfNull(process);
        var values = new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase);
        string? inexact = null;
        foreach (var variable in process.Variables.Where(variable => !variable.List))
        {
            if (!RecordClrValues.TryFromStored(variable.Type, Find(stored, variable.Name), out var value))
            {
                inexact ??= variable.Name;
            }

            values[variable.Name] = value;
        }

        return new VariableValues(values, inexact);
    }

    /// <summary>
    /// Returns the object to store: the start values, then the <paramref name="stored"/> value of each declared variable, then each
    /// of <paramref name="set"/>. A null value is stored as JSON <c>null</c>. Returns <see langword="null"/> when a value has no stored form
    /// for its variable's type.
    /// </summary>
    public static JsonObject? Merge(ProcessModel process, JsonObject? stored, IEnumerable<(ProcessVariableModel Variable, object? Value)> set)
    {
        ArgumentNullException.ThrowIfNull(process);
        ArgumentNullException.ThrowIfNull(set);
        var json = WithStored(process, stored);
        foreach (var (variable, value) in set)
        {
            if (value is null)
            {
                json[variable.Name] = null;
            }
            else if (ProcessValues.TryToStored(variable.Type, value, out var node))
            {
                json[variable.Name] = node;
            }
            else
            {
                return null;
            }
        }

        return json;
    }

    /// <summary>
    /// Returns the object to store when a <c>repeat</c> ends: the start values, then the <paramref name="stored"/> values, then
    /// <paramref name="values"/> as the list of <paramref name="variable"/>. See <c>docs/reference/process-blocks.md#repeat-step</c>.
    /// </summary>
    public static JsonObject WithList(ProcessModel process, JsonObject? stored, ProcessVariableModel variable, JsonArray values)
    {
        ArgumentNullException.ThrowIfNull(process);
        ArgumentNullException.ThrowIfNull(variable);
        ArgumentNullException.ThrowIfNull(values);
        var json = WithStored(process, stored);
        json[variable.Name] = values;
        return json;
    }

    private static JsonObject WithStored(ProcessModel process, JsonObject? stored)
    {
        var json = Start(process);
        foreach (var variable in process.Variables)
        {
            if (Find(stored, variable.Name) is { } node)
            {
                json[variable.Name] = node.DeepClone();
            }
        }

        return json;
    }

    private static JsonNode? Find(JsonObject? stored, string name) =>
        stored?.FirstOrDefault(entry => string.Equals(entry.Key, name, StringComparison.OrdinalIgnoreCase)).Value;
}

/// <summary>The values of a process's non-list variables, by name, and the name of the first one that cannot be held exactly as a decimal, or null.</summary>
internal sealed record VariableValues(IReadOnlyDictionary<string, object?> Values, string? Inexact);
