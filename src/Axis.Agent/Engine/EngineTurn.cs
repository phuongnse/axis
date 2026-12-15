using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json.Nodes;
using Axis.Data.Engine;
using Axis.Data.Storage;

namespace Axis.Agent.Engine;

/// <summary>
/// The agent host's turn for a request that has an engine state document, see <c>docs/reference/authoring-request-engine.md#events</c> and
/// <c>docs/reference/authoring-request-engine.md#actions</c>. It lists the tenant's open requests that have a document and no live claim, and keeps those whose next
/// action it carries out now. It asks the engine's <c>sweep</c>, with <c>maxParallel</c> of the fair share, which one starts, and claims that one with a lease. It
/// sends <c>tick</c> for a <c>wait</c> whose time has come and <c>actionStarted</c>, carries out the action under the lease renewal, sends <c>actionFinished</c> and frees
/// the claim. A <c>runAgent</c> action runs a model session through <see cref="EngineRunner"/>, see <c>docs/reference/model-bindings.md#the-runner</c>. Before <c>actionStarted</c> the turn calls the
/// engine's <c>prompt</c> with <see cref="EnginePrompts.Request"/> and gives the runner the text it answers as the action's <c>prompt</c>, which the runner sends as the session's
/// first message. A failed <c>prompt</c> call starts nothing and writes nothing: the lease lapses and a later turn tries again, and none of the engine's <c>lostWaits</c> is used. Its tokens are
/// not added to the request as the session runs, because the commit derives <c>tokens</c> from the document. Every other action is carried out by
/// <see cref="EngineActions"/>. Each answer of the engine is committed with its step row, see <see cref="AuthoringRequestStore.CommitEngineAnswerAsync"/>, and the
/// <c>actionFinished</c> of a plan session also commits the request's plan and title. A commit that finds the revision moved on stops the turn and frees the claim,
/// with no retry, because the revision and not the claim fences the document. Any other failure after the claim leaves it to lapse, and a later turn runs the action again, see <c>docs/reference/authoring-requests.md#durable-requests</c>. A request is
/// not claimed when its <c>wait</c> has not come due. That is also how a usage limit pauses a request: a runner <c>limit</c> goes to the engine in <c>actionFinished</c>, with the
/// step written as <c>limited</c>, and the engine asks for a <c>wait</c> until the reset, see <c>docs/reference/authoring-request-engine.md#what-the-engine-adds</c>. The
/// first turn at the reset sends <c>tick</c> and carries on. Axis never holds a request for a person, so it sends <c>held</c> and <c>released</c> only to ask the engine for the action of a moved request, see below. A commit finishes an action before the claim is freed, so an action that is still started when a turn lists the
/// request, which has no live claim, lost its lease. The turn then sends <c>actionLost</c> with <c>startAgain</c>, so the engine starts a run of the author's round again under <c>lostWaits</c>, writes the step of the action as <c>interrupted</c> and carries out the action
/// that the engine asks for next, in the same claim. An author whose sign-in ended, see <c>docs/reference/authoring-requests.md#acting-for-the-author</c>, stops the request:
/// the turn sends <c>stopped</c> with <c>tokenEnded</c> and writes the step as <c>tokenEnded</c>, and the commit ends the request <c>failed</c> and erases its refresh token.
/// Before its first turn for a tenant, the turn runs <see cref="OpenRequestMove"/>, see <c>docs/reference/authoring-request-engine.md#moving-open-requests</c>. It does so once per process:
/// a move that throws fails the turn of that tenant, which is logged once, and the next turn moves again. A moved document holds no pending action, so the sweep also offers a
/// document that <see cref="AwaitsFirstEvent"/>, and the claim sends it the event that makes the engine ask for the action of its state, in one commit, before anything else.
/// Before that, the turn tells the engine which parts of a split request ended, see <see cref="EndPartsAsync"/>: it sends <c>blockerClosed</c> to each part that waits for an ended
/// part, and <c>start</c> once its last wait closed, and <c>partEnded</c> to the split request, which has no claim of its own. It runs no model session, so the same turn goes on to its sweep.
/// A request that the publisher accepted is settled first, before the sweep, and the settle is the turn's one claim: it runs no model session and the engine's fair share has nothing
/// to weigh, because the publisher did the work. The document of such a request is still <c>ready</c> or <c>accepting</c>, see <see cref="AuthoringRequestStore.ListAcceptedOnEngineAsync"/>.
/// For the author's accept the turn sends <c>changeApproved</c> by the author, see <see cref="EngineEvents.ChangeApproved"/>, and for each accept, the author's or the agent's whose
/// lease lapsed after the publisher succeeded, it sends <c>actionStarted</c>, unless the action started, and <c>actionFinished</c> with <c>accepted</c>, and carries out the <c>close</c>
/// that follows. It never calls <c>accept_draft</c> again. The engine marks only a <c>runAgent</c> as started, so the accept that the document already held before the turn's approval
/// is the agent's own, and only that accept writes an <c>accept</c> step, see <c>docs/reference/authoring-requests.md#accepting</c>.
/// </summary>
public sealed partial class EngineTurn
{
    private readonly AuthoringRequestStore _store;
    private readonly EngineClient _engine;
    private readonly EngineActions _actions;
    private readonly EngineRunner _runner;
    private readonly AuthoringStepContexts _contexts;
    private readonly AuthoringLease _lease;
    private readonly AuthoringLoopOptions _options;
    private readonly AiSettings _settings;
    private readonly TimeProvider _time;
    private readonly OpenRequestMove? _move;
    private readonly ILogger<EngineTurn> _logger;

    internal EngineTurn(
        AuthoringRequestStore store,
        EngineClient engine,
        EngineActions actions,
        EngineRunner runner,
        AuthoringStepContexts contexts,
        AuthoringLease lease,
        AuthoringLoopOptions options,
        AiSettings settings,
        TimeProvider time,
        OpenRequestMove? move,
        ILogger<EngineTurn> logger)
    {
        _store = store;
        _engine = engine;
        _actions = actions;
        _runner = runner;
        _contexts = contexts;
        _lease = lease;
        _options = options;
        _settings = settings;
        _time = time;
        _move = move;
        _logger = logger;
    }

    // The actions the turn carries out: runAgent through the runner, and the others through EngineActions. The rest are notices for a person, or are never asked for.
    private static readonly string[] _carried = ["runAgent", "publish", "updateChange", "replaceChange", "runChecks", "accept", "close", "cancel", "wait"];

    // Actions that show a person something and stay pending beside the action that moves the request on.
    private static readonly string[] _notices = ["show", "needPerson"];

    // The tenants whose open requests this process moved onto the engine, see docs/reference/authoring-request-engine.md#moving-open-requests. A tenant whose move threw is
    // not in it, so the next turn moves again.
    private readonly ConcurrentDictionary<string, bool> _moved = new(StringComparer.Ordinal);

    // The reason of the hold that a moved request is put on and taken off, and what a moved request that is ready asks the engine for.
    private const string MovedReason = "moved";

    // The last failure logged for each tenant, so a tenant that fails in every turn is logged once until it changes or recovers.
    private readonly ConcurrentDictionary<string, string> _failures = new(StringComparer.Ordinal);

    /// <summary>Runs one turn of the tenant: claims one request that has a document and carries out one action of it. It answers whether it claimed a request.</summary>
    public async Task<bool> RunTurnAsync(string tenantId, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrEmpty(tenantId);

        var claimedBy = AuthoringLease.NewClaim();
        AuthoringRequestClaimedOnEngine? claimed;
        try
        {
            if (_move is not null && !_moved.ContainsKey(tenantId))
            {
                var (moved, failed) = await _move.MoveAsync(tenantId, cancellationToken);
                _moved[tenantId] = true;
                LogMoved(tenantId, moved, failed);
            }

            // A request that the publisher accepted is settled before the sweep, and the settle is the turn's one claim, see SettleAcceptedAsync.
            if (await SettleAcceptedAsync(tenantId, claimedBy, cancellationToken))
            {
                _failures.TryRemove(tenantId, out _);
                return true;
            }

            // The catch-up claims nothing and runs no model session, so the same turn goes on to its sweep, and a part that it just unblocked can start its plan session now.
            await EndPartsAsync(tenantId, cancellationToken);

            var started = await SweepAsync(tenantId, cancellationToken);
            claimed = started is { } id ? await _store.ClaimOnEngineAsync(tenantId, id, claimedBy, _options.Lease, cancellationToken) : null;
            _failures.TryRemove(tenantId, out _);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            // The role check refusal names the tenant and the role. Any other failure may name the database host or the engine's address, so only its type is logged.
            var cause = exception is InvalidOperationException ? exception.Message : exception.GetType().Name;
            if (!_failures.TryGetValue(tenantId, out var last) || last != cause)
            {
                _failures[tenantId] = cause;
                LogTenantFailed(tenantId, cause);
            }

            return false;
        }

        if (claimed is null)
        {
            return false;
        }

        await RunOnClaimAsync(tenantId, claimed, claimedBy, null, cancellationToken);
        return true;
    }

    // Claims the first accepted request whose document has not ended and settles it. A request whose settle finds nothing to do is freed and the next one is tried, so one
    // that the engine asks nothing of never keeps the turn from the sweep. It answers whether a request was settled.
    private async Task<bool> SettleAcceptedAsync(string tenantId, string claimedBy, CancellationToken cancellationToken)
    {
        foreach (var listed in await _store.ListAcceptedOnEngineAsync(tenantId, cancellationToken))
        {
            if (await _store.ClaimOnEngineAsync(tenantId, listed.Id, claimedBy, _options.Lease, cancellationToken) is { } claimed
                && await RunOnClaimAsync(tenantId, claimed, claimedBy, listed.Author, cancellationToken))
            {
                return true;
            }
        }

        return false;
    }

    // Sends the events to the engine in order, each to the document the one before answered, and answers the last document. Nothing is stored.
    private async Task<JsonObject> StepAllAsync(JsonObject state, IEnumerable<JsonObject> events, JsonObject policies, CancellationToken cancellationToken)
    {
        var next = state;
        foreach (var @event in events)
        {
            var answer = await _engine.StepAsync(
                new JsonObject { ["state"] = next.DeepClone(), ["event"] = @event, ["policies"] = policies.DeepClone() },
                cancellationToken);
            next = answer["state"] as JsonObject ?? throw new EngineCallException("step", "The engine's 'step' call failed: the answer holds no state.");
        }

        return next;
    }

    // Tells the engine which parts of a split request ended, whichever way they ended: through a turn, the publisher's accept or the drop route, see
    // docs/reference/authoring-request-engine.md#events. A part that waited for an ended part gets blockerClosed, and when its last wait closed it also gets the start that a part
    // with no blocker gets from the approve route, because the engine leaves a part in new until it is asked to start. The split request gets partEnded for a part that its document
    // has not recorded, and its commit derives its state from its parts. Each is one revision-fenced commit: a commit that finds the revision moved on is left to the next turn,
    // and an event that was sent is recorded by the document, so it is never sent twice. A failure stops only the request it concerns.
    private async Task EndPartsAsync(string tenantId, CancellationToken cancellationToken)
    {
        var now = _time.GetUtcNow();
        foreach (var waiting in (await _store.ListPartsWaitingOnEndedAsync(tenantId, cancellationToken)).GroupBy(part => part.Id))
        {
            var part = waiting.First();
            var closed = waiting.Select(row => EngineEvents.BlockerClosed(part.Id, row.Blocker, row.BlockerOutcome != "dropped", now));
            await CatchUpAsync(tenantId, part.Id, part.Document, part.Revision, part.ApplicationAllowsAutoAccept, part.RequestAsksAutoAccept, async (state, policies) =>
            {
                var next = await StepAllAsync(state, closed, policies, cancellationToken);
                return IsWaitingToStart(next) ? await StepAllAsync(next, [EngineEvents.Start(part.Id, now)], policies, cancellationToken) : next;
            }, cancellationToken);
        }

        foreach (var ended in (await _store.ListEndedPartsAsync(tenantId, cancellationToken)).GroupBy(part => part.SplitId))
        {
            var split = ended.First();
            var events = ended.Select(part => EngineEvents.PartEnded(split.SplitId, part.Id, part.Outcome, now));
            await CatchUpAsync(tenantId, split.SplitId, split.SplitDocument, split.SplitRevision, split.ApplicationAllowsAutoAccept, split.SplitAsksAutoAccept,
                (state, policies) => StepAllAsync(state, events, policies, cancellationToken), cancellationToken);
        }
    }

    private async Task CatchUpAsync(
        string tenantId,
        Guid id,
        string document,
        long revision,
        bool applicationAllowsAutoAccept,
        bool requestAsksAutoAccept,
        Func<JsonObject, JsonObject, Task<JsonObject>> send,
        CancellationToken cancellationToken)
    {
        try
        {
            var state = JsonNode.Parse(document) as JsonObject ?? throw new InvalidOperationException("The stored engine state document is not a JSON object.");
            var next = await send(state, EnginePolicies.Step(_settings.Engine, applicationAllowsAutoAccept, requestAsksAutoAccept));
            if (!JsonNode.DeepEquals(next, state) && !await _store.CommitEngineAnswerAsync(tenantId, id, revision, next.ToJsonString(), [], null, null, cancellationToken))
            {
                LogRevisionMoved(id);
            }
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            // Only the type is logged: a message may hold a connection value. A later turn tries again.
            LogCatchUpFailed(id, exception.GetType().Name);
        }
    }

    // Whether a part is in new with no wait for a blocker left and a wait to start, which only the start event ends: the engine leaves it with nothing pending.
    private static bool IsWaitingToStart(JsonObject document)
    {
        var waits = (document["waits"] as JsonArray)?.OfType<JsonObject>().Select(wait => TextOf(wait, "for")).ToList() ?? [];
        return TextOf(document, "state") == "new" && waits.Contains("start") && !waits.Contains("blocker");
    }

    // The request that the engine's sweep starts, or null when no request has an action to carry out or the sweep starts none. Nothing is sent to the engine when
    // no request has an action, so a tenant with nothing to do costs no call.
    private async Task<Guid?> SweepAsync(string tenantId, CancellationToken cancellationToken)
    {
        var now = _time.GetUtcNow();
        var items = new JsonArray();
        foreach (var listed in await _store.ListOnEngineAsync(tenantId, cancellationToken))
        {
            if (JsonNode.Parse(listed.Document) is JsonObject document && (NextAction(document, now) is not null || LostAction(document) is not null || AwaitsFirstEvent(document)))
            {
                items.Add(new JsonObject
                {
                    ["item"] = listed.Id.ToString("D"),
                    ["tags"] = new JsonArray(),
                    ["group"] = 0,
                    ["wave"] = 0,
                    ["awaited"] = false,
                    ["account"] = null,
                });
            }
        }

        if (items.Count == 0)
        {
            return null;
        }

        var answer = await _engine.SweepAsync(
            new JsonObject
            {
                ["policies"] = EnginePolicies.Sweep(AgentFairShare.StepsPerTurn),
                ["running"] = 0,
                ["limited"] = new JsonArray(),
                ["items"] = items,
            },
            cancellationToken);
        return answer["starts"] is JsonArray { Count: > 0 } starts && starts[0]?["item"]?.GetValue<string>() is { } item && Guid.TryParse(item, out var id) ? id : null;
    }

    // Carries out one action of the claimed request, or settles it when the publisher accepted it. It answers false only for a settle that found nothing to do.
    private async Task<bool> RunOnClaimAsync(string tenantId, AuthoringRequestClaimedOnEngine claimed, string claimedBy, string? author, CancellationToken cancellationToken)
    {
        var request = claimed.Request;
        var state = JsonNode.Parse(claimed.Document) as JsonObject ?? throw new InvalidOperationException("The stored engine state document is not a JSON object.");
        var revision = claimed.Revision;
        var policies = EnginePolicies.Step(_settings.Engine, claimed.ApplicationAllowsAutoAccept, claimed.RequestAsksAutoAccept);
        try
        {
            // Sends the events in order, and commits the engine's next document with the step rows, and with the plan and title of a plan session. It answers false, and changes
            // nothing, when the revision moved on.
            async Task<bool> SendEventsAsync(IReadOnlyList<JsonObject> events, IReadOnlyList<EngineStepRow>? steps = null, string? plan = null, string? title = null)
            {
                steps ??= [];
                var next = await StepAllAsync(state, events, policies, cancellationToken);

                // A question that the engine adds for the author is stored with the commit, see docs/reference/authoring-requests.md#steps.
                if (EngineRequestState.NewQuestions(state, next) is { } questions)
                {
                    steps = [.. steps, new EngineStepRow("question", InputSummary: questions.ToJsonString())];
                }

                if (steps.Count == 0 && plan is null && JsonNode.DeepEquals(next, state))
                {
                    return true;
                }

                if (!await _store.CommitEngineAnswerAsync(tenantId, request.Id, revision, next.ToJsonString(), steps, plan, title, cancellationToken))
                {
                    return false;
                }

                state = next;
                revision++;
                return true;
            }

            Task<bool> SendAsync(JsonObject @event, IReadOnlyList<EngineStepRow>? steps = null, string? plan = null, string? title = null) =>
                SendEventsAsync([@event], steps, plan, title);

            // Settles the request that the publisher accepted: the engine's document ends accepted too, and the turn never calls accept_draft again, because the draft is
            // accepted already, see docs/reference/authoring-requests.md#accepting. The accept is the author's, which the document holds as a needPerson, or the agent's own, whose
            // lease lapsed after the publisher succeeded, which the document holds as a pending accept. The author's accept needs the engine's approval first: the engine asks for its
            // accept only under the accept policy autoWhenPassed, which the author's accept and the publisher's success stand for. The engine marks no accept as started, so only the
            // pending accept before the approval tells the agent's own accept, and only that one writes the accept step. It answers false, and frees the claim, when the
            // engine asks for no accept.
            async Task<bool> SettleAsync()
            {
                policies = EnginePolicies.AuthorAccepted(_settings.Engine);
                var accept = EngineRequestState.PendingAccept(state);
                var agents = accept is not null && !Recorded(state, EngineEvents.ChangeApprovedId(request.Id));
                if (accept is null)
                {
                    if (EngineRequestState.Ends(TextOf(state, "state") ?? "") || author is null || state["change"] is not JsonObject)
                    {
                        LogNoAccept(request.Id);
                        await ReleaseAsync(tenantId, request.Id, claimedBy, cancellationToken);
                        return false;
                    }

                    if (!await SendAsync(EngineEvents.ChangeApproved(request.Id, author, state, _time.GetUtcNow())))
                    {
                        await StopAsync(tenantId, request.Id, claimedBy, cancellationToken);
                        return true;
                    }

                    accept = EngineRequestState.PendingAccept(state);
                    if (accept is null)
                    {
                        LogNoAccept(request.Id);
                        await ReleaseAsync(tenantId, request.Id, claimedBy, cancellationToken);
                        return false;
                    }
                }

                if (!IsStarted(accept) && !await SendAsync(EngineEvents.ActionStarted(request.Id, accept["id"]!.GetValue<string>(), _time.GetUtcNow())))
                {
                    await StopAsync(tenantId, request.Id, claimedBy, cancellationToken);
                    return true;
                }

                var steps = agents ? new[] { new EngineStepRow(EngineActions.AcceptStep, "accepted") } : [];
                if (!await SendAsync(_actions.Accepted(request, accept).Finished!, steps))
                {
                    await StopAsync(tenantId, request.Id, claimedBy, cancellationToken);
                    return true;
                }

                if (NextAction(state, _time.GetUtcNow()) is { } next && TextOf(next, "kind") == "close")
                {
                    var closed = await _actions.RunAsync(tenantId, request, claimedBy, next, cancellationToken);
                    if (closed.Finished is not null && !await SendAsync(closed.Finished))
                    {
                        await StopAsync(tenantId, request.Id, claimedBy, cancellationToken);
                        return true;
                    }
                }

                LogSettled(request.Id);
                await ReleaseAsync(tenantId, request.Id, claimedBy, cancellationToken);
                return true;
            }

            if (request.State == "accepted")
            {
                return await SettleAsync();
            }

            // A request that was moved onto the engine has never been answered, so nothing is pending and the engine asks for nothing. One commit gives the engine the event that
            // makes it ask for the action of the state the request stopped in, see docs/reference/authoring-request-engine.md#moving-open-requests.
            if (AwaitsFirstEvent(state) && !await SendEventsAsync(FirstEvents(request.Id, state, _time.GetUtcNow())))
            {
                await StopAsync(tenantId, request.Id, claimedBy, cancellationToken);
                return true;
            }

            // The claim was free, so a started action lost its lease, see docs/reference/authoring-request-engine.md#events. The engine's answer holds the action again, with
            // a new id, or holds the restart back, and the next action is read from the new document. The event asks to start again, so a lost run of a round the author started
            // runs again in its stored draft under lostWaits and does not wait for a person, see docs/reference/authoring-request-engine.md#axiss-policies.
            if (LostAction(state) is { } lost)
            {
                var lostStep = RunAgentSteps.StepKindOf(lost) is { } lostKind ? new[] { new EngineStepRow(lostKind, "interrupted") } : [];
                if (!await SendAsync(EngineEvents.ActionLost(request.Id, lost["id"]!.GetValue<string>(), _time.GetUtcNow(), TextOf(lost, "changeVersion")), lostStep))
                {
                    await StopAsync(tenantId, request.Id, claimedBy, cancellationToken);
                    return true;
                }
            }

            var action = NextAction(state, _time.GetUtcNow());
            if (action is not null && WaitToTick(state, action, _time.GetUtcNow()) is { } wait)
            {
                if (!await SendAsync(EngineEvents.Tick(request.Id, wait, _time.GetUtcNow())))
                {
                    await StopAsync(tenantId, request.Id, claimedBy, cancellationToken);
                    return true;
                }

                action = NextAction(state, _time.GetUtcNow());
            }

            // The claim was taken for an action, and the tick may have changed which one is next.
            if (action is null)
            {
                await ReleaseAsync(tenantId, request.Id, claimedBy, cancellationToken);
                return true;
            }

            // The engine writes the session's opening text before the action starts. A failed call throws here, so no action is marked started and the next turn carries
            // the action out afresh, which spends none of the engine's lostWaits.
            var prompt = TextOf(action, "kind") == "runAgent" ? await PromptAsync(state, action, request, cancellationToken) : null;
            var id = action["id"]!.GetValue<string>();
            if (!await SendAsync(EngineEvents.ActionStarted(request.Id, id, _time.GetUtcNow())))
            {
                await StopAsync(tenantId, request.Id, claimedBy, cancellationToken);
                return true;
            }

            var started = state["pending"]!.AsArray().OfType<JsonObject>().First(pending => pending["id"]?.GetValue<string>() == id);
            Carried outcome;
            try
            {
                outcome = await RunActionAsync(tenantId, request, claimedBy, started, prompt, cancellationToken);
            }
            catch (AuthoringKeyStoppedException stop) when (IsOutsideAppReview(claimed, started, stop))
            {
                // An outside app's review of an author with no usable AI connection runs no model, see docs/reference/authoring-requests.md#states (Outside apps, Review). The key
                // check throws before any model call, so the review is recorded as notReviewed with a passing result. The engine never auto-accepts it: only the author accepts.
                LogNotReviewed(request.Id);
                policies = EnginePolicies.Step(_settings.Engine, applicationAllowsAutoAccept: false, requestAsksAutoAccept: false);
                // The engine keeps the policies of the step that started the action in the document and reads them first, so they are cleared, as a stored document holds none.
                state["policies"] = new JsonObject();
                // The engine's review action of a change always carries the change's version, which the result answers.
                var result = EngineChangeResults.RunAgentDone(
                    EngineResultShapes.NotReviewed(ReviewShape.PlanChecks(request.Plan)), TextOf(started, "changeVersion") ?? "", TextOf(started, "session"));
                if (!await SendAsync(EngineEvents.ActionFinished(request.Id, started, result, _time.GetUtcNow()), [new EngineStepRow("review", "notReviewed")]))
                {
                    await StopAsync(tenantId, request.Id, claimedBy, cancellationToken);
                    return true;
                }

                await ReleaseAsync(tenantId, request.Id, claimedBy, cancellationToken);
                return true;
            }
            catch (AuthoringKeyStoppedException stop)
            {
                // The request's binding needs the author's own key and the author has no usable one, or the provider refused it, see docs/reference/model-bindings.md#a-persons-own-key. The engine fails the request,
                // see docs/reference/authoring-request-engine.md#events. Only the request id and the outcome are logged.
                LogKeyStopped(request.Id, stop.Outcome);
                var stopped = new[] { new EngineStepRow(RunAgentSteps.StepKindOf(started) ?? "work", stop.Outcome) };
                var text = stop.Outcome == "keyRefused" ? "The provider refused the author's AI key." : "The author has no usable AI key.";
                if (!await SendAsync(EngineEvents.Stopped(request.Id, stop.Outcome, text, _time.GetUtcNow()), stopped))
                {
                    await StopAsync(tenantId, request.Id, claimedBy, cancellationToken);
                    return true;
                }

                await ReleaseAsync(tenantId, request.Id, claimedBy, cancellationToken);
                return true;
            }
            catch (AuthoringTokenEndedException)
            {
                // The author's sign-in ended, see docs/reference/authoring-requests.md#acting-for-the-author. The engine fails the request and the commit erases its token.
                LogTokenEnded(request.Id);
                var ended = new[] { new EngineStepRow(RunAgentSteps.StepKindOf(started) ?? "work", "tokenEnded") };
                if (!await SendAsync(EngineEvents.Stopped(request.Id, "tokenEnded", "The author's sign-in ended.", _time.GetUtcNow()), ended))
                {
                    await StopAsync(tenantId, request.Id, claimedBy, cancellationToken);
                    return true;
                }

                await ReleaseAsync(tenantId, request.Id, claimedBy, cancellationToken);
                return true;
            }

            if (outcome.Finished is not null)
            {
                var steps = outcome.Step is { } step ? new[] { step } : [];
                if (!await SendAsync(outcome.Finished, steps, outcome.Plan, outcome.Title))
                {
                    await StopAsync(tenantId, request.Id, claimedBy, cancellationToken);
                    return true;
                }
            }

            await ReleaseAsync(tenantId, request.Id, claimedBy, cancellationToken);
        }
        catch (OperationCanceledException)
        {
            // The host stopped, or the claim was lost. Nothing more is written, and the lease lapses.
            LogStopped(request.Id);
        }
        catch (AuthoringClaimLostException)
        {
            LogClaimLost(request.Id);
        }
        catch (Exception exception)
        {
            // Only the type is logged: a message may hold a connection value. The lease lapses, and a later turn tries again.
            LogTurnFailed(request.Id, exception.GetType().Name);
        }

        return true;
    }

    // Whether a stopped key is the one that ends an outside app's review as notReviewed: the author has no usable key, at the review of a request that is not Studio's.
    private static bool IsOutsideAppReview(AuthoringRequestClaimedOnEngine claimed, JsonObject action, AuthoringKeyStoppedException stop) =>
        stop.Outcome == "noKey" && claimed.FromOutsideApp && TextOf(action, "kind") == "runAgent" && TextOf(action, "stage") == "review";

    // The renewal runs beside the action and cancels the action's token when the claim is gone, see docs/reference/authoring-requests.md#durable-requests.
    private async Task<Carried> RunActionAsync(string tenantId, AuthoringRequestToWork request, string claimedBy, JsonObject action, string? prompt, CancellationToken cancellationToken)
    {
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        var renewal = _lease.KeepAsync(tenantId, request.Id, claimedBy, linked);
        try
        {
            if (TextOf(action, "kind") != "runAgent")
            {
                var outcome = await _actions.RunAsync(tenantId, request, claimedBy, action, linked.Token);
                return new Carried(outcome.Finished, outcome.Step, null, null);
            }

            // The commit derives tokens from the document, see docs/reference/authoring-request-engine.md#the-state-document, so the context adds none to the request.
            var context = _contexts.Create(tenantId, request, claimedBy, (_, _) => Task.CompletedTask);
            // The runner reads the prompt from a copy of the action: the action is a node of the document that the turn commits, which must not hold the prompt's text.
            var run = (JsonObject)action.DeepClone();
            run["prompt"] = prompt;
            var answer = await _runner.RunAsync(run, context, linked.Token);
            var stage = TextOf(action, "stage")!;
            var plan = RunAgentSteps.PlanOf(stage, answer);
            return new Carried(EngineEvents.ActionFinished(request.Id, action, answer.Result, _time.GetUtcNow()), RunAgentSteps.StepOf(stage, answer), plan?.Plan, plan?.Title);
        }
        finally
        {
            await linked.CancelAsync();
            await renewal;
        }
    }

    // The text that the engine's prompt call writes for the action's stage, from the request as the claim read it, see EnginePrompts.
    private async Task<string> PromptAsync(JsonObject state, JsonObject action, AuthoringRequestToWork request, CancellationToken cancellationToken)
    {
        var answer = await _engine.PromptAsync(EnginePrompts.Request(state, action, request, _settings.Engine), cancellationToken);
        return TextOf(answer, "text") is { Length: > 0 } text
            ? text
            : throw new EngineCallException("prompt", "The engine's 'prompt' call failed: the answer holds no text.");
    }

    // What a carried-out action gives the turn: the actionFinished event, its step row, and the plan and title of a plan session.
    private sealed record Carried(JsonObject? Finished, EngineStepRow? Step, string? Plan, string? Title);

    private async Task StopAsync(string tenantId, Guid requestId, string claimedBy, CancellationToken cancellationToken)
    {
        LogRevisionMoved(requestId);
        await ReleaseAsync(tenantId, requestId, claimedBy, cancellationToken);
    }

    private async Task ReleaseAsync(string tenantId, Guid requestId, string claimedBy, CancellationToken cancellationToken)
    {
        if (!await _store.ReleaseAsync(tenantId, requestId, claimedBy, cancellationToken))
        {
            LogClaimLost(requestId);
        }
    }

    /// <summary>
    /// The action that the turn carries out next in the document, or null when there is none. It is the first pending action that is not a notice for a person. It must be one
    /// that the turn carries out, must not have started already, which only a lapsed lease leaves behind and <see cref="LostAction"/> finds, and a <c>wait</c> must have come due.
    /// </summary>
    internal static JsonObject? NextAction(JsonObject document, DateTimeOffset now)
    {
        var next = (document["pending"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(pending => !_notices.Contains(TextOf(pending, "kind"), StringComparer.Ordinal));
        if (next is null || !_carried.Contains(TextOf(next, "kind"), StringComparer.Ordinal) || TextOf(next, "id") is null || IsStarted(next))
        {
            return null;
        }

        return TextOf(next, "kind") == "wait" && !(UntilOf(next) <= now) ? null : next;
    }

    /// <summary>
    /// The action that a lapsed lease lost, or null when there is none: the first pending action that is not a notice, that the turn carries out, has an <c>id</c> and is marked
    /// <c>started</c>. A turn commits <c>actionFinished</c> before it frees its claim, so a request without a live claim holds a started action only when the claim lapsed or the
    /// turn stopped, see <c>docs/reference/authoring-request-engine.md#events</c>.
    /// </summary>
    internal static JsonObject? LostAction(JsonObject document)
    {
        var next = (document["pending"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(pending => !_notices.Contains(TextOf(pending, "kind"), StringComparer.Ordinal));
        return next is not null && _carried.Contains(TextOf(next, "kind"), StringComparer.Ordinal) && TextOf(next, "id") is not null && IsStarted(next) ? next : null;
    }

    /// <summary>
    /// Whether the document is one that the engine has never answered and that waits for nothing: its <c>revision</c> is 1, it records no event, no action but a notice is
    /// pending, and it holds no wait and no <c>attention</c>, which is what <see cref="EngineStateDocument.FromRequest"/> writes for a request that carries on by itself, see
    /// <c>docs/reference/authoring-request-engine.md#moving-open-requests</c>. A document that the engine answered, or that waits for a person or a time, is never one, so a
    /// request that the engine leaves idle on purpose, such as a split one, is not claimed again and again.
    /// </summary>
    internal static bool AwaitsFirstEvent(JsonObject document)
    {
        ArgumentNullException.ThrowIfNull(document);

        return document["revision"] is JsonValue revision && revision.TryGetValue<int>(out var number) && number == 1
            && document["recentEvents"] is JsonArray { Count: 0 }
            && document["waits"] is JsonArray { Count: 0 }
            && document["attention"] is null
            && document["pending"] is JsonArray pending
            && pending.OfType<JsonObject>().All(action => _notices.Contains(TextOf(action, "kind"), StringComparer.Ordinal))
            && TextOf(document, "state") is "planning" or "working" or "checking" or "reviewing" or "fixing" or "ready";
    }

    // The events that make the engine ask for the next action of a document that awaits its first event. The probe of the pinned engine found one way for each state:
    // a hold and its release make it ask for the action of the state it is in, which it does for planning, working, checking, reviewing and fixing. A ready request
    // that asked for auto-accept holds no action that a release asks for, so the turn asks for its review, which checks the draft again and ends in the accept.
    private static IReadOnlyList<JsonObject> FirstEvents(Guid id, JsonObject document, DateTimeOffset at) =>
        TextOf(document, "state") == "ready"
            ? [EngineEvents.Requested(id, "review", MovedReason, at)]
            : [EngineEvents.Held(id, MovedReason, at), EngineEvents.Released(id, MovedReason, at)];

    // Whether the engine took the event with this id, which the document's recentEvents lists.
    private static bool Recorded(JsonObject document, string eventId) =>
        (document["recentEvents"] as JsonArray)?.Any(recorded => recorded is JsonValue value && value.TryGetValue<string>(out var text) && text == eventId) == true;

    private static bool IsStarted(JsonObject action) => action["started"] is JsonValue { } flag && flag.TryGetValue<bool>(out var started) && started;

    // The id of the wait that a due wait action names, while the document still holds it: the engine ends that wait with a tick, and the action itself with its actionFinished.
    private static string? WaitToTick(JsonObject document, JsonObject action, DateTimeOffset now)
    {
        if (TextOf(action, "kind") != "wait" || TextOf(action, "wait") is not { } id)
        {
            return null;
        }

        var held = (document["waits"] as JsonArray)?.OfType<JsonObject>().FirstOrDefault(wait => TextOf(wait, "id") == id);
        return held is not null && UntilOf(held) <= now ? id : null;
    }

    private static DateTimeOffset? UntilOf(JsonObject node) =>
        TextOf(node, "until") is { } text && DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var until) ? until : null;

    private static string? TextOf(JsonObject node, string name) => node[name] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    [LoggerMessage(LogLevel.Error, "Running the engine turn of tenant {TenantId} failed. {Cause}")]
    private partial void LogTenantFailed(string tenantId, string cause);

    [LoggerMessage(LogLevel.Information, "Moved the open requests of tenant {TenantId} onto the engine: {Moved} moved, {Failed} failed.")]
    private partial void LogMoved(string tenantId, int moved, int failed);

    [LoggerMessage(LogLevel.Information, "The engine state document of authoring request {RequestId} moved on, so the turn stops and frees the claim.")]
    private partial void LogRevisionMoved(Guid requestId);

    [LoggerMessage(LogLevel.Warning, "The agent host no longer holds the claim on authoring request {RequestId}. It writes nothing more to it.")]
    private partial void LogClaimLost(Guid requestId);

    [LoggerMessage(LogLevel.Warning, "Telling the engine that a part of authoring request {RequestId} ended failed ({Cause}). A later turn tries again.")]
    private partial void LogCatchUpFailed(Guid requestId, string cause);

    [LoggerMessage(LogLevel.Information, "The publisher accepted authoring request {RequestId}, so the turn settled its engine state document as accepted.")]
    private partial void LogSettled(Guid requestId);

    [LoggerMessage(LogLevel.Warning, "The publisher accepted authoring request {RequestId}, but its engine state document asks for no accept. Its document is left as it is, and a later turn tries again.")]
    private partial void LogNoAccept(Guid requestId);

    [LoggerMessage(LogLevel.Information, "The token of authoring request {RequestId} has ended, so the request stops as failed.")]
    private partial void LogTokenEnded(Guid requestId);

    [LoggerMessage(LogLevel.Information, "Authoring request {RequestId} stops as failed with the outcome {Outcome}, because it cannot run on its author's own AI key.")]
    private partial void LogKeyStopped(Guid requestId, string outcome);

    [LoggerMessage(LogLevel.Information, "Authoring request {RequestId} is not reviewed, because its author has no usable AI key. The request waits for its author.")]
    private partial void LogNotReviewed(Guid requestId);

    [LoggerMessage(LogLevel.Information, "The agent host stopped working on authoring request {RequestId}. The lease lapses and a later turn resumes it.")]
    private partial void LogStopped(Guid requestId);

    [LoggerMessage(LogLevel.Error, "The engine turn of authoring request {RequestId} failed ({Cause}). The lease lapses and a later turn tries again.")]
    private partial void LogTurnFailed(Guid requestId, string cause);
}
