using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Agent.Models;
using Axis.Data.Engine;

namespace Axis.Agent.Engine;

/// <summary>
/// The agent host as the runner of NexKit's engine: it carries out one <c>runAgent</c> action and answers the result of protocol 1.1, see
/// <c>docs/reference/model-bindings.md#the-runner</c>. It runs a model session through the request's binding with the tools of the action's stage and the
/// draft rules of <see cref="DraftToolPolicy"/>, and checks what a plan or a review stage produced against the plan shape and the review shape. It reads the
/// action's <c>stage</c>, <c>access</c>, <c>budget</c>, <c>session</c>, <c>changeVersion</c> and <c>diagnose</c>, and its <c>prompt</c>. The engine turn sets <c>prompt</c> from the engine's <c>prompt</c> call, see <see cref="EnginePrompts"/>, and a caller that sets none gets the
/// stage's own first message.
/// The answer's <see cref="EngineRunnerAnswer.Result"/> holds <c>output</c>, <c>tokens</c>, <c>seconds</c>, <c>changeVersion</c>, <c>session</c> and at most one of
/// <c>limit</c>, <c>transient</c>, <c>timedOut</c>, <c>noResult</c> or <c>error</c>. It never holds <c>upToDate</c> or a key. Its <c>output</c> is in the result schema that
/// the action names, built by <see cref="EngineResultShapes"/>, so the engine reads it. Axis's own plan, title and review come back beside it, for the request's plan
/// and the review's checks. An author's token that ended and a claim that was lost are not answers: they pass through to the caller. A session that would pass the request's token budget makes no further call and answers
/// <c>noResult</c> with <see cref="EngineRunnerAnswer.OverBudget"/> set beside it, see <c>docs/reference/authoring-requests.md#budgets</c>.
/// When the request's binding needs a key, which is when it has a <c>KeyFile</c>, every session, the review included, runs on the author's own AI connection and the key in its
/// secret, which <see cref="IAuthorKeys"/> opens, and the installation's key is never sent, see <c>docs/reference/model-bindings.md#a-persons-own-key</c>.
/// The key goes only to the connection's endpoint, or the provider's own API, and is in no answer, prompt, log or MCP call.
/// </summary>
internal sealed class EngineRunner(TenantModelAdapters adapters, AiSettings settings, TimeProvider time, IAuthorKeys? authorKeys = null)
{
    private static readonly Dictionary<string, string> _accessOfStage = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["plan"] = "read",
        ["review"] = "read",
        ["implement"] = "write",
        ["fix"] = "write",
    };

    /// <summary>Runs the action's session and answers the action's result with Axis's plan, title and review beside it.</summary>
    /// <exception cref="AuthoringTokenEndedException">The author's token ended.</exception>
    /// <exception cref="AuthoringClaimLostException">The host no longer holds the claim.</exception>
    /// <exception cref="AuthoringKeyStoppedException">The binding needs a key and the author has no usable AI connection, or its secret does not open: <c>noKey</c>. The provider answered 401 or 403 to the author's key: <c>keyRefused</c>.</exception>
    public async Task<EngineRunnerAnswer> RunAsync(JsonObject action, AuthoringStepContext context, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(action);
        ArgumentNullException.ThrowIfNull(context);

        var started = time.GetUtcNow();
        var session = Text(action["session"]);
        var given = Text(action["changeVersion"]);
        var counter = new Counter();
        var outcome = await RunStageAsync(action, context, counter, given, started, cancellationToken);
        // The model is the request's binding's, for a session that got at least one answer from the model, see docs/reference/authoring-requests.md#routes.
        var model = counter.Calls > 0 && counter.Binding is { } bound && settings.Bindings.TryGetValue(bound, out var configured) ? configured.Model : null;
        return new EngineRunnerAnswer(Answer(outcome, counter, session, given, started), outcome.Plan, outcome.Title, outcome.Review, outcome.Messages, outcome.OverBudget, model);
    }

    private async Task<Outcome> RunStageAsync(
        JsonObject action, AuthoringStepContext context, Counter counter, string? given, DateTimeOffset started, CancellationToken cancellationToken)
    {
        var stage = Text(action["stage"]);
        if (stage is null || !_accessOfStage.TryGetValue(stage, out var access))
        {
            return Outcome.Error("The runAgent action names a stage that the agent host does not run.");
        }

        if (!string.Equals(Text(action["access"]), access, StringComparison.Ordinal))
        {
            return Outcome.Error($"The {stage} stage needs {access} access.");
        }

        var request = context.Request;
        // The review runs on the request's own binding, with the author's key, like every other stage.
        var binding = request.Binding ?? settings.DefaultBinding;
        if (string.IsNullOrEmpty(binding))
        {
            return Outcome.Error("The request has no model binding.");
        }

        var ownKey = NeedsKey(binding);
        var budget = action["budget"] as JsonObject;
        using var timeout = Seconds(budget) is { } seconds ? new CancellationTokenSource(TimeSpan.FromSeconds(seconds), time) : new CancellationTokenSource();
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, timeout.Token);
        try
        {
            return await RunSessionAsync(action, context, counter, stage, binding, budget, given, linked.Token);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            // Only the budget's time, or the HTTP client's own limit on a call, ends a session this way.
            return timeout.IsCancellationRequested ? Outcome.TimedOut() : Outcome.Transient("The model call timed out.");
        }
        catch (ModelCallException exception) when (ownKey && exception.Refused)
        {
            // The provider refused the author's own key, see docs/reference/authoring-requests.md#states and docs/reference/model-bindings.md#the-runner. No retry and no other key: the turn stops the request keyRefused.
            throw new AuthoringKeyStoppedException("keyRefused");
        }
        catch (ModelCallException exception) when (exception.RateLimitReset is { } reset)
        {
            return Outcome.Limit(reset);
        }
        catch (ModelCallException exception) when (exception.Transient)
        {
            return Outcome.Transient(exception.Message);
        }
        catch (ModelCallException exception)
        {
            return Outcome.Error(exception.Message);
        }
        catch (AuthoringOverBudgetException)
        {
            // The protocol has no such result, so the engine gets noResult, see docs/reference/model-bindings.md#the-runner, and the flag lets the turn write the step as overBudget.
            return Outcome.NoResult() with { OverBudget = true };
        }
        catch (InvalidOperationException)
        {
            // The MCP server did not answer as expected. The message is not kept, so no address, token or session id reaches the engine.
            return Outcome.Transient("The MCP server did not answer as expected.");
        }
    }

    private async Task<Outcome> RunSessionAsync(
        JsonObject action,
        AuthoringStepContext context,
        Counter counter,
        string stage,
        string binding,
        JsonObject? budget,
        string? given,
        CancellationToken cancellationToken)
    {
        var request = context.Request;
        counter.Binding = binding;
        IModelAdapter model;
        try
        {
            model = new CountingModelAdapter(await OpenModelAsync(context, binding, cancellationToken), counter);
        }
        catch (InvalidOperationException exception)
        {
            // The message names a setting or the tenant and never a key, see TenantModelAdapters.ForBinding.
            return Outcome.Error(exception.Message);
        }

        var application = await ModelLoop.FindApplicationNameAsync(context, cancellationToken);
        if (application is null)
        {
            return Outcome.NoResult();
        }

        // The change stage makes no draft: its first write names the request and the MCP server makes the draft, see docs/reference/revisions-and-drafts.md#drafts.
        var draft = new RequestDraftRef(request.DraftId);
        if (stage is "fix" or "review" && draft.Id is null)
        {
            return Outcome.NoResult();
        }

        var checks = stage == "review" ? ReviewShape.PlanChecks(request.Plan) : [];
        var proposal = new PlanningStep.Proposal();
        var (names, system, state, fallback) = stage switch
        {
            "plan" => (PlanningStep.ReadTools, PlanningStep.SystemText(application), "planning", PlanningStep.FirstMessage(request)),
            "implement" => (DraftWork.Tools, DraftWork.SystemText(application), "working", WorkingStep.FirstMessage(request)),
            "fix" => (DraftWork.Tools, DraftWork.SystemText(application), "fixing", FixingStep.FirstMessage(request)),
            _ => (ReviewingStep.Tools, ReviewingStep.SystemText(application, draft.Id!.Value, checks), "reviewing", ReviewingStep.FirstMessage(request)),
        };
        var tools = await ModelLoop.ListToolsAsync(context, names, cancellationToken);
        if (stage == "plan")
        {
            tools = [.. tools, PlanShape.Tool];
        }

        var loop = await ModelLoop.RunAsync(
            model,
            context,
            system,
            FirstMessage(action, stage, request, Text(action["prompt"]) ?? fallback),
            tools,
            Calls(budget) ?? (stage is "plan" or "review" ? PlanningStep.MaxModelCalls : DraftWork.MaxModelCalls),
            settings.MaxOutputTokensOf(binding),
            (call, token) => stage == "plan"
                ? PlanningStep.AnswerToolCallAsync(context, application, proposal, call, token)
                : DraftToolPolicy.AnswerAsync(context, state, names, application, draft, call, token),
            cancellationToken,
            stage == "plan" ? () => proposal.Plan is not null : null,
            Tokens(budget));

        var last = loop.End == ModelLoopEnd.EndTurn
            ? string.Concat(loop.Last!.Content.OfType<ModelText>().Select(part => part.Text)).Trim()
            : "";
        var outcome = stage switch
        {
            "plan" => proposal is { Plan: { } plan, Title: { } title }
                ? Outcome.Done(EngineResultShapes.Plan(plan), given) with { Plan = plan, Title = title }
                : Outcome.NoResult(),
            "review" => last.Length > 0 && ReviewShape.TryRead(last, checks, out var review, out _)
                ? Outcome.Done(EngineResultShapes.Review(review!), given) with { Review = review }
                : Outcome.NoResult(),
            _ => last.Length == 0
                ? Outcome.NoResult()
                : await DoneAsync(context, application, draft, stage == "fix" ? EngineChangeResults.Fix(last) : EngineChangeResults.Implement(last), cancellationToken),
        };
        // The session's messages are kept whatever it answered, so a step that gave no output still shows what the model did, see docs/reference/authoring-requests.md#durable-requests.
        return outcome with { Messages = loop.Messages };
    }

    // A binding with a KeyFile needs a key. Only then does a session run on the author's key, so only then can a refusal be the author's key.
    private bool NeedsKey(string binding) => settings.Bindings.TryGetValue(binding, out var configured) && configured.Key is not null;

    // A binding with a KeyFile needs a key, and then the session runs on the author's connection. No other key is ever read: not the binding's, and not the tenant's.
    private async Task<IModelAdapter> OpenModelAsync(AuthoringStepContext context, string binding, CancellationToken cancellationToken)
    {
        if (!NeedsKey(binding))
        {
            return adapters.ForBinding(context.TenantId, binding);
        }

        var configured = settings.Bindings[binding];

        var author = context.Request.Author;
        var key = author is null || authorKeys is null
            ? null
            : await authorKeys.ReadAsync(context.TenantId, author, configured.Kind, cancellationToken);
        return key is null ? throw new AuthoringKeyStoppedException("noKey") : adapters.ForAuthor(context.TenantId, binding, key);
    }

    // The version a write stage leaves is the draft's tip, see docs/reference/model-bindings.md#the-runner. A change stage that wrote nothing has no draft and answers noResult.
    private static async Task<Outcome> DoneAsync(AuthoringStepContext context, string application, RequestDraftRef draft, JsonObject output, CancellationToken cancellationToken)
    {
        if ((draft.Id ??= await context.FindDraftAsync(cancellationToken)) is not { } held)
        {
            return Outcome.NoResult();
        }

        return await RequestDraft.TipAsync(context, application, held, cancellationToken) is { } tip
            ? Outcome.Done(output, tip)
            : Outcome.Transient("The draft's version could not be read.");
    }

    // A fix round gives the checks to diagnose first, then the engine's prompt. The model has written nothing at that point.
    private static string FirstMessage(JsonObject action, string stage, AuthoringRequestToWork request, string prompt)
    {
        if (stage != "fix" || action["diagnose"] is not JsonArray diagnose || diagnose.Count == 0)
        {
            return prompt;
        }

        var message = new StringBuilder("Diagnose these failed checks before you change the draft:");
        foreach (var check in diagnose.Select(Text).OfType<string>())
        {
            message.Append("\n- ").Append(check);
        }

        return message.Append("\n\nWhat failed in them:\n").Append(FixingStep.Failures(request.LatestChecks)).Append("\n\n").Append(prompt).ToString();
    }

    private JsonObject Answer(Outcome outcome, Counter counter, string? session, string? given, DateTimeOffset started)
    {
        var elapsed = time.GetUtcNow() - started;
        return new JsonObject
        {
            ["output"] = outcome.Output,
            ["tokens"] = new JsonObject
            {
                ["input"] = Math.Max(0, counter.Input - counter.Cached),
                ["cached"] = counter.Cached,
                ["output"] = counter.Output,
            },
            ["seconds"] = (long)Math.Ceiling(Math.Max(0, elapsed.TotalSeconds)),
            ["changeVersion"] = outcome.ChangeVersion ?? given,
            ["session"] = session,
            ["limit"] = outcome.Reset is { } reset
                ? new JsonObject { ["message"] = "The model provider's usage limit.", ["reset"] = Reset(reset) }
                : null,
            ["transient"] = outcome.IsTransient,
            ["timedOut"] = outcome.IsTimedOut,
            ["noResult"] = outcome.IsNoResult,
            ["error"] = outcome.ErrorText,
        };
    }

    // Whole seconds, rounded up, so a request is never resumed before the provider's limit ends.
    private static string Reset(DateTimeOffset reset)
    {
        var utc = reset.UtcDateTime;
        var rest = utc.Ticks % TimeSpan.TicksPerSecond;
        return (rest == 0 ? utc : utc.AddTicks(TimeSpan.TicksPerSecond - rest)).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
    }

    private static string? Text(JsonNode? node) => node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static double? Seconds(JsonObject? budget) => Number(budget, "seconds") is { } seconds and > 0 ? seconds : null;

    private static int? Calls(JsonObject? budget) => Number(budget, "modelCalls") is { } calls and > 0 ? (int)Math.Min(calls, int.MaxValue) : null;

    private static long? Tokens(JsonObject? budget) => Number(budget, "tokens") is { } tokens and > 0 ? (long)tokens : null;

    // A number read from JSON text and one built in code have different backing types, so the value goes through an element.
    private static double? Number(JsonObject? budget, string name) =>
        budget?[name] is JsonValue value && JsonSerializer.SerializeToElement(value) is { ValueKind: JsonValueKind.Number } element && element.TryGetDouble(out var number)
            ? number
            : null;

    /// <summary>The tokens that the calls of one run used, kept even when a later call fails.</summary>
    private sealed class Counter
    {
        public long Input { get; set; }

        public long Cached { get; set; }

        public long Output { get; set; }

        /// <summary>The calls that the model answered.</summary>
        public int Calls { get; set; }

        /// <summary>The binding that the session ran on, or null when it got as far as none.</summary>
        public string? Binding { get; set; }
    }

    private sealed class CountingModelAdapter(IModelAdapter inner, Counter counter) : IModelAdapter
    {
        public async Task<ModelAnswer> CallAsync(ModelCall request, CancellationToken cancellationToken)
        {
            var answer = await inner.CallAsync(request, cancellationToken);
            counter.Input += answer.Tokens.Input;
            counter.Cached += answer.Tokens.Cached;
            counter.Output += answer.Tokens.Output;
            counter.Calls++;
            return answer;
        }
    }

    private sealed record Outcome(
        JsonNode? Output,
        string? ChangeVersion,
        DateTimeOffset? Reset,
        bool IsTransient,
        bool IsTimedOut,
        bool IsNoResult,
        string? ErrorText,
        JsonObject? Plan = null,
        string? Title = null,
        JsonObject? Review = null,
        string? Messages = null,
        bool OverBudget = false)
    {
        public static Outcome Done(JsonNode? output, string? changeVersion) => new(output, changeVersion, null, false, false, false, null);

        public static Outcome Limit(DateTimeOffset reset) => new(null, null, reset, false, false, false, null);

        public static Outcome Transient(string message) => new(null, null, null, true, false, false, message);

        public static Outcome TimedOut() => new(null, null, null, false, true, false, null);

        public static Outcome NoResult() => new(null, null, null, false, false, true, null);

        public static Outcome Error(string message) => new(null, null, null, false, false, false, message);
    }
}
