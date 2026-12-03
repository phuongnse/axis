using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Axis.Configuration.Tests;

/// <summary>
/// Compares JSON by value, as <see cref="JsonNode.DeepEquals"/> does, so object property order is ignored. A failure names the
/// path of the first difference and prints both documents, see docs/testing.md#rules-for-tests.
/// </summary>
internal static partial class JsonAssert
{
    private static readonly JsonSerializerOptions _indented = new() { WriteIndented = true };

    public static void Equal(JsonNode? expected, JsonNode? actual)
    {
        if (JsonNode.DeepEquals(expected, actual))
        {
            return;
        }

        var (path, expectedValue, actualValue) = FirstDifference(expected, actual, "$") ?? ("$", Show(expected), Show(actual));
        Assert.Fail(
            $"JSON differs at {path}: expected {expectedValue}, actual {actualValue}\nExpected:\n{Pretty(expected)}\nActual:\n{Pretty(actual)}");
    }

    public static void Equal(JsonElement expected, JsonElement actual)
    {
        if (JsonElement.DeepEquals(expected, actual))
        {
            return;
        }

        Equal(JsonNode.Parse(expected.GetRawText()), JsonNode.Parse(actual.GetRawText()));
    }

    private static (string Path, string Expected, string Actual)? FirstDifference(JsonNode? expected, JsonNode? actual, string path)
    {
        if (JsonNode.DeepEquals(expected, actual))
        {
            return null;
        }
        if (expected is null || actual is null || expected.GetValueKind() != actual.GetValueKind())
        {
            return (path, Show(expected), Show(actual));
        }

        if (expected is JsonObject expectedObject && actual is JsonObject actualObject)
        {
            foreach (var (name, value) in expectedObject)
            {
                if (!actualObject.TryGetPropertyValue(name, out _))
                {
                    return (Member(path, name), Show(value), "(missing)");
                }
            }

            foreach (var (name, value) in actualObject)
            {
                if (!expectedObject.TryGetPropertyValue(name, out _))
                {
                    return (Member(path, name), "(missing)", Show(value));
                }
            }

            foreach (var (name, value) in expectedObject)
            {
                var found = FirstDifference(value, actualObject[name], Member(path, name));
                if (found is not null)
                {
                    return found;
                }
            }

            return null;
        }

        if (expected is JsonArray expectedArray && actual is JsonArray actualArray)
        {
            for (var index = 0; index < Math.Min(expectedArray.Count, actualArray.Count); index++)
            {
                var found = FirstDifference(expectedArray[index], actualArray[index], $"{path}[{index}]");
                if (found is not null)
                {
                    return found;
                }
            }

            return expectedArray.Count == actualArray.Count
                ? null
                : (path, $"{expectedArray.Count} items", $"{actualArray.Count} items");
        }

        return (path, Show(expected), Show(actual));
    }

    private static string Member(string path, string name) =>
        Identifier().IsMatch(name) ? $"{path}.{name}" : $"{path}['{name.Replace("'", "\\'")}']";

    private static string Show(JsonNode? node) => node?.ToJsonString() ?? "null";

    private static string Pretty(JsonNode? node) =>
        node is null ? "null" : string.Join('\n', node.ToJsonString(_indented).Split('\n').Select(line => "  " + line.TrimEnd('\r')));

    [GeneratedRegex("^[A-Za-z_][A-Za-z0-9_]*$")]
    private static partial Regex Identifier();
}
