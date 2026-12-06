using Axis.Studio;

namespace Axis.Server.Studio;

/// <summary>
/// Gives a page of a draft's diff the label of each resource by locale, as a revision's diff gives it, see
/// <c>docs/reference/authoring-revisions.md#draft-diff</c>. A removed resource takes its label from the commit the draft started
/// at, and every other from the page's tip. The authoring API's draft diff route, the request diff route of a request that is not
/// accepted and the MCP tool <c>diff_draft</c> all answer this page.
/// </summary>
internal static class StudioDraftDiffs
{
    /// <summary>
    /// The titled page of <paramref name="page"/>. It reads the files of the draft at the page's tip, and at its start only
    /// when the page removes a resource. A commit the draft's branch no longer holds is refused as <see cref="StudioDraftOutcome{T}"/> says.
    /// </summary>
    public static async Task<StudioDraftOutcome<StudioTitledDraftDiff>> TitleAsync(
        StudioDrafts drafts, string draft, StudioDraftDiff page, CancellationToken cancellationToken)
    {
        var tip = await drafts.FilesAsync(draft, page.Tip, cancellationToken);
        if (tip.Refusal is { } tipRefusal)
        {
            return StudioDraftOutcome<StudioTitledDraftDiff>.Refused(tipRefusal);
        }

        IReadOnlyList<(string File, byte[] Bytes)>? start = null;
        if (page.Resources.Any(change => change.Change == "removed"))
        {
            var read = await drafts.FilesAsync(draft, page.Start, cancellationToken);
            if (read.Refusal is { } startRefusal)
            {
                return StudioDraftOutcome<StudioTitledDraftDiff>.Refused(startRefusal);
            }

            start = read.Value;
        }

        return StudioDraftOutcome<StudioTitledDraftDiff>.Of(Title(page, tip.Value!, start));
    }

    /// <summary>
    /// The titled page of <paramref name="page"/> from files already read: those at its tip, and those at its start, which
    /// a page with a removed resource needs and any other may leave null.
    /// </summary>
    public static StudioTitledDraftDiff Title(
        StudioDraftDiff page, IReadOnlyList<(string File, byte[] Bytes)> tip, IReadOnlyList<(string File, byte[] Bytes)>? start)
    {
        var tipTitles = StudioResourceTitles.Read(StudioFolder.Resources(JsonFiles(tip)));
        var startTitles = StudioResourceTitles.Read(StudioFolder.Resources(JsonFiles(start ?? [])));
        return new StudioTitledDraftDiff(
            page.Start,
            page.Tip,
            [.. page.Resources.Select(change => new StudioTitledChange(
                change.File, change.Change, change.Id, change.Kind, change.Name, change.Before, change.After, change.Target,
                StudioResourceTitles.For(change, tipTitles, startTitles)))],
            page.Cursor);
    }

    private static IEnumerable<(string File, byte[] Bytes)> JsonFiles(IReadOnlyList<(string File, byte[] Bytes)> files) =>
        files.Where(file => file.File.EndsWith(".json", StringComparison.Ordinal));
}

/// <summary>One file a draft's diff changed, as <see cref="StudioRevisionChange"/> gives it, with the resource's label in each locale, or null when it has none.</summary>
internal sealed record StudioTitledChange(
    string File,
    string Change,
    string? Id,
    string? Kind,
    string? Name,
    string? Before,
    string? After,
    string? Target,
    IReadOnlyDictionary<string, string>? Titles);

/// <summary>A page of a draft's diff, as <see cref="StudioDraftDiff"/> gives it, with the entries of <see cref="StudioTitledChange"/>.</summary>
internal sealed record StudioTitledDraftDiff(string Start, string Tip, IReadOnlyList<StudioTitledChange> Resources, string? Cursor);
