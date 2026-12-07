using Axis.Data.Records;
using Axis.Processes.Instances;

namespace Axis.Processes.Tests;

/// <summary>
/// The work item kinds that the code defines: the public string constants whose names end in <c>WorkItemKind</c>,
/// in the Axis.Processes and Axis.Data assemblies. The tests that compare the kinds with the docs and with
/// <c>advanceTime</c> share this search, so both see the same kinds.
/// </summary>
internal static class WorkItemKinds
{
    public static IReadOnlyList<string> InCode() =>
        new[] { typeof(ProcessStarts).Assembly, typeof(ComputedBackfill).Assembly }
            .SelectMany(assembly => assembly.GetTypes())
            .SelectMany(type => type.GetFields(System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.FlattenHierarchy))
            .Where(field => field is { IsLiteral: true, IsInitOnly: false } && field.FieldType == typeof(string) && field.Name.EndsWith("WorkItemKind", StringComparison.Ordinal))
            .Select(field => (string)field.GetRawConstantValue()!)
            .Distinct()
            .ToList();
}
