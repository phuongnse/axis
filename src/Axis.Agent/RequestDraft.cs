using System.Text.Json.Nodes;

namespace Axis.Agent;

/// <summary>
/// Makes the draft of an authoring request with <c>create_draft</c> and stores its id on the request, see <c>docs/reference/authoring-requests.md#states</c>. The
/// working step and the engine's <c>publish</c> and <c>updateChange</c> actions reuse a stored draft, and <c>replaceChange</c> makes a new one from the folder as it is
/// now, as a conflict does, see <c>docs/reference/authoring-request-engine.md#actions</c> and <c>docs/reference/authoring-requests.md#accepting</c>.
/// </summary>
internal static class RequestDraft
{
    /// <summary>
    /// The request's draft. It is made once, and its id is stored before the model's first call, so a step that runs again after an interruption reuses it.
    /// Null when the draft cannot be made.
    /// </summary>
    /// <exception cref="AuthoringClaimLostException">The host no longer holds the claim, or the request was dropped.</exception>
    public static async Task<Guid?> FindOrCreateAsync(AuthoringStepContext context, string application, CancellationToken cancellationToken) =>
        context.Request.DraftId is { } stored ? stored : await ReplaceAsync(context, application, cancellationToken);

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

    /// <summary>A new draft of the folder as it is now, stored in place of the request's draft. Null when the draft cannot be made.</summary>
    /// <exception cref="AuthoringClaimLostException">The host no longer holds the claim, or the request was dropped.</exception>
    public static async Task<Guid?> ReplaceAsync(AuthoringStepContext context, string application, CancellationToken cancellationToken)
    {
        var created = await context.Mcp.CallToolAsync("create_draft", new JsonObject { ["application"] = application }, cancellationToken);
        if (created.IsError
            || created.StructuredContent?["id"] is not JsonValue id || !id.TryGetValue<string>(out var text) || !Guid.TryParse(text, out var draft))
        {
            return null;
        }

        await context.SetDraftAsync(draft, cancellationToken);
        return draft;
    }
}
