using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Data.Storage;

namespace Axis.Agent.Engine;

/// <summary>
/// The step row and the plan that a finished <c>runAgent</c> action gives the request, see <c>docs/reference/authoring-requests.md#steps</c> and
/// <c>docs/reference/authoring-request-engine.md#actions</c>. The row's kind is the stage's, its tokens are the answer's input, cached and output tokens, and its outcome
/// is the review's, or <c>timedOut</c>, or <c>noPlan</c> for a plan and <c>unfinished</c> for another stage that gave no output. A review's checks are its whole review under
/// <c>review</c>. The row holds no model messages, because the runner returns none.
/// </summary>
internal static class RunAgentSteps
{
    /// <summary>The step row of the session that <paramref name="answer"/> ends, for the <paramref name="stage"/> of its action.</summary>
    public static EngineStepRow StepOf(string stage, EngineRunnerAnswer answer)
    {
        ArgumentNullException.ThrowIfNull(answer);

        var kind = KindOf(stage);
        var tokens = answer.Result["tokens"] as JsonObject;
        var used = Count(tokens, "input") + Count(tokens, "cached") + Count(tokens, "output");
        var outcome = answer.Result["timedOut"] is JsonValue { } timedOut && timedOut.TryGetValue<bool>(out var ended) && ended
            ? "timedOut"
            : answer.Result["output"] is null
                ? (stage == "plan" ? "noPlan" : "unfinished")
                : kind == "review" ? (string?)answer.Review?["outcome"] : null;
        var checks = kind == "review" && answer.Review is { } review ? new JsonObject { ["review"] = review.DeepClone() }.ToJsonString() : null;
        return new EngineStepRow(kind, outcome, Tokens: used, Checks: checks);
    }

    /// <summary>The request's plan as JSON text and its title that a plan session gave, or null when the stage is not the plan's or the session gave no plan.</summary>
    public static (string Plan, string Title)? PlanOf(string stage, EngineRunnerAnswer answer)
    {
        ArgumentNullException.ThrowIfNull(answer);
        return stage == "plan" && answer.Plan is { } plan && answer.Title is { } title ? (plan.ToJsonString(), title) : null;
    }

    private static string KindOf(string stage) => stage switch
    {
        "plan" => "plan",
        "implement" => "work",
        "review" => "review",
        "fix" => "fix",
        _ => throw new ArgumentOutOfRangeException(nameof(stage), stage, "The agent host runs no such stage."),
    };

    // A number read from JSON text and one built in code have different backing types, so the value goes through an element.
    private static long Count(JsonObject? tokens, string name) =>
        tokens?[name] is JsonValue value && JsonSerializer.SerializeToElement(value) is { ValueKind: JsonValueKind.Number } element && element.TryGetInt64(out var count) && count > 0
            ? count
            : 0;
}
