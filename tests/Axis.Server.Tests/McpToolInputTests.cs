using System.Text.Json.Nodes;
using Axis.Server.Mcp;

namespace Axis.Server.Tests;

/// <summary>A tool input of the type <c>array</c> is a list of strings and one of the type <c>boolean</c> is <c>true</c> or <c>false</c>, see docs/reference/mcp-server.md#tools.</summary>
public sealed class McpToolInputTests
{
    private static readonly ToolDefinition _tool = new(
        "tool", "A tool.", [new ToolProperty("names", "Some names.", false, "array"), new ToolProperty("application", "The name.", true)]);

    [Fact]
    public void A_list_of_strings_is_kept_as_its_json_text()
    {
        var arguments = _tool.Read(JsonNode.Parse("""{"application":"A","names":["a","b"]}"""));

        Assert.Equal("""["a","b"]""", arguments!["names"]);
        Assert.Equal("[]", _tool.Read(JsonNode.Parse("""{"application":"A","names":[]}"""))!["names"]);
    }

    [Theory]
    [InlineData("\"a\"")]
    [InlineData("[1]")]
    [InlineData("[\"a\",null]")]
    [InlineData("[[\"a\"]]")]
    [InlineData("[{\"a\":\"b\"}]")]
    [InlineData("null")]
    [InlineData("{}")]
    [InlineData("1")]
    public void A_value_that_is_not_a_list_of_strings_breaks_the_input_schema(string value)
    {
        Assert.Null(_tool.Read(JsonNode.Parse($$"""{"application":"A","names":{{value}}}""")));
    }

    [Fact]
    public void A_boolean_is_kept_as_true_or_false()
    {
        var tool = new ToolDefinition("tool", "A tool.", [new ToolProperty("autoAccept", "A choice.", false, "boolean")]);

        Assert.Equal("true", tool.Read(JsonNode.Parse("""{"autoAccept":true}"""))!["autoAccept"]);
        Assert.Equal("false", tool.Read(JsonNode.Parse("""{"autoAccept":false}"""))!["autoAccept"]);
        Assert.Equal("boolean", tool.Describe()["inputSchema"]!["properties"]!["autoAccept"]!["type"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("\"true\"")]
    [InlineData("1")]
    [InlineData("0")]
    [InlineData("null")]
    [InlineData("[]")]
    [InlineData("{}")]
    public void A_value_that_is_not_a_boolean_breaks_the_input_schema(string value)
    {
        var tool = new ToolDefinition("tool", "A tool.", [new ToolProperty("autoAccept", "A choice.", false, "boolean")]);

        Assert.Null(tool.Read(JsonNode.Parse($$"""{"autoAccept":{{value}}}""")));
    }

    [Fact]
    public void The_schema_describes_the_list_with_items_of_type_string()
    {
        var properties = _tool.Describe()["inputSchema"]!["properties"]!;

        Assert.Equal("array", properties["names"]!["type"]!.GetValue<string>());
        Assert.Equal("string", properties["names"]!["items"]!["type"]!.GetValue<string>());
        Assert.Null(properties["application"]!["items"]);
    }

    [Theory]
    [InlineData("read_reference")]
    [InlineData("read_resource")]
    [InlineData("read_module_resource")]
    [InlineData("read_package_file")]
    [InlineData("list_applications")]
    [InlineData("list_resources")]
    [InlineData("read_names")]
    [InlineData("check_expression")]
    [InlineData("validate_draft")]
    [InlineData("list_package_files")]
    public void A_paged_tool_lists_an_optional_cursor_and_says_how_to_read_the_pages(string name)
    {
        var tool = Assert.Single(ListedTools(), entry => entry["name"]!.GetValue<string>() == name);

        var schema = tool["inputSchema"]!;
        Assert.Equal("string", schema["properties"]!["cursor"]!["type"]!.GetValue<string>());
        Assert.DoesNotContain(schema["required"]!.AsArray(), required => required!.GetValue<string>() == "cursor");
        Assert.Contains("cursor", tool["description"]!.GetValue<string>(), StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("write_resource")]
    [InlineData("delete_resource")]
    [InlineData("write_layer")]
    [InlineData("write_package_file")]
    [InlineData("delete_package_file")]
    [InlineData("run_scenarios")]
    [InlineData("test_package")]
    [InlineData("accept_draft")]
    public void A_write_or_run_tool_lists_no_cursor(string name)
    {
        var tool = Assert.Single(ListedTools(), entry => entry["name"]!.GetValue<string>() == name);

        Assert.Null(tool["inputSchema"]!["properties"]!["cursor"]);
    }

    [Theory]
    [InlineData("write_resource")]
    [InlineData("delete_resource")]
    [InlineData("write_layer")]
    [InlineData("write_package_file")]
    [InlineData("delete_package_file")]
    [InlineData("validate_draft")]
    [InlineData("run_scenarios")]
    [InlineData("accept_draft")]
    public void A_draft_tool_requires_the_authoring_request_and_has_no_draft_input(string name)
    {
        var tool = Assert.Single(ListedTools(), entry => entry["name"]!.GetValue<string>() == name);

        var schema = tool["inputSchema"]!;
        Assert.Contains(schema["required"]!.AsArray(), required => required!.GetValue<string>() == "authoringRequest");
        Assert.NotNull(schema["properties"]!["authoringRequest"]);
        Assert.Null(schema["properties"]!["draft"]);
    }

    [Fact]
    public void The_server_serves_no_create_draft()
    {
        Assert.DoesNotContain("create_draft", McpServer.Tools);
        Assert.DoesNotContain(ListedTools(), entry => entry["name"]!.GetValue<string>() == "create_draft");
    }

    [Fact]
    public void A_paged_tool_accepts_a_cursor_and_a_tool_that_is_not_paged_does_not()
    {
        var paged = _tool with { Paged = true };

        Assert.Equal("c", paged.Read(JsonNode.Parse("""{"application":"A","cursor":"c"}"""))!["cursor"]);
        Assert.Null(_tool.Read(JsonNode.Parse("""{"application":"A","cursor":"c"}""")));
        Assert.Null(paged.Read(JsonNode.Parse("""{"application":"A","cursor":1}""")));
    }

    private static IEnumerable<JsonNode> ListedTools() => McpServer.ListTools()["tools"]!.AsArray().Select(tool => tool!);
}
