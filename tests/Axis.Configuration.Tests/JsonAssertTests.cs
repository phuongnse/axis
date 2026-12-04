using System.Text.Json;
using System.Text.Json.Nodes;
using Xunit.Sdk;

namespace Axis.Configuration.Tests;

public sealed class JsonAssertTests
{
    private static JsonNode? Parse(string json) => JsonNode.Parse(json);

    private static string Failure(string expected, string actual) =>
        Assert.ThrowsAny<XunitException>(() => JsonAssert.Equal(Parse(expected), Parse(actual))).Message;

    [Fact]
    public void A_differing_value_names_its_path_and_prints_both_documents()
    {
        var message = Failure(
            """{ "items": [ { "name": "a" }, { "name": "a" } ] }""",
            """{ "items": [ { "name": "a" }, { "name": "b" } ] }""");

        Assert.Contains("JSON differs at $.items[1].name: expected \"a\", actual \"b\"", message);
        Assert.Contains("Expected:\n  {\n    \"items\": [", message);
        Assert.Contains("Actual:\n  {\n    \"items\": [", message);
        Assert.Contains("\"name\": \"a\"", message);
        Assert.Contains("\"name\": \"b\"", message);
    }

    [Fact]
    public void Property_order_is_ignored()
    {
        JsonAssert.Equal(Parse("""{ "a": 1, "b": [1, 2] }"""), Parse("""{ "b": [1, 2], "a": 1 }"""));
    }

    [Fact]
    public void A_missing_property_is_reported_at_its_path()
    {
        Assert.Contains("JSON differs at $.b: expected 2, actual (missing)", Failure("""{ "a": 1, "b": 2 }""", """{ "a": 1 }"""));
    }

    [Fact]
    public void An_extra_property_is_reported_at_its_path()
    {
        Assert.Contains("JSON differs at $.b: expected (missing), actual 2", Failure("""{ "a": 1 }""", """{ "a": 1, "b": 2 }"""));
    }

    [Fact]
    public void Arrays_of_different_length_are_reported()
    {
        Assert.Contains("JSON differs at $.x: expected 2 items, actual 3 items", Failure("""{ "x": [1, 2] }""", """{ "x": [1, 2, 3] }"""));
    }

    [Fact]
    public void A_different_kind_of_value_is_reported()
    {
        Assert.Contains("JSON differs at $.a: expected \"1\", actual 1", Failure("""{ "a": "1" }""", """{ "a": 1 }"""));
    }

    [Fact]
    public void Null_against_an_object_is_reported_at_the_root()
    {
        var error = Assert.ThrowsAny<XunitException>(() => JsonAssert.Equal(null, Parse("""{ "a": 1 }""")));

        Assert.Contains("JSON differs at $: expected null, actual {\"a\":1}", error.Message);
    }

    [Fact]
    public void A_property_name_that_is_not_an_identifier_is_written_in_brackets()
    {
        Assert.Contains("JSON differs at $['a b']: expected 1, actual 2", Failure("""{ "a b": 1 }""", """{ "a b": 2 }"""));
    }

    [Fact]
    public void Elements_pass_when_equal_and_report_a_path_when_they_differ()
    {
        JsonAssert.Equal(JsonDocument.Parse("""{ "a": 1, "b": 2 }""").RootElement, JsonDocument.Parse("""{ "b": 2, "a": 1 }""").RootElement);

        var error = Assert.ThrowsAny<XunitException>(() =>
            JsonAssert.Equal(JsonDocument.Parse("""{ "a": [1] }""").RootElement, JsonDocument.Parse("""{ "a": [2] }""").RootElement));

        Assert.Contains("JSON differs at $.a[0]: expected 1, actual 2", error.Message);
    }
}
