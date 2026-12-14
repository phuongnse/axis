using System.Text.Json.Nodes;
using Axis.Agent.Models;

namespace Axis.Agent;

/// <summary>
/// The one policy that the working, the fixing and the review step share for a tool call of the model, see <c>docs/reference/authoring-requests.md#states</c>.
/// </summary>
internal static class DraftToolPolicy
{
    // The tools that write or check the draft name the request, and the first of them makes the draft, see docs/reference/revisions-and-drafts.md#drafts.
    private static readonly HashSet<string> _requestTools = new(StringComparer.Ordinal)
    {
        "write_resource",
        "delete_resource",
        "write_layer",
        "validate_draft",
        "write_package_file",
        "delete_package_file",
    };

    // The tools that need a draft that exists, and the agent host answers them itself until the request has one.
    private static readonly HashSet<string> _draftTools = new(StringComparer.Ordinal)
    {
        "check_expression",
        "diff_draft",
        "test_package",
    };

    // The read tools. They read the draft once the request has one, and the working folder before.
    private static readonly HashSet<string> _readTools = new(StringComparer.Ordinal)
    {
        "list_resources",
        "read_resource",
        "read_names",
        "list_package_files",
        "read_package_file",
    };

    // A tool that is not offered, a call that names another application, another request or another draft never reaches the MCP server. A write names the request, and a tool
    // that needs the draft gets it, once the request has one.
    internal static async Task<ModelToolResult> AnswerAsync(
        AuthoringStepContext context,
        string state,
        IReadOnlySet<string> offered,
        string application,
        RequestDraftRef draft,
        ModelToolCall call,
        CancellationToken cancellationToken)
    {
        if (!offered.Contains(call.Name))
        {
            return new ModelToolResult(call.Id, $"The tool is not offered in {state}.", true);
        }

        var (arguments, error) = ModelLoop.CheckInput(call, application);
        if (error is not null)
        {
            return new ModelToolResult(call.Id, error, true);
        }

        var isRequestTool = _requestTools.Contains(call.Name);
        if (isRequestTool || _draftTools.Contains(call.Name) || _readTools.Contains(call.Name))
        {
            arguments ??= [];
            if (isRequestTool && NamesOtherRequest(arguments, context.Request.Id))
            {
                return new ModelToolResult(call.Id, $"The tool may name only the request '{context.Request.Id:D}'.", true);
            }

            if (draft.Id is null && _draftTools.Contains(call.Name))
            {
                return new ModelToolResult(call.Id, "The request has no draft yet. Write first.", true);
            }

            if (arguments.TryGetPropertyValue("draft", out var named))
            {
                if (draft.Id is not { } known)
                {
                    return new ModelToolResult(call.Id, "The request has no draft yet. Name no draft.", true);
                }

                if (!(named is JsonValue value && value.TryGetValue<string>(out var text) && Guid.TryParse(text, out var parsed) && parsed == known))
                {
                    return new ModelToolResult(call.Id, $"The tool may name only the draft '{known:D}'.", true);
                }

                arguments.Remove("draft");
            }

            if (isRequestTool)
            {
                arguments["authoringRequest"] = context.Request.Id.ToString("D");
            }
            else if (draft.Id is { } id)
            {
                arguments["draft"] = id.ToString("D");
            }
        }

        var result = await context.Mcp.CallToolAsync(call.Name, arguments, cancellationToken);
        if (isRequestTool && draft.Id is null)
        {
            // The first write made the draft and the server stored its id on the request, so the later tools can use it.
            draft.Id = await context.FindDraftAsync(cancellationToken);
        }

        return new ModelToolResult(call.Id, result.StructuredContent?.ToJsonString() ?? result.Text, result.IsError);
    }

    private static bool NamesOtherRequest(JsonObject arguments, Guid request) =>
        arguments.TryGetPropertyValue("authoringRequest", out var named)
        && !(named is JsonValue value && value.TryGetValue<string>(out var text) && Guid.TryParse(text, out var parsed) && parsed == request);
}
