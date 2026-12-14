using System.Text.Json.Nodes;

namespace Axis.Agent;

/// <summary>
/// The draft of an authoring request, see <c>docs/reference/authoring-requests.md#states</c>. The agent never makes it: the first write that names the request
/// through <c>authoringRequest</c> does, and the MCP server stores the draft's id on the request, see <c>docs/reference/revisions-and-drafts.md#drafts</c>. The
/// engine's <c>publish</c> and <c>updateChange</c> actions use a stored draft, and <c>replaceChange</c> clears it, so the next write starts a new draft from the
/// folder as it is now, as a conflict does, see <c>docs/reference/authoring-request-engine.md#actions</c> and <c>docs/reference/authoring-requests.md#accepting</c>.
/// </summary>
internal static class RequestDraft
{
    /// <summary>
    /// The draft's tip, read with <c>diff_draft</c>: the version the engine is given for the draft, see <c>docs/reference/model-bindings.md#the-runner</c>. The runner's write
    /// stages and the engine's draft actions share it. Null when the tool answers an error or no tip.
    /// </summary>
    public static async Task<string?> TipAsync(AuthoringStepContext context, string application, Guid draft, CancellationToken cancellationToken)
    {
        var diff = await context.Mcp.ReadToolAsync(
            "diff_draft", new JsonObject { ["application"] = application, ["draft"] = draft.ToString("D") }, cancellationToken);
        return !diff.IsError && diff.StructuredContent?["tip"] is JsonValue value && value.TryGetValue<string>(out var tip) && tip.Length > 0 ? tip : null;
    }

    /// <summary>Clears the request's stored draft, so the next write makes a new one. The conflicted draft stays in the revisions repository.</summary>
    /// <exception cref="AuthoringClaimLostException">The host no longer holds the claim, or the request was dropped.</exception>
    public static Task ClearAsync(AuthoringStepContext context, CancellationToken cancellationToken) => context.SetDraftAsync(null, cancellationToken);
}
