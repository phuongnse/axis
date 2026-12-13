using System.Text;
using System.Text.Json.Nodes;

namespace Axis.Data.Storage;

/// <summary>
/// The shape of a plan and its title, see <c>docs/reference/authoring-requests.md#states</c>. The agent host checks the plan the model gives in its
/// <c>propose_plan</c> call with <see cref="TryRead"/>, and the MCP server checks the plan an outside app gives, see <c>docs/reference/mcp-server.md#tools</c>,
/// so one check serves both. <see cref="TryRead"/> checks strictly and builds the plan as an object with all eight groups, so a stored plan always has them, and
/// <c>noChange</c> when the call gave it. A stored plan has <c>parts</c> only when the call gave them, and only the planning step may give them, see
/// <c>docs/reference/authoring-requests.md#states</c>: a plan an outside app proposes is never sent to the engine, so its parts could never become a split.
/// </summary>
public static class AuthoringPlans
{
    /// <summary>The most characters a title has.</summary>
    public const int MaxTitle = 80;

    /// <summary>The most bytes a plan has as JSON.</summary>
    public const int MaxBytes = 64 * 1024;

    /// <summary>Axis's checklist, see <c>docs/reference/authoring-requests.md#states</c>. A plan answers each item, in this order and word for word.</summary>
    public static readonly IReadOnlyList<string> ChecklistItems =
    [
        "The draft does what the request and the approved plan say, and nothing more.",
        "A change that a built-in module covers uses it, with a customization layer.",
        "Each behaviour that the draft adds or changes has a scenario.",
        "Every text the draft adds has each locale the application offers.",
    ];

    private static readonly HashSet<string> _planKeys = new(StringComparer.Ordinal)
    {
        "summary", "noChange", "questions", "changes", "decisions", "risks", "checks", "checklist", "details",
    };

    /// <summary>The most parts a split has, as <c>splitParts</c> allows, see <c>docs/reference/authoring-request-engine.md#axiss-policies</c>.</summary>
    private const int MaxParts = 10;

    /// <summary>
    /// Checks a title and a plan and builds them. <c>summary</c> is required, at least one change is required unless the plan has <c>noChange</c>, a text that says why no
    /// change is needed (a plan that has it may leave <c>changes</c> empty or out), unknown properties are refused, <c>checklist</c> holds <see cref="ChecklistItems"/> in
    /// order, and the plan is at most <see cref="MaxBytes"/> as UTF-8 JSON. A missing optional group is stored as an empty list. <c>parts</c> is an unknown property
    /// unless <paramref name="allowParts"/> is set, see <see cref="TryParts"/> for its rules.
    /// </summary>
    /// <returns><see langword="true"/> with the title and the plan, or <see langword="false"/> with one short sentence that names what is wrong.</returns>
    public static bool TryRead(JsonNode? title, JsonNode? plan, out string? builtTitle, out JsonObject? builtPlan, out string? error, bool allowParts = false)
    {
        builtTitle = null;
        builtPlan = null;
        if (!TryText(title, out var text))
        {
            error = "The title must be a text that is not blank.";
            return false;
        }

        if (text.Trim().Length > MaxTitle)
        {
            error = $"The title must have at most {MaxTitle} characters.";
            return false;
        }

        if (plan is not JsonObject given)
        {
            error = "The plan must be an object.";
            return false;
        }

        if (given.FirstOrDefault(pair => !_planKeys.Contains(pair.Key) && !(allowParts && pair.Key == "parts")) is { Key: { } unknownGroup })
        {
            error = $"The plan has an unknown property '{unknownGroup}'.";
            return false;
        }

        var built = new JsonObject();
        if (!TryText(given["summary"], out var summary))
        {
            error = "The plan's summary must be a text that is not blank.";
            return false;
        }

        built["summary"] = summary;
        string? noChange = null;
        if (given["noChange"] is not null)
        {
            if (!TryText(given["noChange"], out var reason))
            {
                error = "The plan's noChange must be a text that is not blank.";
                return false;
            }

            noChange = reason;
        }

        if (!TryQuestions(given["questions"], out var questions, out error)
            || !TryTexts(given["changes"], "changes", required: noChange is null, out var changes, out error)
            || !TryDecisions(given["decisions"], out var decisions, out error)
            || !TryTexts(given["risks"], "risks", required: false, out var risks, out error)
            || !TryTexts(given["checks"], "checks", required: false, out var checks, out error)
            || !TryChecklist(given["checklist"], out var checklist, out error)
            || !TryTexts(given["details"], "details", required: false, out var details, out error))
        {
            return false;
        }

        JsonArray? parts = null;
        if (given["parts"] is not null
            && !TryParts(given["parts"], text, noChange is not null, questions.Count, out parts, out error))
        {
            return false;
        }

        built["questions"] = questions;
        built["changes"] = changes;
        built["decisions"] = decisions;
        built["risks"] = risks;
        built["checks"] = checks;
        built["checklist"] = checklist;
        built["details"] = details;
        if (parts is not null)
        {
            built["parts"] = parts;
        }

        if (noChange is not null)
        {
            built["noChange"] = noChange;
        }

        if (Encoding.UTF8.GetByteCount(built.ToJsonString()) > MaxBytes)
        {
            error = $"The plan must have at most {MaxBytes / 1024} KiB.";
            return false;
        }

        error = null;
        builtTitle = text.Trim();
        builtPlan = built;
        return true;
    }

    private static bool TryText(JsonNode? node, out string text)
    {
        text = string.Empty;
        if (node is JsonValue value && value.TryGetValue<string>(out var read) && !string.IsNullOrWhiteSpace(read))
        {
            text = read;
            return true;
        }

        return false;
    }

    private static bool TryTexts(JsonNode? node, string name, bool required, out JsonArray texts, out string? error)
    {
        texts = [];
        error = null;
        if (node is null)
        {
            error = required ? $"The plan's {name} must have at least one text." : null;
            return !required;
        }

        if (node is not JsonArray array || (required && array.Count == 0))
        {
            error = required ? $"The plan's {name} must be a list with at least one text." : $"The plan's {name} must be a list of texts.";
            return false;
        }

        foreach (var item in array)
        {
            if (!TryText(item, out var text))
            {
                error = $"Each of the plan's {name} must be a text that is not blank.";
                return false;
            }

            texts.Add(text);
        }

        return true;
    }

    private static bool TryDecisions(JsonNode? node, out JsonArray decisions, out string? error)
    {
        decisions = [];
        error = null;
        if (node is null)
        {
            return true;
        }

        if (node is not JsonArray array)
        {
            error = "The plan's decisions must be a list of { decision, reason }.";
            return false;
        }

        foreach (var item in array)
        {
            if (item is not JsonObject entry || entry.Count != 2
                || !TryText(entry["decision"], out var decision) || !TryText(entry["reason"], out var reason))
            {
                error = "Each of the plan's decisions must be { decision, reason }, both texts that are not blank.";
                return false;
            }

            decisions.Add(new JsonObject { ["decision"] = decision, ["reason"] = reason });
        }

        return true;
    }

    private static bool TryQuestions(JsonNode? node, out JsonArray questions, out string? error)
    {
        questions = [];
        error = null;
        if (node is null)
        {
            return true;
        }

        if (node is not JsonArray array)
        {
            error = "The plan's questions must be a list of { question, options, recommended }.";
            return false;
        }

        foreach (var item in array)
        {
            if (item is not JsonObject entry || entry.Count != 3
                || !TryText(entry["question"], out var question)
                || !TryTexts(entry["options"], "question options", required: false, out var options, out _)
                || entry["options"] is null)
            {
                error = "Each of the plan's questions must be { question, options, recommended }, with a question and a list of options that are texts.";
                return false;
            }

            if (entry["recommended"] is not JsonValue number || !number.TryGetValue<int>(out var recommended) || recommended < 0 || recommended > options.Count)
            {
                error = $"A question's recommended must be a whole number from 0 to {options.Count}, the number of an option counting from 1, or 0 for none.";
                return false;
            }

            questions.Add(new JsonObject { ["question"] = question, ["options"] = options, ["recommended"] = recommended });
        }

        return true;
    }

    /// <summary>
    /// Checks <c>parts</c>, a split the planning step proposes, see <c>docs/reference/authoring-requests.md#states</c>. It is 2 to <see cref="MaxParts"/> entries
    /// <c>{ title, summary, needs }</c>, refused with <c>noChange</c> or questions. A <c>needs</c> number is unique and from 1 to the part's own position less one,
    /// and no part's title is the request's title or starts with it, in any case.
    /// </summary>
    private static bool TryParts(JsonNode? node, string requestTitle, bool hasNoChange, int questionCount, out JsonArray? parts, out string? error)
    {
        parts = null;
        if (hasNoChange || questionCount > 0)
        {
            error = hasNoChange ? "The plan's parts must not come with noChange." : "The plan's parts must not come with questions.";
            return false;
        }

        if (node is not JsonArray array || array.Count < 2 || array.Count > MaxParts)
        {
            error = $"The plan's parts must be a list of 2 to {MaxParts} entries {{ title, summary, needs }}.";
            return false;
        }

        var prefix = requestTitle.Trim();
        var built = new JsonArray();
        for (var index = 0; index < array.Count; index++)
        {
            var number = index + 1;
            if (array[index] is not JsonObject entry || entry.Count != 3
                || !TryText(entry["title"], out var title) || !TryText(entry["summary"], out var summary))
            {
                error = $"Part {number} of the plan's parts must be {{ title, summary, needs }}, with a title and a summary that are texts that are not blank.";
                return false;
            }

            title = title.Trim();
            if (title.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            {
                error = $"The title of part {number} must not be the request's title or start with it.";
                return false;
            }

            if (entry["needs"] is not JsonArray needsArray)
            {
                error = $"Part {number}'s needs must be a list of the numbers of the earlier parts it needs.";
                return false;
            }

            var needs = new JsonArray();
            var seen = new HashSet<int>();
            foreach (var item in needsArray)
            {
                if (item is not JsonValue value || !value.TryGetValue<int>(out var need) || need < 1 || need >= number)
                {
                    error = $"Each of part {number}'s needs must be a whole number from 1 to {number - 1}, the number of an earlier part.";
                    return false;
                }

                if (!seen.Add(need))
                {
                    error = $"Part {number}'s needs must not repeat the number {need}.";
                    return false;
                }

                needs.Add(need);
            }

            built.Add(new JsonObject { ["title"] = title, ["summary"] = summary.Trim(), ["needs"] = needs });
        }

        parts = built;
        error = null;
        return true;
    }

    private static bool TryChecklist(JsonNode? node, out JsonArray checklist, out string? error)
    {
        checklist = [];
        error = null;
        if (node is not JsonArray array || array.Count != ChecklistItems.Count)
        {
            error = $"The plan's checklist must have {ChecklistItems.Count} entries {{ item, how }}, one for each item of Axis's checklist, in order.";
            return false;
        }

        for (var index = 0; index < array.Count; index++)
        {
            if (array[index] is not JsonObject entry || entry.Count != 2
                || entry["item"] is not JsonValue item || !item.TryGetValue<string>(out var given) || !string.Equals(given, ChecklistItems[index], StringComparison.Ordinal))
            {
                error = $"Entry {index + 1} of the plan's checklist must have the item \"{ChecklistItems[index]}\" word for word.";
                return false;
            }

            if (!TryText(entry["how"], out var how))
            {
                error = $"Entry {index + 1} of the plan's checklist must say how the plan meets the item, in a text that is not blank.";
                return false;
            }

            checklist.Add(new JsonObject { ["item"] = given, ["how"] = how });
        }

        return true;
    }
}
