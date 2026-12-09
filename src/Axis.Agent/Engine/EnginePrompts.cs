using System.Globalization;
using System.Text.Json.Nodes;
using Axis.Data.Engine;

namespace Axis.Agent.Engine;

/// <summary>
/// The <c>prompt</c> request of NexKit's engine for one <c>runAgent</c> action, built in one place for every stage, see
/// <c>docs/reference/authoring-request-engine.md#axiss-policies</c>. It holds Axis's checklist (<c>policies.checklist</c>, in order and word for word), the words and the
/// workspace that may reach the model, and the request's text, plan and comments, see <c>docs/reference/authoring-requests.md#what-reaches-the-model</c>. It is made from
/// the request row and fixed Axis words alone. It reads nothing from the tenant's data, and it names no person: the author of a comment is given by role.
/// </summary>
public static class EnginePrompts
{
    private const int OutputLength = 12000;

    /// <summary>The checks of a draft, as the check step stores them and as the workspace names them.</summary>
    private static readonly (string Name, string Run, bool HostOnly)[] _checks =
    [
        ("compile", "validate_draft", false),
        ("packages", "test_package", false),
        ("scenarios", "run_scenarios", true),
    ];

    /// <summary>
    /// The request of <c>prompt</c> for the action's stage. The plan stage gets the earlier plan as <c>previousPlan</c> with the comments that asked for another plan. The other
    /// stages get the approved plan, the comments that asked for changes, both in <c>discussion.item</c> and as <c>notes</c> (one text, oldest first), so a fix session sees what the
    /// author asked for, see <c>docs/reference/authoring-requests.md#states</c>, and, for a fix round and a review, the results of the latest check. The plan stage's notes stay empty.
    /// </summary>
    /// <param name="document">The request's engine state document, from which the engine reads the findings it follows from round to round.</param>
    /// <param name="action">The <c>runAgent</c> action, which names the stage.</param>
    /// <param name="request">The request as the claim read it.</param>
    /// <param name="settings">The engine settings, which give the time of the implement stage.</param>
    public static JsonObject Request(JsonObject document, JsonObject action, AuthoringRequestToWork request, EngineSettings settings)
    {
        ArgumentNullException.ThrowIfNull(document);
        ArgumentNullException.ThrowIfNull(action);
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(settings);

        var stage = action["stage"]?.GetValue<string>() ?? throw new ArgumentException("The action names no stage.", nameof(action));
        var mark = "R-" + request.Id.ToString("N", CultureInfo.InvariantCulture)[..8];
        var inputs = new JsonObject
        {
            ["item"] = new JsonObject
            {
                ["id"] = request.Id.ToString("D"),
                ["title"] = EngineEvents.Title(request.Text),
                ["body"] = request.Text,
                ["change"] = request.DraftId?.ToString("D"),
                ["person"] = false,
            },
            ["discussion"] = new JsonObject
            {
                ["item"] = Discussion(request, stage == "plan" ? request.PlanChanges : request.ChangeRequests ?? []),
                ["change"] = new JsonArray(),
            },
            ["notes"] = stage == "plan" ? "" : Notes(request.ChangeRequests ?? []),
            ["linked"] = new JsonObject { ["texts"] = new JsonArray(), ["chain"] = new JsonArray(), ["notRead"] = new JsonArray() },
            ["evidence"] = new JsonObject(),
            ["workspace"] = Workspace(mark),
        };

        if (stage == "plan")
        {
            if (request.Plan is not null)
            {
                inputs["previousPlan"] = new JsonObject { ["text"] = request.Plan, ["before"] = 0 };
            }
        }
        else
        {
            inputs["plan"] = request.Plan;
        }

        if (stage is "fix" or "review")
        {
            // The engine writes "(no changes)" for a diff without text, which the review would read as an empty draft, so the text says where the changes are.
            inputs["diff"] = new JsonObject
            {
                ["base"] = "the published application",
                ["text"] = "The changes are not listed here. Call `diff_draft` for them.",
                ["since"] = null,
            };
            var checks = new JsonObject { ["results"] = CheckResults(request.LatestChecks) };
            if (stage == "fix")
            {
                checks["diagnose"] = Diagnose(document, action);
            }

            inputs["checks"] = checks;
        }

        return new JsonObject
        {
            ["state"] = document.DeepClone(),
            ["stage"] = stage,
            ["inputs"] = inputs,
            ["policies"] = new JsonObject
            {
                ["checklist"] = new JsonArray([.. PlanShape.ChecklistItems.Select(item => (JsonNode)item)]),
                ["noChange"] = new JsonArray("The request's resources already hold what it asks for."),
                ["budgets"] = new JsonObject
                {
                    ["implement"] = new JsonObject { ["seconds"] = Math.Max(1L, (long)Math.Ceiling(settings.RequestTimeout.TotalSeconds)) },
                },
            },
            ["words"] = Words(mark, request.DraftId is not null),
        };
    }

    // One entry for each comment, oldest first. The role is the only author: no name of a person reaches the model. A comment has no time of its own, so every entry takes
    // the time of the send.
    private static JsonArray Discussion(AuthoringRequestToWork request, IReadOnlyList<string> comments)
    {
        var entries = new JsonArray();
        for (var index = 0; index < comments.Count; index++)
        {
            entries.Add(new JsonObject
            {
                ["id"] = index + 1,
                ["author"] = "the author",
                ["at"] = request.SentAt.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture),
                ["text"] = comments[index],
                ["kind"] = "comment",
            });
        }

        return entries;
    }

    // The comments that asked for changes as one text, oldest first: a lead line, then one line for each comment. Without comments the notes are empty.
    private static string Notes(IReadOnlyList<string> comments) =>
        comments.Count == 0 ? "" : "The author asked for these changes, oldest first:\n" + string.Join("\n", comments.Select(comment => "- " + comment));

    // The checks that a diagnosis round looks into, which the action names, each with the failure it repeated: the signature that the document keeps for it, which starts with
    // the check's name. A check whose signature the document does not keep is shown by its name alone.
    private static JsonArray Diagnose(JsonObject document, JsonObject action)
    {
        var signatures = (document["rounds"]?["signatures"] as JsonArray)?.Select(node => node?.GetValue<string>()).OfType<string>().ToList() ?? [];
        var diagnose = new JsonArray();
        foreach (var name in (action["diagnose"] as JsonArray ?? []).Select(node => node?.GetValue<string>()).OfType<string>())
        {
            var signature = signatures.FirstOrDefault(found => found.StartsWith(name + ":", StringComparison.Ordinal)) ?? name;
            diagnose.Add(new JsonObject { ["name"] = name, ["signature"] = signature });
        }

        return diagnose;
    }

    // The results of the latest check, one for each check that ran. A failed check holds what failed in it, as the fix round's own first message shows it.
    private static JsonArray CheckResults(string? checks)
    {
        var results = new JsonArray();
        if (checks is null || JsonNode.Parse(checks) is not JsonObject root)
        {
            return results;
        }

        var failures = FixingStep.FailureTexts(checks);
        foreach (var (name, run, _) in _checks)
        {
            if (root[name]?["outcome"]?.GetValue<string>() is not { } outcome || outcome == "notRun")
            {
                continue;
            }

            var output = string.Join("\n", failures.Where(failure => failure.Check == name).Select(failure => failure.Text));
            results.Add(new JsonObject
            {
                ["name"] = name,
                ["run"] = run,
                ["passed"] = outcome == "passed",
                ["exitCode"] = null,
                ["output"] = output.Length <= OutputLength ? output : output[^OutputLength..],
            });
        }

        return results;
    }

    private static JsonObject Workspace(string mark) => new()
    {
        ["checks"] = new JsonArray([.. _checks.Select(check => (JsonNode)new JsonObject { ["name"] = check.Name, ["run"] = check.Run, ["slow"] = false, ["hostOnly"] = check.HostOnly })]),
        ["protected"] = new JsonArray(),
        ["text"] = new JsonObject
        {
            ["location"] = $"working through the application's tools on request {mark}",
            ["reviewLocation"] = "The review sees the draft as it is now.",
            ["candidate"] = "the candidate draft",
            ["instructions"] = "(`read_reference` gives the tools' reference text)",
            ["saving"] = "Do not publish the draft. The application saves your edits.",
            ["leftovers"] = "Leave no scratch resources in the draft.",
            ["summaryUse"] = "the draft's note",
            ["checksOn"] = "run on this exact draft",
            ["diffHeading"] = "Changes against",
            ["pipeline"] = "the application's validation rules",
            ["pipelineFiles"] = "validation rules",
            ["pipelineFile"] = "a validation rule",
            ["protectedExample"] = "`settings/limits`",
            ["protectedKind"] = "setting",
            ["protectedKinds"] = "settings",
            ["personChange"] = "in this draft",
            ["fixLocation"] = "working through the application's tools on",
            ["earlierWork"] = "The draft already holds earlier edits.",
            ["mergeRule"] = "Do not take in the published application yourself. The application does that when the round needs it.",
            ["versionKind"] = "version",
            ["baseKind"] = "published application",
            ["mergeInto"] = "into the draft, without saving it",
            ["lastMerged"] = "this draft last took it in",
            ["mergeUndo"] = "do not discard or publish it.",
            ["sideHistory"] = "The draft's history shows what each side changed.",
            ["sideNote"] = "A side's note is not an answer.",
            ["conflictRule"] = "Leave each conflicted field with one value.",
            ["otherVersions"] = "Any later versions were saved without a fix round.",
            ["workspaceName"] = "this draft's history",
            ["locationForm"] = "the resource and its field, such as `form Customer › field Phone`, or an empty string when it is about no resource",
        },
    };

    private static JsonObject Words(string mark, bool hasDraft) => new()
    {
        ["item"] = $"request {mark}",
        ["itemHeading"] = $"Request {mark}",
        ["itemKind"] = "request",
        ["itemKinds"] = "requests",
        ["change"] = hasDraft ? "the draft" : "",
        ["changeKind"] = "draft",
        ["source"] = "in Studio",
        ["readers"] = "in Studio",
        ["approve"] = "*Approve*",
        ["fixRound"] = "*Fix*",
        ["commands"] = "Studio's actions",
        ["systemName"] = "Axis",
        ["idMark"] = "",
        ["projectKind"] = "application",
    };
}
