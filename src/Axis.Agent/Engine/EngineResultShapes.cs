using System.Text.Json.Nodes;

namespace Axis.Agent.Engine;

/// <summary>
/// The result of each stage in the schema its <c>runAgent</c> action names, <c>results/&lt;stage&gt;.schema.json</c> of NexKit's protocol, see
/// <c>docs/reference/model-bindings.md#the-runner</c>. The engine checks a result against that schema, so the runner builds each one here from Axis's own plan,
/// review or last text, which <see cref="PlanShape"/> and <see cref="ReviewShape"/> have checked already. A field that Axis has no value for is answered empty.
/// </summary>
internal static class EngineResultShapes
{
    /// <summary>
    /// The plan stage's result: the plan's groups under the names of the schema, and no revision. A plan with <c>parts</c> is too large, and its parts are the split as
    /// <c>{ title, body: summary, depends_on: needs }</c>, see <c>docs/reference/authoring-request-engine.md#axiss-policies</c>. A plan without parts is not too large and has no split.
    /// The plan's <c>noChange</c> text, see <c>docs/reference/authoring-requests.md#states</c>, is the result's <c>no_change</c>, and <c>changes</c> is an empty list for a plan without any.
    /// </summary>
    public static JsonObject Plan(JsonObject plan) => new()
    {
        ["summary"] = Copy(plan["summary"]),
        ["changes"] = Copy(plan["changes"]) ?? new JsonArray(),
        ["decisions"] = Copy(plan["decisions"]),
        ["risks"] = Copy(plan["risks"]),
        ["acceptance_criteria"] = Copy(plan["checks"]),
        ["implementation_notes"] = Copy(plan["details"]),
        ["questions"] = new JsonArray([.. Entries(plan["questions"]).Select(question => (JsonNode)new JsonObject
        {
            ["question"] = Copy(question["question"]),
            ["options"] = Copy(question["options"]),
            ["recommended"] = Copy(question["recommended"]),
            ["closes"] = 0,
        })]),
        ["checklist"] = new JsonArray([.. Entries(plan["checklist"]).Select((entry, index) => (JsonNode)new JsonObject { ["number"] = index + 1, ["how"] = Copy(entry["how"]) })]),
        ["too_large"] = Entries(plan["parts"]).Any(),
        ["split"] = new JsonArray([.. Entries(plan["parts"]).Select(part => (JsonNode)new JsonObject
        {
            ["title"] = Copy(part["title"]),
            ["body"] = Copy(part["summary"]),
            ["depends_on"] = Copy(part["needs"]) ?? new JsonArray(),
        })]),
        ["revision"] = new JsonObject { ["started_over"] = false, ["changes"] = new JsonArray() },
        ["protected"] = new JsonArray(),
        ["no_change"] = (string?)plan["noChange"] ?? "",
    };

    /// <summary>The review stage's result: <c>approve</c> for a review that passed and <c>request_changes</c> for one with a blocking finding. Axis follows no findings across rounds.</summary>
    public static JsonObject Review(JsonObject review) => new()
    {
        ["verdict"] = (string?)review["outcome"] == ReviewShape.Passed ? "approve" : "request_changes",
        ["summary"] = Copy(review["summary"]),
        ["criteria"] = new JsonArray([.. Entries(review["criteria"]).Select(entry => (JsonNode)new JsonObject
        {
            ["criterion"] = Copy(entry["check"]),
            ["status"] = (string?)entry["outcome"] switch { "met" => "met", "notMet" => "unmet", _ => "unverifiable" },
            ["test"] = "",
            ["evidence"] = (string?)entry["note"] ?? "",
        })]),
        ["findings"] = new JsonArray([.. Entries(review["findings"]).Select(finding => (JsonNode)new JsonObject
        {
            ["severity"] = Copy(finding["severity"]),
            ["location"] = string.Join(':', new[] { (string?)finding["file"], (string?)finding["path"] }.Where(part => !string.IsNullOrEmpty(part))),
            ["body"] = Copy(finding["text"]),
        })]),
        ["previous_findings"] = new JsonArray(),
        ["checklist"] = new JsonArray([.. Entries(review["checklist"]).Select((entry, index) => (JsonNode)new JsonObject
        {
            ["number"] = index + 1,
            ["answer"] = (string?)entry["outcome"] switch { "met" => "met", "notMet" => "not_met", _ => "not_applicable" },
            ["evidence"] = (string?)entry["note"] ?? "",
        })]),
    };

    /// <summary>
    /// The review stage's result for a review that no model ran, because the author has not connected their AI: a passing verdict whose summary says so, no findings, each of
    /// <paramref name="checks"/> <c>unverifiable</c> and each checklist item <c>not_applicable</c>, see <c>docs/reference/authoring-requests.md#states</c> (Outside apps, Review). The
    /// engine needs a review result to leave <c>reviewing</c>. It never passes the request on to an accept: the turn commits it under the accept policy <c>person</c>.
    /// </summary>
    public static JsonObject NotReviewed(IReadOnlyList<string> checks)
    {
        ArgumentNullException.ThrowIfNull(checks);

        return Review(new JsonObject
        {
            ["outcome"] = ReviewShape.Passed,
            ["summary"] = "No review ran, because the author has not connected their AI.",
            ["findings"] = new JsonArray(),
            ["criteria"] = new JsonArray([.. checks.Select(check => (JsonNode)new JsonObject { ["check"] = check, ["outcome"] = "skipped", ["note"] = null })]),
            ["checklist"] = new JsonArray([.. PlanShape.ChecklistItems.Select(item => (JsonNode)new JsonObject { ["item"] = item, ["outcome"] = "skipped", ["note"] = null })]),
        });
    }

    private static JsonNode? Copy(JsonNode? node) => node?.DeepClone();

    private static IEnumerable<JsonObject> Entries(JsonNode? node) => node is JsonArray array ? array.OfType<JsonObject>() : [];
}

/// <summary>
/// What <see cref="EngineRunner.RunAsync"/> gives back: the <paramref name="Result"/> of protocol 1.1 for the engine, and Axis's own <paramref name="Plan"/> and
/// <paramref name="Title"/> of a plan session and <paramref name="Review"/> of a review session, as the request's <c>plan</c> column and <c>checks.review</c> hold them.
/// They are <see langword="null"/> when the session gave no such output. <paramref name="Messages"/> is the session's model messages as JSON text, which the session's step
/// row keeps, see <c>docs/reference/authoring-requests.md#durable-requests</c>. It is <see langword="null"/> when the session ended by an exception, such as a usage limit or a time-out.
/// <paramref name="OverBudget"/> is <see langword="true"/> when the session made no further call because the request's token budget could not hold it, see
/// <c>docs/reference/authoring-requests.md#budgets</c>. The protocol's <paramref name="Result"/> is <c>noResult</c> then, see <c>docs/reference/model-bindings.md#the-runner</c>, and the flag lets
/// Axis write its own step row as <c>overBudget</c>. <paramref name="Model"/> is the model of the request's binding when the session got at least one answer from the model, and
/// <see langword="null"/> otherwise, see <c>docs/reference/authoring-requests.md#routes</c>.
/// </summary>
internal sealed record EngineRunnerAnswer(
    JsonObject Result, JsonObject? Plan, string? Title, JsonObject? Review, string? Messages = null, bool OverBudget = false, string? Model = null);
