namespace Axis.Agent;

/// <summary>
/// The id of the draft that a model session works in, which is null until the request has one. A request's first write through <c>authoringRequest</c> makes the draft
/// on the MCP server, and <see cref="DraftToolPolicy"/> reads the id back from the request's row, see <c>docs/reference/revisions-and-drafts.md#drafts</c>.
/// </summary>
internal sealed class RequestDraftRef(Guid? id)
{
    /// <summary>The request's draft, or null while it has none.</summary>
    public Guid? Id { get; set; } = id;
}
