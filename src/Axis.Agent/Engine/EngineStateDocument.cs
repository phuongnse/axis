using System.Text.Json;
using System.Text.Json.Nodes;

namespace Axis.Agent.Engine;

/// <summary>
/// Builds the engine state document of an open request that has none, from its row and its steps, see
/// <c>docs/reference/authoring-request-engine.md#moving-open-requests</c>. The shape is that of protocol 1.1, see
/// <c>docs/reference/authoring-request-engine.md#the-state-document</c>. Each open request state maps to the engine state of the same name, as
/// <c>docs/reference/authoring-request-engine.md#states</c> says, and a <c>ready</c> request stays <c>ready</c> even when its <c>accept</c> step was cut off.
/// </summary>
public static class EngineStateDocument
{
    /// <summary>The states of a request that the move gives a document, which are those of the engine that a request can be in.</summary>
    public static readonly IReadOnlyList<string> OpenStates = ["planning", "awaitingApproval", "working", "checking", "reviewing", "fixing", "ready"];

    // The engine keeps the plan's words with the host and names them by a ref. Axis keeps them in the request's plan column.
    private const string PlanRef = "plan";

    // A moved document holds its draft as the first version. Its next draft action or write session answers the draft's tip, see docs/reference/model-bindings.md#the-runner.
    internal const string DraftVersion = "v1";

    /// <summary>
    /// The document for the request, at revision 1. It keeps the request's state, its round as <c>rounds.started</c> and <c>rounds.counted</c>, its draft as
    /// <c>change</c> and its tokens. The engine counts a budget over <c>input</c> plus <c>output</c>, so the request's one token total goes in
    /// <c>used.tokens.input</c>, and the remaining budget stays what it was. The time already used is not carried over: <c>used.seconds</c> is 0 and <c>used.since</c>
    /// null, because the time limit restarts with each change request. A request waiting for approval asks the person to approve, or to answer the plan's
    /// questions, as the engine does itself.
    /// </summary>
    /// <exception cref="ArgumentException">The state is not an open state, or the request waits for approval and has no plan, or its plan is not a JSON object.</exception>
    public static JsonObject FromRequest(AuthoringRequestToMove request)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (!OpenStates.Contains(request.State, StringComparer.Ordinal))
        {
            throw new ArgumentException($"A request in the state '{request.State}' is not moved.", nameof(request));
        }

        var plan = PlanDigest(request);
        return new JsonObject
        {
            ["schemaVersion"] = 1,
            ["revision"] = 1,
            ["item"] = request.Id.ToString("D"),
            ["itemKind"] = "change",
            ["state"] = request.State,
            ["change"] = request.DraftId is { } draft ? new JsonObject { ["id"] = draft.ToString("D"), ["version"] = DraftVersion } : null,
            ["observed"] = null,
            ["attention"] = Attention(request, plan),
            ["hold"] = false,
            ["waits"] = new JsonArray(),
            ["pending"] = new JsonArray(),
            ["actors"] = new JsonObject { ["plan"] = "engine", ["change"] = "engine", ["review"] = "engine" },
            ["plan"] = plan,
            ["rounds"] = new JsonObject
            {
                ["started"] = request.Round,
                ["counted"] = request.Round,
                ["conflicts"] = request.AcceptConflicts,
                ["signatures"] = new JsonArray(),
                ["findings"] = new JsonArray(),
                ["criteria"] = new JsonArray(),
                ["checklist"] = new JsonArray(),
            },
            ["used"] = new JsonObject
            {
                ["tokens"] = new JsonObject { ["input"] = request.Tokens, ["cached"] = 0, ["output"] = 0 },
                ["seconds"] = 0,
                ["since"] = null,
            },
            ["asked"] = new JsonArray(),
            ["parts"] = new JsonArray(),
            ["policies"] = new JsonObject(),
            ["recentEvents"] = new JsonArray(),
        };
    }

    // The plan as the state keeps it: the number of its checks as `criteria` and its questions as they are, without the plan's words. Axis plans no parts
    // and finds no change yet, and approved means the plan is past awaitingApproval.
    private static JsonObject? PlanDigest(AuthoringRequestToMove request)
    {
        if (request.Plan is null)
        {
            return request.State == "awaitingApproval"
                ? throw new ArgumentException("A request that waits for approval has a plan.", nameof(request))
                : null;
        }

        using var parsed = JsonDocument.Parse(request.Plan);
        if (parsed.RootElement.ValueKind != JsonValueKind.Object)
        {
            throw new ArgumentException("The plan is not a JSON object.", nameof(request));
        }

        var checks = parsed.RootElement.TryGetProperty("checks", out var criteria) && criteria.ValueKind == JsonValueKind.Array ? criteria.GetArrayLength() : 0;
        var questions = new JsonArray();
        if (parsed.RootElement.TryGetProperty("questions", out var asked) && asked.ValueKind == JsonValueKind.Array)
        {
            foreach (var question in asked.EnumerateArray())
            {
                questions.Add(new JsonObject
                {
                    ["question"] = question.GetProperty("question").GetString(),
                    ["options"] = new JsonArray(question.GetProperty("options").EnumerateArray().Select(option => (JsonNode?)JsonValue.Create(option.GetString())).ToArray()),
                    ["recommended"] = question.GetProperty("recommended").GetInt32(),
                });
            }
        }

        return new JsonObject
        {
            ["text"] = new JsonObject { ["name"] = "plan", ["ref"] = PlanRef },
            ["questions"] = questions,
            ["criteria"] = checks,
            ["tooLarge"] = false,
            ["parts"] = 0,
            ["noChange"] = false,
            ["protected"] = new JsonArray(),
            ["approved"] = request.State is not ("planning" or "awaitingApproval"),
            ["split"] = new JsonArray(),
        };
    }

    // Who the request waits for, with the reasons and the words the engine itself gives: a plan waits for answers or approval, and a passed change for
    // the author's accept, unless the request asked for auto-accept, which the engine decides.
    private static JsonObject? Attention(AuthoringRequestToMove request, JsonObject? plan) => request.State switch
    {
        "awaitingApproval" when plan!["questions"]!.AsArray().Count > 0 => Need("question", "The plan has questions for a person.", PlanRef),
        "awaitingApproval" => Need("approval", "The plan waits for its approval.", PlanRef),
        "ready" when !request.AutoAccept => Need("accept", "The change passed, and a person decides its accept.", null),
        _ => null,
    };

    private static JsonObject Need(string reason, string text, string? reference) => new() { ["reason"] = reason, ["text"] = text, ["ref"] = reference };
}
