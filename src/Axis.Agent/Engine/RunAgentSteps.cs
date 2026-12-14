using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Data.Storage;

namespace Axis.Agent.Engine;

/// <summary>
/// The step row and the plan that a finished <c>runAgent</c> action gives the request, see <c>docs/reference/authoring-requests.md#steps</c> and
/// <c>docs/reference/authoring-request-engine.md#actions</c>. The row's kind is the stage's, its tokens are the answer's input, cached and output tokens, and its outcome
/// is <c>limited</c> when the author's usage limit stopped the session, the review's, <c>timedOut</c>, or <c>overBudget</c> when the request's token budget stopped the session,
/// see <c>docs/reference/authoring-requests.md#budgets</c>, or <c>noPlan</c> for a plan and <c>unfinished</c> for another stage that
/// gave no output. The usage limit is checked first, because a limited session gives no output and still spent its tokens, see
/// <c>docs/reference/authoring-request-engine.md#what-the-engine-adds</c>. A review's checks are its whole review under
/// <c>review</c>. The row holds the session's model messages, as the answer gives them, see <c>docs/reference/authoring-requests.md#durable-requests</c>.
/// The row holds the answer's model, which is null for a session that got no answer from the model, see <c>docs/reference/authoring-requests.md#routes</c>.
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
        var outcome = answer.Result["limit"] is JsonObject
            ? "limited"
            : answer.Result["timedOut"] is JsonValue { } timedOut && timedOut.TryGetValue<bool>(out var ended) && ended
                ? "timedOut"
                : answer.OverBudget
                    ? "overBudget"
                    : answer.Result["output"] is null
                        ? (stage == "plan" ? "noPlan" : "unfinished")
                        : kind == "review" ? (string?)answer.Review?["outcome"] : null;
        var checks = kind == "review" && answer.Review is { } review ? new JsonObject { ["review"] = review.DeepClone() }.ToJsonString() : null;
        return new EngineStepRow(kind, outcome, Tokens: used, Messages: answer.Messages, Checks: checks, Model: answer.Model);
    }

    /// <summary>The request's plan as JSON text and its title that a plan session gave, or null when the stage is not the plan's or the session gave no plan.</summary>
    public static (string Plan, string Title)? PlanOf(string stage, EngineRunnerAnswer answer)
    {
        ArgumentNullException.ThrowIfNull(answer);
        return stage == "plan" && answer.Plan is { } plan && answer.Title is { } title ? (plan.ToJsonString(), title) : null;
    }

    /// <summary>
    /// The kind of the step row that an action gives the request, or null when it gives none, see <c>docs/reference/authoring-requests.md#steps</c>. A <c>runAgent</c> has its
    /// stage's kind, <c>runChecks</c> is <c>check</c> and <c>accept</c> is <c>accept</c>. <c>publish</c>, <c>updateChange</c> and <c>replaceChange</c> write the draft, which
    /// belongs to the <c>work</c> step. <c>close</c>, <c>cancel</c> and <c>wait</c> make no call and belong to no step.
    /// </summary>
    public static string? StepKindOf(JsonObject action)
    {
        ArgumentNullException.ThrowIfNull(action);

        return Text(action, "kind") switch
        {
            "runAgent" => Text(action, "stage") is { } stage ? KindOf(stage) : null,
            "runChecks" => EngineActions.ChecksStep,
            "accept" => EngineActions.AcceptStep,
            "publish" or "updateChange" or "replaceChange" => "work",
            _ => null,
        };
    }

    private static string? Text(JsonObject node, string name) => node[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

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
