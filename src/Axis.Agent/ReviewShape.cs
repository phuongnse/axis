using System.Text.Json;
using System.Text.Json.Nodes;

namespace Axis.Agent;

/// <summary>
/// The shape of a review, which the reviewing step takes from the model's last answer, see <c>docs/reference/authoring-requests.md#states</c>. The model answers
/// <c>{ outcome, summary, findings, criteria, checklist }</c>. <see cref="TryRead"/> checks an answer strictly and builds the review the step stores as
/// <c>checks.review</c>, which adds <c>open</c>. <see cref="Schema"/> is the JSON schema of the model's answer, which the engine's runner can reuse as the
/// review stage's result schema.
/// </summary>
public static class ReviewShape
{
    /// <summary>The <c>outcome</c> of a review without a blocking finding.</summary>
    internal const string Passed = "passed";

    /// <summary>The <c>outcome</c> of a review with a blocking finding.</summary>
    internal const string Findings = "findings";

    private const string Blocking = "blocking";
    private const string Suggestion = "suggestion";
    private const string Met = "met";

    private static readonly string[] _outcomes = ["met", "notMet", "skipped"];

    private static readonly HashSet<string> _answerKeys = new(StringComparer.Ordinal) { "outcome", "summary", "findings", "criteria", "checklist" };
    private static readonly HashSet<string> _findingKeys = new(StringComparer.Ordinal) { "severity", "text", "file", "path" };

    /// <summary>
    /// Checks the text of a review model's last answer and builds the review. The text is one JSON object, bare or in one fenced <c>json</c> block, and nothing else.
    /// Unknown properties are refused. <c>criteria</c> has one entry for each of <paramref name="checks"/> with its <c>check</c> word for word, and
    /// <c>checklist</c> one for each of <see cref="PlanShape.ChecklistItems"/> with its <c>item</c> word for word, both in order. The <c>outcome</c> is
    /// <c>passed</c> exactly when no finding is blocking. <c>open</c> is the suggestions of a passed review, and empty otherwise.
    /// </summary>
    /// <returns><see langword="true"/> with the review, or <see langword="false"/> with one short sentence that names what is wrong.</returns>
    internal static bool TryRead(string text, IReadOnlyList<string> checks, out JsonObject? review, out string? error)
    {
        review = null;
        if (!TryParse(text, out var answer))
        {
            error = "The answer must be one JSON object and nothing else.";
            return false;
        }

        if (answer.FirstOrDefault(pair => !_answerKeys.Contains(pair.Key)) is { Key: { } unknown })
        {
            error = $"The answer has an unknown property '{unknown}'.";
            return false;
        }

        if (!TryText(answer["summary"], out var summary))
        {
            error = "The summary must be a text that is not blank.";
            return false;
        }

        if (!TryFindings(answer["findings"], out var findings, out var blocking, out error)
            || !TryEntries(answer["criteria"], "criteria", "check", checks, out var criteria, out error)
            || !TryEntries(answer["checklist"], "checklist", "item", PlanShape.ChecklistItems, out var checklist, out error))
        {
            return false;
        }

        var outcome = blocking ? Findings : Passed;
        if (answer["outcome"] is not JsonValue given || !given.TryGetValue<string>(out var read) || !string.Equals(read, outcome, StringComparison.Ordinal))
        {
            error = blocking
                ? $"The outcome must be '{Findings}', because a finding is blocking."
                : $"The outcome must be '{Passed}', because no finding is blocking.";
            return false;
        }

        var open = new JsonArray();
        if (!blocking)
        {
            foreach (var finding in findings)
            {
                open.Add(finding!.DeepClone());
            }
        }

        error = null;
        review = new JsonObject
        {
            ["outcome"] = outcome,
            ["summary"] = summary,
            ["findings"] = findings,
            ["criteria"] = criteria,
            ["checklist"] = checklist,
            ["open"] = open,
        };
        return true;
    }

    /// <summary>The texts of the <c>checks</c> of a stored plan, or an empty list when the plan is null or has none.</summary>
    internal static IReadOnlyList<string> PlanChecks(string? planJson)
    {
        if (string.IsNullOrWhiteSpace(planJson))
        {
            return [];
        }

        try
        {
            return JsonNode.Parse(planJson) is JsonObject { } plan && plan["checks"] is JsonArray array
                ? [.. array.Select(node => node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null).OfType<string>()]
                : [];
        }
        catch (JsonException)
        {
            return [];
        }
    }

    /// <summary>
    /// The JSON schema of the model's answer for a plan with <paramref name="checks"/>: no unknown properties, all five parts, and one <c>criteria</c> entry
    /// for each check and one <c>checklist</c> entry for each item of Axis's checklist.
    /// </summary>
    public static JsonObject Schema(IReadOnlyList<string> checks)
    {
        static JsonObject Nullable(string description) => new() { ["type"] = new JsonArray("string", "null"), ["description"] = description };

        JsonObject Entries(string description, string name, int count) => new()
        {
            ["type"] = "array",
            ["description"] = description,
            ["minItems"] = count,
            ["maxItems"] = count,
            ["items"] = new JsonObject
            {
                ["type"] = "object",
                ["additionalProperties"] = false,
                ["required"] = new JsonArray(name, "outcome", "note"),
                ["properties"] = new JsonObject
                {
                    [name] = new JsonObject { ["type"] = "string" },
                    ["outcome"] = new JsonObject { ["enum"] = new JsonArray([.. _outcomes.Select(item => (JsonNode)item)]) },
                    ["note"] = Nullable("A short reason when the outcome is notMet or skipped, and null when it is met."),
                },
            },
        };

        return new JsonObject
        {
            ["type"] = "object",
            ["additionalProperties"] = false,
            ["required"] = new JsonArray("outcome", "summary", "findings", "criteria", "checklist"),
            ["properties"] = new JsonObject
            {
                ["outcome"] = new JsonObject
                {
                    ["enum"] = new JsonArray(Passed, Findings),
                    ["description"] = $"'{Passed}' when no finding is blocking, and '{Findings}' otherwise.",
                },
                ["summary"] = new JsonObject { ["type"] = "string", ["description"] = "What the review found, in a sentence or two." },
                ["findings"] = new JsonObject
                {
                    ["type"] = "array",
                    ["items"] = new JsonObject
                    {
                        ["type"] = "object",
                        ["additionalProperties"] = false,
                        ["required"] = new JsonArray("severity", "text", "file", "path"),
                        ["properties"] = new JsonObject
                        {
                            ["severity"] = new JsonObject { ["enum"] = new JsonArray(Blocking, Suggestion) },
                            ["text"] = new JsonObject { ["type"] = "string" },
                            ["file"] = Nullable("The file the finding is about, or null."),
                            ["path"] = Nullable("The place in the file the finding is about, or null."),
                        },
                    },
                },
                ["criteria"] = Entries("One entry for each check of the plan, in order, with the check word for word.", "check", checks.Count),
                ["checklist"] = Entries(
                    "One entry for each item of Axis's checklist, in order, with the item word for word.",
                    "item",
                    PlanShape.ChecklistItems.Count),
            },
        };
    }

    private static bool TryParse(string text, out JsonObject answer)
    {
        answer = [];
        var body = text.Trim();
        if (body.StartsWith("```", StringComparison.Ordinal) && body.EndsWith("```", StringComparison.Ordinal) && body.Length >= 6)
        {
            var inner = body[3..^3];
            var newline = inner.IndexOf('\n', StringComparison.Ordinal);
            var label = newline < 0 ? inner : inner[..newline];
            if (newline < 0 || (label.Trim().Length != 0 && !string.Equals(label.Trim(), "json", StringComparison.OrdinalIgnoreCase)))
            {
                return false;
            }

            body = inner[(newline + 1)..].Trim();
        }

        try
        {
            if (JsonNode.Parse(body) is JsonObject parsed)
            {
                answer = parsed;
                return true;
            }
        }
        catch (JsonException)
        {
        }

        return false;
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

    // A string, or null.
    private static bool TryNullableText(JsonObject entry, string key, out string? text)
    {
        text = null;
        if (!entry.ContainsKey(key))
        {
            return false;
        }

        if (entry[key] is null)
        {
            return true;
        }

        return entry[key] is JsonValue value && value.TryGetValue(out text);
    }

    private static bool TryFindings(JsonNode? node, out JsonArray findings, out bool blocking, out string? error)
    {
        findings = [];
        blocking = false;
        error = null;
        if (node is not JsonArray array)
        {
            error = "The findings must be a list of { severity, text, file, path }.";
            return false;
        }

        foreach (var item in array)
        {
            if (item is not JsonObject entry || entry.Any(pair => !_findingKeys.Contains(pair.Key)) || entry.Count != _findingKeys.Count)
            {
                error = "Each finding must be { severity, text, file, path } and nothing more.";
                return false;
            }

            if (entry["severity"] is not JsonValue severity || !severity.TryGetValue<string>(out var level)
                || (!string.Equals(level, Blocking, StringComparison.Ordinal) && !string.Equals(level, Suggestion, StringComparison.Ordinal)))
            {
                error = $"A finding's severity must be '{Blocking}' or '{Suggestion}'.";
                return false;
            }

            if (!TryText(entry["text"], out var text))
            {
                error = "A finding's text must be a text that is not blank.";
                return false;
            }

            if (!TryNullableText(entry, "file", out var file) || !TryNullableText(entry, "path", out var path))
            {
                error = "A finding's file and path must each be a text or null.";
                return false;
            }

            blocking |= string.Equals(level, Blocking, StringComparison.Ordinal);
            findings.Add(new JsonObject { ["severity"] = level, ["text"] = text, ["file"] = file, ["path"] = path });
        }

        return true;
    }

    // The criteria and the checklist: one entry { key, outcome, note } for each of the expected texts, in order, each word for word.
    private static bool TryEntries(JsonNode? node, string name, string key, IReadOnlyList<string> expected, out JsonArray entries, out string? error)
    {
        entries = [];
        error = null;
        if (node is not JsonArray array || array.Count != expected.Count)
        {
            error = $"The {name} must have {expected.Count} entries {{ {key}, outcome, note }}, one for each of {(name == "criteria" ? "the plan's checks" : "Axis's checklist")}, in order.";
            return false;
        }

        for (var index = 0; index < array.Count; index++)
        {
            if (array[index] is not JsonObject entry || entry.Count != 3 || entry.Any(pair => pair.Key != key && pair.Key != "outcome" && pair.Key != "note")
                || entry[key] is not JsonValue given || !given.TryGetValue<string>(out var text) || !string.Equals(text, expected[index], StringComparison.Ordinal))
            {
                error = $"Entry {index + 1} of the {name} must be {{ {key}, outcome, note }} with the {key} \"{expected[index]}\" word for word.";
                return false;
            }

            if (entry["outcome"] is not JsonValue outcome || !outcome.TryGetValue<string>(out var level) || !_outcomes.Contains(level, StringComparer.Ordinal))
            {
                error = $"Entry {index + 1} of the {name} must have the outcome 'met', 'notMet' or 'skipped'.";
                return false;
            }

            string? note = null;
            if (string.Equals(level, Met, StringComparison.Ordinal))
            {
                if (entry["note"] is not null)
                {
                    error = $"Entry {index + 1} of the {name} is met, so its note must be null.";
                    return false;
                }
            }
            else if (!TryText(entry["note"], out var reason))
            {
                error = $"Entry {index + 1} of the {name} is not met or skipped, so its note must be a text that is not blank.";
                return false;
            }
            else
            {
                note = reason;
            }

            entries.Add(new JsonObject { [key] = text, ["outcome"] = level, ["note"] = note });
        }

        return true;
    }
}
