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
/// Carries out the engine's actions that need no model, see <c>docs/reference/authoring-request-engine.md#actions</c>. No action makes a draft: the first write makes it, see
/// <see cref="RequestDraft"/>. <c>publish</c> and <c>updateChange</c> use the request's draft and answer its tip as the change version, see <c>docs/reference/model-bindings.md#the-runner</c>,
/// and one whose tip cannot be read throws, so the lease lapses and a later turn runs it again. With no draft they refuse. <c>replaceChange</c> clears the request's draft, so the next write
/// makes a new draft of the folder as it is now, as a conflict does, see <c>docs/reference/authoring-requests.md#accepting</c>, and it answers the request as a stand-in change. <c>runChecks</c> runs <see cref="DraftChecks"/> and <c>accept</c> runs <see cref="DraftAccept"/>, which the checking
/// and accepting steps run too. <c>close</c> and <c>cancel</c> make no call and are finished at once, and <c>wait</c> is finished when its time has passed. An executor
/// commits nothing: it answers the event, the step row and the draft, and the turn commits them with the engine's next document, see
/// <see cref="AuthoringRequestStore.CommitEngineAnswerAsync"/>. A <c>runChecks</c> that cannot finish answers a failed check and the step outcome <c>unfinished</c>, see
/// <c>docs/reference/authoring-requests.md#budgets</c>. An <c>accept</c> whose MCP call throws is the engine's <c>transient</c> refusal: the exception passes on, the
/// step has no outcome and the lease lapses, see <see cref="EngineAcceptRefusals"/>. The other actions are the runner's, see <c>docs/reference/model-bindings.md#the-runner</c>,
/// or are not carried out by Axis, and are refused.
/// </summary>
public sealed class EngineActions
{
    internal const string ChecksStep = "check";
    internal const string AcceptStep = "accept";
    internal const string NoDraftText = "The request has no draft yet.";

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
        if (TextOf(action, "id") is null)
        {
            throw new ArgumentException("The action has no id.", nameof(action));
        }

        switch (kind)
        {
            case "close":
                return Done(request, action, new JsonObject());
            case "cancel":
                // Axis runs one action at a time, so a cancelled action has used nothing yet.
                return Done(request, action, new JsonObject
                {
                    ["seconds"] = 0,
                    ["tokens"] = new JsonObject { ["cached"] = 0, ["input"] = 0, ["output"] = 0 },
                });
            case "wait":
                return Wait(request, action);
            case "publish" or "updateChange" or "replaceChange" or "runChecks" or "accept":
                break;
            default:
                throw new ArgumentException($"The agent host does not carry out the action '{kind}' here.", nameof(action));
        }

        var context = _contexts(tenantId, request, claimedBy);
        return kind switch
        {
            "runChecks" => await RunChecksAsync(request, action, context, cancellationToken),
            "accept" => await AcceptAsync(request, action, context, cancellationToken),
            _ => await DraftActionAsync(request, action, kind, context, cancellationToken),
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

    private EngineActionOutcome Wait(AuthoringRequestToWork request, JsonObject action)
    {
        var until = TextOf(action, "until") is { } text && DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var parsed)
            ? parsed
            : throw new ArgumentException("A wait has no time in 'until'.", nameof(action));
        return _time.GetUtcNow() >= until
            ? Done(request, action, new JsonObject())
            : new EngineActionOutcome(null, null, null, until);
    }

    private async Task<EngineActionOutcome> DraftActionAsync(
        AuthoringRequestToWork request, JsonObject action, string kind, AuthoringStepContext context, CancellationToken cancellationToken)
    {
        if (kind == "replaceChange")
        {
            // The conflicted draft stays in the revisions repository, and the next write makes a new draft from the folder as it is now. The engine needs a change in the answer, so
            // it gets the request as a stand-in, with no observation. The later publish answers the new draft and its tip, see docs/reference/authoring-request-engine.md#actions.
            await RequestDraft.ClearAsync(context, cancellationToken);
            return Done(request, action, new JsonObject
            {
                ["change"] = new JsonObject { ["id"] = request.Id.ToString("D"), ["version"] = EngineStateDocument.DraftVersion },
                ["observed"] = null,
            });
        }

        // Nothing is published or updated without a draft, and no action makes one, so a request with no draft makes no call.
        var application = request.DraftId is null ? null : await ModelLoop.FindApplicationNameAsync(context, cancellationToken);
        if (application is null || request.DraftId is not { } held)
        {
            return Done(request, action, new JsonObject { ["change"] = null, ["observed"] = null, ["refused"] = NoDraftText });
        }

        // The draft's tip is its version, as the runner's write stages answer it, so a fix round that wrote gives the engine a new version, see docs/reference/model-bindings.md#the-runner.
        // A tip that cannot be read is a transient failure, not a refusal: the exception passes on, the lease lapses and a later turn runs the action again.
        var version = await RequestDraft.TipAsync(context, application, held, cancellationToken)
            ?? throw new InvalidOperationException("The draft's version could not be read.");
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
            ["refused"] = null,
        };
        return Done(request, action, result) with { DraftId = held };
    }

    private async Task<EngineActionOutcome> RunChecksAsync(
        AuthoringRequestToWork request, JsonObject action, AuthoringStepContext context, CancellationToken cancellationToken)
    {
        var checks = await _checks.RunAsync(context, cancellationToken);
        if (checks is null)
        {
            var unfinished = new JsonObject { ["checks"] = new JsonArray(Check("checks", false, false, "unfinished")) };
            return Done(request, action, unfinished) with { Step = new EngineStepRow(ChecksStep, "unfinished") };
        }

        var passed = DraftChecks.Passed(checks);
        var result = new JsonObject
        {
            ["checks"] = new JsonArray(
                CheckOf(checks, "compile", "diagnostics"),
                CheckOf(checks, "packages", "items"),
                CheckOf(checks, "scenarios", "items")),
        };
        return Done(request, action, result) with { Step = new EngineStepRow(ChecksStep, passed ? "passed" : "failed", Checks: checks.ToJsonString()) };
    }

    private async Task<EngineActionOutcome> AcceptAsync(
        AuthoringRequestToWork request, JsonObject action, AuthoringStepContext context, CancellationToken cancellationToken)
    {
        var outcome = await _accept.RunAsync(context, cancellationToken);
        var refusal = RefusalOf(outcome);
        var result = refusal is null
            ? EngineAcceptResults.Accepted()
            : EngineAcceptResults.Refused(refusal, RefusalText(outcome));
        return Done(request, action, result) with { Step = new EngineStepRow(AcceptStep, refusal is null ? "accepted" : EngineAcceptRefusals.StepOutcomeOf(refusal)) };
    }

    /// <summary>
    /// The outcome of an <c>accept</c> that the publisher already carried out, which the turn settles without calling <c>accept_draft</c> again, see
    /// <c>docs/reference/authoring-requests.md#accepting</c>. It holds the <c>actionFinished</c> event only: whether the action's step row is written is the turn's to say.
    /// </summary>
    internal EngineActionOutcome Accepted(AuthoringRequestToWork request, JsonObject action) => Done(request, action, EngineAcceptResults.Accepted());

    private static string RefusalText(DraftAcceptOutcome outcome) => outcome switch
    {
        DraftAcceptOutcome.Refused => "The accept needs a person.",
        DraftAcceptOutcome.Conflict => EngineAcceptResults.ConflictText,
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

    // The actionFinished event of protocol 1.1 for the action, see docs/reference/authoring-request-engine.md#actions. The turn's events share one builder.
    private EngineActionOutcome Done(AuthoringRequestToWork request, JsonObject action, JsonObject result) =>
        new(EngineEvents.ActionFinished(request.Id, action, result, _time.GetUtcNow()), null, null, null);

    private static string? TextOf(JsonObject action, string name) => action[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
}
