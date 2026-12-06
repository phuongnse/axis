using System.Text.Json;
using Axis.Studio;
using TitleRead = System.Collections.Generic.IReadOnlyDictionary<
    System.Guid,
    (System.Collections.Generic.IReadOnlyDictionary<string, string> Titles,
        System.Collections.Generic.IReadOnlyDictionary<string, string> Descriptions,
        string? Locale)>;

namespace Axis.Server.Studio;

/// <summary>
/// Reads the label and the description of each resource by locale from a folder's JSON files, without compiling the
/// folder. An entity, a role, an identity provider and the manifest name a text key in <c>label</c>, a page and a site
/// in <c>title</c>, and every kind but a text resource and a layer may name one in <c>description</c>. Each text
/// resource gives the text of that key for its locale.
/// </summary>
internal static class StudioResourceTitles
{
    private static readonly IReadOnlyDictionary<string, string> _noTitles = new Dictionary<string, string>();

    /// <summary>
    /// The titles, the descriptions and the locale of each file of <paramref name="files"/>, keyed by the file's id.
    /// The titles and the descriptions are keyed by locale, and a locale whose text resource has no string for the key
    /// is left out. The titles are empty for a kind that has no label or title, and the descriptions for a file that
    /// has none, or a file that cannot be read. The locale is that of a text resource, else null.
    /// </summary>
    public static IReadOnlyDictionary<
        Guid,
        (IReadOnlyDictionary<string, string> Titles, IReadOnlyDictionary<string, string> Descriptions, string? Locale)> Read(
        IReadOnlyList<StudioFile> files)
    {
        var texts = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        var documents = new List<JsonDocument>();
        try
        {
            var locales = new Dictionary<Guid, string>();
            foreach (var file in files.Where(file => file.Kind == "text"))
            {
                if (Parse(file, documents) is { ValueKind: JsonValueKind.Object } root
                    && root.TryGetProperty("locale", out var locale)
                    && locale.ValueKind == JsonValueKind.String
                    && locale.GetString() is { } tag)
                {
                    locales[file.Id] = tag;
                    if (root.TryGetProperty("texts", out var entries)
                        && entries.ValueKind == JsonValueKind.Object
                        && !texts.ContainsKey(tag))
                    {
                        texts[tag] = entries;
                    }
                }
            }

            var result = new Dictionary<Guid, (IReadOnlyDictionary<string, string>, IReadOnlyDictionary<string, string>, string?)>();
            foreach (var file in files)
            {
                var titles = _noTitles;
                var descriptions = _noTitles;
                if (Parse(file, documents) is { ValueKind: JsonValueKind.Object } root)
                {
                    if (TitleProperty(file.Kind) is { } property)
                    {
                        titles = Titles(root, property, texts);
                    }

                    descriptions = Titles(root, "description", texts);
                }

                result[file.Id] = (titles, descriptions, locales.GetValueOrDefault(file.Id));
            }

            return result;
        }
        finally
        {
            foreach (var document in documents)
            {
                document.Dispose();
            }
        }
    }

    /// <summary>
    /// The labels of the resource a diff entry names, by locale, or null when it has none. A removed entry reads them from
    /// <paramref name="start"/>, the side the resource was on, and every other entry from <paramref name="tip"/>. An entry
    /// that names no resource, or one whose side lacks it, has none.
    /// </summary>
    public static IReadOnlyDictionary<string, string>? For(StudioRevisionChange change, TitleRead tip, TitleRead start)
    {
        var read = change.Change == "removed" ? start : tip;
        return Guid.TryParseExact(change.Id, "D", out var resourceId)
            && read.TryGetValue(resourceId, out var found)
            && found.Titles is { Count: > 0 } titles
                ? titles
                : null;
    }

    private static string? TitleProperty(string kind) => kind switch
    {
        "entity" or "role" or "identityProvider" or "application" => "label",
        "page" or "site" => "title",
        _ => null,
    };

    private static JsonElement? Parse(StudioFile file, List<JsonDocument> documents)
    {
        try
        {
            var document = JsonDocument.Parse(file.Bytes);
            documents.Add(document);
            return document.RootElement;
        }
        catch (JsonException)
        {
            // A file that is not JSON has no label. The list names it by its kind.
            return null;
        }
    }

    private static IReadOnlyDictionary<string, string> Titles(
        JsonElement root, string property, Dictionary<string, JsonElement> texts)
    {
        if (!root.TryGetProperty(property, out var value)
            || value.ValueKind != JsonValueKind.Object
            || !value.TryGetProperty("textKey", out var keyValue)
            || keyValue.ValueKind != JsonValueKind.String
            || keyValue.GetString() is not { } key)
        {
            return _noTitles;
        }

        var titles = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var (locale, entries) in texts)
        {
            if (entries.TryGetProperty(key, out var text) && text.ValueKind == JsonValueKind.String && text.GetString() is { } title)
            {
                titles[locale] = title;
            }
        }

        return titles;
    }
}
