using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Agent.Models;
using Axis.Data.Storage;

namespace Axis.Agent;

/// <summary>
/// The shape of a plan and its title, which the planning step takes from the model's <c>propose_plan</c> call, see <c>docs/reference/authoring-requests.md#states</c>.
/// <see cref="Tool"/> is the tool the model is offered. <see cref="TryRead"/> checks a call strictly and builds the plan as an object with all
/// eight groups, so a stored plan always has them, and <c>noChange</c> and <c>parts</c> when the call gave them.
/// </summary>
public static class PlanShape
{
    /// <summary>The most characters a title has.</summary>
    internal const int MaxTitle = AuthoringPlans.MaxTitle;

    /// <summary>The most bytes a plan has as JSON.</summary>
    internal const int MaxBytes = AuthoringPlans.MaxBytes;

    /// <summary>The name of the tool the model calls to end planning.</summary>
    internal const string ToolName = "propose_plan";

    /// <summary>Axis's checklist, see <see cref="AuthoringPlans.ChecklistItems"/>.</summary>
    public static IReadOnlyList<string> ChecklistItems => AuthoringPlans.ChecklistItems;

    private static readonly HashSet<string> _inputKeys = new(StringComparer.Ordinal) { "application", "title", "plan" };

    /// <summary>The <c>propose_plan</c> tool as the model is offered it. The agent host answers its call itself.</summary>
    internal static ModelTool Tool { get; } = new(
        ToolName,
        "Ends planning. Call it once, with the title and the whole plan, when you have read what you need. "
        + "When the request is too large for one change, give the plan's parts, see the plan's parts. "
        + "A call that does not fit the shape returns an error that says what is wrong, and you may call it again.",
        JsonSerializer.SerializeToElement(Schema()));


    /// <summary>
    /// Checks the input of a <c>propose_plan</c> call and builds the title and the plan. Unknown properties are refused, and the title and the plan are checked by
    /// <see cref="AuthoringPlans.TryRead"/>, the one check of the plan's shape, which the MCP server uses for an outside app's plan too. Only this call lets the plan
    /// have <c>parts</c>, as only the planning step proposes a split, see <c>docs/reference/authoring-requests.md#states</c>.
    /// </summary>
    /// <returns><see langword="true"/> with the title and the plan, or <see langword="false"/> with one short sentence that names what is wrong.</returns>
    internal static bool TryRead(JsonObject input, out string? title, out JsonObject? plan, out string? error)
    {
        if (input.FirstOrDefault(pair => !_inputKeys.Contains(pair.Key)) is { Key: { } unknownInput })
        {
            title = null;
            plan = null;
            error = $"The input has an unknown property '{unknownInput}'.";
            return false;
        }

        return AuthoringPlans.TryRead(input["title"], input["plan"], out title, out plan, out error, allowParts: true);
    }

    /// <summary>
    /// The <c>parts</c> property, whose description is the rule of <c>docs/reference/ai-authoring-in-studio.md#when-a-plan-counts-as-too-large</c>: when a plan counts
    /// as too large, never by resource count alone, and what a split plan writes.
    /// </summary>
    private static JsonObject Parts() => new()
    {
        ["type"] = "array",
        ["minItems"] = 2,
        ["maxItems"] = 10,
        ["description"] = "Give parts only when the request is too large for one change: one change cannot be built, checked and reviewed well within one request's budgets, "
            + "and the work splits into parts that each compile, pass their scenarios and can be reviewed and accepted on their own. "
            + "Never split by the number of resources alone: one cohesive change whose resources only work together, such as an entity with its form, page, rules and scenarios, "
            + "stays one request, while a request that bundles separate capabilities or stages splits into them. "
            + "Never give parts together with questions or noChange. "
            + "A split has 2 to 10 parts, in order. A plan with parts writes changes, decisions and risks about the whole request, and may leave checks and details empty, "
            + "because each part writes its own plan when it runs. "
            + "Each summary is the words of the part's own request. needs holds the numbers of the earlier parts the part is blocked by, counting from 1, "
            + "so a part that needs none has an empty list and the first part always does. "
            + "No part's title is the request's title or starts with it.",
        ["items"] = new JsonObject
        {
            ["type"] = "object",
            ["additionalProperties"] = false,
            ["required"] = new JsonArray("title", "summary", "needs"),
            ["properties"] = new JsonObject
            {
                ["title"] = new JsonObject { ["type"] = "string" },
                ["summary"] = new JsonObject { ["type"] = "string" },
                ["needs"] = new JsonObject
                {
                    ["type"] = "array",
                    ["items"] = new JsonObject { ["type"] = "integer", ["minimum"] = 1 },
                },
            },
        },
    };

    private static JsonObject Schema()
    {
        static JsonObject Text(string description) => new() { ["type"] = "string", ["description"] = description };
        static JsonObject Texts(string description) => new() { ["type"] = "array", ["description"] = description, ["items"] = new JsonObject { ["type"] = "string" } };

        return new JsonObject
        {
            ["type"] = "object",
            ["additionalProperties"] = false,
            ["required"] = new JsonArray("title", "plan"),
            ["properties"] = new JsonObject
            {
                ["application"] = Text("The application's name."),
                ["title"] = new JsonObject
                {
                    ["type"] = "string",
                    ["maxLength"] = MaxTitle,
                    ["description"] = $"What the request does, in a few words, at most {MaxTitle} characters.",
                },
                ["plan"] = new JsonObject
                {
                    ["type"] = "object",
                    ["additionalProperties"] = false,
                    ["required"] = new JsonArray("summary", "checklist"),
                    ["properties"] = new JsonObject
                    {
                        ["summary"] = Text("What the application will change, in a sentence or two. Never say how the request is handled, such as that the plan splits it."),
                        ["noChange"] = Text("Why no change is needed. Give it only when the request needs no change, and then leave changes empty."),
                        ["questions"] = new JsonObject
                        {
                            ["type"] = "array",
                            ["description"] = "What you cannot decide alone. Leave it out when there is none.",
                            ["items"] = new JsonObject
                            {
                                ["type"] = "object",
                                ["additionalProperties"] = false,
                                ["required"] = new JsonArray("question", "options", "recommended"),
                                ["properties"] = new JsonObject
                                {
                                    ["question"] = new JsonObject { ["type"] = "string" },
                                    ["options"] = Texts("The answers the person may choose from."),
                                    ["recommended"] = new JsonObject
                                    {
                                        ["type"] = "integer",
                                        ["minimum"] = 0,
                                        ["description"] = "The number of the option you recommend, counting from 1, or 0 for none.",
                                    },
                                },
                            },
                        },
                        ["changes"] = Texts("What the application will do differently, one text for each change, in words alone. At least one, unless you give noChange."),
                        ["decisions"] = new JsonObject
                        {
                            ["type"] = "array",
                            ["description"] = "Each choice you made that the request did not say, and why.",
                            ["items"] = new JsonObject
                            {
                                ["type"] = "object",
                                ["additionalProperties"] = false,
                                ["required"] = new JsonArray("decision", "reason"),
                                ["properties"] = new JsonObject
                                {
                                    ["decision"] = new JsonObject { ["type"] = "string" },
                                    ["reason"] = new JsonObject { ["type"] = "string" },
                                },
                            },
                        },
                        ["risks"] = Texts("What the change does to the data and the people already there, and where it stops."),
                        ["checks"] = Texts("How the result will be checked: the scenarios that will show it works."),
                        ["checklist"] = new JsonObject
                        {
                            ["type"] = "array",
                            ["description"] = "One entry for each item of Axis's checklist, in order, with the item word for word and how the plan meets it. The items are: "
                                + string.Join(" ", ChecklistItems.Select((item, index) => $"{index + 1}. {item}")),
                            ["minItems"] = ChecklistItems.Count,
                            ["maxItems"] = ChecklistItems.Count,
                            ["items"] = new JsonObject
                            {
                                ["type"] = "object",
                                ["additionalProperties"] = false,
                                ["required"] = new JsonArray("item", "how"),
                                ["properties"] = new JsonObject
                                {
                                    ["item"] = new JsonObject { ["type"] = "string" },
                                    ["how"] = new JsonObject { ["type"] = "string" },
                                },
                            },
                        },
                        ["details"] = Texts("The implementation notes: the edits, resource by resource."),
                        ["parts"] = Parts(),
                    },
                },
            },
        };
    }
}
