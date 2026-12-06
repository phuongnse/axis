using System.Globalization;
using System.Text.Json.Nodes;
using Axis.Data.Engine;
using Axis.Data.Storage;

namespace Axis.Agent.Engine;

/// <summary>
/// What the agent host answers after it carried out one action of the engine. <paramref name="Finished"/> is the protocol 1.1 <c>actionFinished</c> event to send the
/// engine, or null while the action is not finished, which only a <c>wait</c> that is not due is. <paramref name="Step"/> is the step row to commit with the engine's
/// next document, or null when the action makes none. <paramref name="DraftId"/> is the draft the request holds after a draft action. <paramref name="NotBefore"/>
/// is the time of the next turn of a <c>wait</c> that is not due.
/// </summary>
public sealed record EngineActionOutcome(JsonObject? Finished, EngineStepRow? Step, Guid? DraftId, DateTimeOffset? NotBefore);

/// <summary>
/// Carries out the engine's actions that need no model, see <c>docs/reference/authoring-request-engine.md#actions</c>. <c>publish</c> and <c>updateChange</c> reuse
/// the request's draft or make one, and <c>replaceChange</c> always makes a new draft of the folder as it is now, as a conflict does, see
/// <c>docs/reference/authoring-requests.md#accepting</c>. <c>runChecks</c> runs <see cref="DraftChecks"/> and <c>accept</c> runs <see cref="DraftAccept"/>, which the checking
/// and accepting steps run too. <c>close</c> and <c>cancel</c> make no call and are finished at once, and <c>wait</c> is finished when its time has passed. An executor
/// commits nothing: it answers the event, the step row and the draft, and the turn commits them with the engine's next document, see
/// <see cref="AuthoringRequestStore.CommitEngineAnswerAsync"/>. A <c>runChecks</c> that cannot finish answers a failed check and the step outcome <c>unfinished</c>, see
/// <c>docs/reference/authoring-requests.md#budgets</c>. An <c>accept</c> whose MCP call throws is the engine's <c>transient</c> refusal: the exception passes on, the
/// step has no outcome and the lease lapses, see <see cref="EngineAcceptRefusals"/>. The other actions are the runner's, see <c>docs/reference/model-bindings.md#the-runner</c>,
/// or are not carried out by Axis, and are refused.
/// </summary>
public sealed class EngineActions
{
    private const string ChecksStep = "check";
    private const string AcceptStep = "accept";

    private readonly Func<string, AuthoringRequestToWork, string, AuthoringStepContext> _contexts;
    private readonly DraftChecks _checks;
    private readonly DraftAccept _accept;
    private readonly TimeProvider _time;

    internal EngineActions(Func<string, AuthoringRequestToWork, string, AuthoringStepContext> contexts, DraftChecks checks, DraftAccept accept, TimeProvider time)
    {
        _contexts = contexts;
        _checks = checks;
        _accept = accept;
        _time = time;
    }

    /// <summary>Carries out <paramref name="action"/> for the request, which the host holds a claim on.</summary>
    /// <exception cref="ArgumentException">The action is not one of <c>publish</c>, <c>updateChange</c>, <c>replaceChange</c>, <c>runChecks</c>, <c>accept</c>, <c>close</c>, <c>cancel</c> and <c>wait</c>, or lacks its <c>id</c>, or a <c>wait</c> lacks its <c>until</c>.</exception>
    /// <exception cref="AuthoringClaimLostException">The host no longer holds the claim, or the request was dropped.</exception>
    public async Task<EngineActionOutcome> RunAsync(string tenantId, AuthoringRequestToWork request, string claimedBy, JsonObject action, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrEmpty(tenantId);
        ArgumentNullException.ThrowIfNull(request);
        ArgumentException.ThrowIfNullOrEmpty(claimedBy);
        ArgumentNullException.ThrowIfNull(action);

        var kind = TextOf(action, "kind");
        var id = TextOf(action, "id") ?? throw new ArgumentException("The action has no id.", nameof(action));
        switch (kind)
        {
            case "close":
                return Done(request, action, id, new JsonObject());
            case "cancel":
                // Axis runs one action at a time, so a cancelled action has used nothing yet.
                return Done(request, action, id, new JsonObject
                {
                    ["seconds"] = 0,
                    ["tokens"] = new JsonObject { ["cached"] = 0, ["input"] = 0, ["output"] = 0 },
                });
            case "wait":
                return Wait(request, action, id);
            case "publish" or "updateChange" or "replaceChange" or "runChecks" or "accept":
                break;
            default:
                throw new ArgumentException($"The agent host does not carry out the action '{kind}' here.", nameof(action));
        }

        var context = _contexts(tenantId, request, claimedBy);
        return kind switch
        {
            "runChecks" => await RunChecksAsync(request, action, id, context, cancellationToken),
            "accept" => await AcceptAsync(request, action, id, context, cancellationToken),
            _ => await DraftActionAsync(request, action, id, kind, context, cancellationToken),
        };
    }

    /// <summary>The engine's refusal that an accept answers, or null when it was accepted.</summary>
    internal static string? RefusalOf(DraftAcceptOutcome outcome) => outcome switch
    {
        DraftAcceptOutcome.Accepted => null,
        DraftAcceptOutcome.Refused => "needsPerson",
        DraftAcceptOutcome.Conflict => "conflict",
        DraftAcceptOutcome.NotAccepted => "notAccepted",
        _ => throw new ArgumentOutOfRangeException(nameof(outcome)),
    };

    private EngineActionOutcome Wait(AuthoringRequestToWork request, JsonObject action, string id)
    {
        var until = TextOf(action, "until") is { } text && DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var parsed)
            ? parsed
            : throw new ArgumentException("A wait has no time in 'until'.", nameof(action));
        return _time.GetUtcNow() >= until
            ? Done(request, action, id, new JsonObject())
            : new EngineActionOutcome(null, null, null, until);
    }

    private async Task<EngineActionOutcome> DraftActionAsync(
        AuthoringRequestToWork request, JsonObject action, string id, string kind, AuthoringStepContext context, CancellationToken cancellationToken)
    {
        var application = await ModelLoop.FindApplicationNameAsync(context, cancellationToken);
        var draft = application is null
            ? null
            : kind == "replaceChange"
                ? await RequestDraft.ReplaceAsync(context, application, cancellationToken)
                : await RequestDraft.FindOrCreateAsync(context, application, cancellationToken);
        if (draft is not { } held)
        {
            return Done(request, action, id, new JsonObject { ["change"] = null, ["observed"] = null, ["refused"] = "The draft could not be made." });
        }

        var version = EngineStateDocument.DraftVersion;
        var result = new JsonObject
        {
            ["change"] = new JsonObject { ["id"] = held.ToString("D"), ["version"] = version },
            ["observed"] = new JsonObject
            {
                ["changeId"] = held.ToString("D"),
                ["conflicts"] = false,
                ["empty"] = false,
                ["merged"] = false,
                ["version"] = version,
            },
        };
        if (kind != "replaceChange")
        {
            result["refused"] = null;
        }

        return Done(request, action, id, result) with { DraftId = held };
    }

    private async Task<EngineActionOutcome> RunChecksAsync(
        AuthoringRequestToWork request, JsonObject action, string id, AuthoringStepContext context, CancellationToken cancellationToken)
    {
        var checks = await _checks.RunAsync(context, cancellationToken);
        if (checks is null)
        {
            var unfinished = new JsonObject { ["checks"] = new JsonArray(Check("checks", false, false, "unfinished")) };
            return Done(request, action, id, unfinished) with { Step = new EngineStepRow(ChecksStep, "unfinished") };
        }

        var passed = DraftChecks.Passed(checks);
        var result = new JsonObject
        {
            ["checks"] = new JsonArray(
                CheckOf(checks, "compile", "diagnostics"),
                CheckOf(checks, "packages", "items"),
                CheckOf(checks, "scenarios", "items")),
        };
        return Done(request, action, id, result) with { Step = new EngineStepRow(ChecksStep, passed ? "passed" : "failed", Checks: checks.ToJsonString()) };
    }

    private async Task<EngineActionOutcome> AcceptAsync(
        AuthoringRequestToWork request, JsonObject action, string id, AuthoringStepContext context, CancellationToken cancellationToken)
    {
        var outcome = await _accept.RunAsync(context, cancellationToken);
        var refusal = RefusalOf(outcome);
        var result = refusal is null
            ? new JsonObject { ["accepted"] = true, ["refusal"] = null, ["text"] = "The change was accepted." }
            : new JsonObject { ["accepted"] = false, ["refusal"] = refusal, ["text"] = RefusalText(outcome) };
        return Done(request, action, id, result) with { Step = new EngineStepRow(AcceptStep, refusal is null ? "accepted" : EngineAcceptRefusals.StepOutcomeOf(refusal)) };
    }

    private static string RefusalText(DraftAcceptOutcome outcome) => outcome switch
    {
        DraftAcceptOutcome.Refused => "The accept needs a person.",
        DraftAcceptOutcome.Conflict => "The folder changed since the draft was made.",
        _ => "The accept did not succeed.",
    };

    // One check of the engine's answer for one of the three parts of Axis's checks. The signature is what failed, so a repeat of the same failure has the same one.
    private static JsonObject CheckOf(JsonObject checks, string name, string details)
    {
        var part = checks[name]!;
        var outcome = part["outcome"]!.GetValue<string>();
        return Check(name, outcome == "passed", outcome == "notRun", outcome is "passed" or "notRun" ? null : Signature(name, part, details));
    }

    private static string Signature(string name, JsonNode part, string details)
    {
        var failed = (part[details] as JsonArray ?? []).OfType<JsonObject>()
            .Select(item => name switch
            {
                "compile" => item["severity"]?.GetValue<string>() == "error" ? item["code"]?.GetValue<string>() : null,
                "packages" => item["status"]?.GetValue<string>() == "succeeded" ? null : item["package"]?.GetValue<string>(),
                _ => item["outcome"]?.GetValue<string>() == "passed" ? null : item["name"]?.GetValue<string>(),
            })
            .Where(text => text is not null)
            .Order(StringComparer.Ordinal);
        return $"{name}: {string.Join(", ", failed)}";
    }

    private static JsonObject Check(string name, bool passed, bool skipped, string? signature) =>
        new() { ["knownBaseFailure"] = false, ["name"] = name, ["passed"] = passed, ["signature"] = signature, ["skipped"] = skipped };

    // The actionFinished event of protocol 1.1 for the action, see docs/reference/authoring-request-engine.md#actions. Its id comes from the action's, so
    // an event that is sent twice is the same event.
    private EngineActionOutcome Done(AuthoringRequestToWork request, JsonObject action, string id, JsonObject result) =>
        new(
            new JsonObject
            {
                ["protocol"] = 1,
                ["kind"] = "actionFinished",
                ["id"] = "finished-" + id,
                ["item"] = request.Id.ToString("D"),
                ["at"] = _time.GetUtcNow().UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture),
                ["action"] = id,
                ["changeVersion"] = TextOf(action, "changeVersion"),
                ["result"] = result,
            },
            null,
            null,
            null);

    private static string? TextOf(JsonObject action, string name) => action[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
}
