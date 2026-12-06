using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Data.Engine;

namespace Axis.Integration.Tests;

/// <summary>
/// Engine state documents for the tests of the agent host's engine turn, stepped on NexKit's real engine with the events of protocol 1.1 and Axis's policies, so a
/// test never writes a document by hand. The events take the request's id as the engine's <c>item</c>, as the host's own do.
/// </summary>
internal static class EngineTestDocuments
{
    // The result of an implement session that finished, in the shape the suite gives it.
    private const string Implemented = """
        {
          "changeVersion": null, "error": null, "limit": null, "noResult": false, "seconds": null, "session": null, "timedOut": false, "tokens": null, "transient": false,
          "output": {
            "blocker": "", "changes": ["Added a field."], "checks_run": [], "no_change": "", "outside_plan": [], "protected": [], "questions": [],
            "reviewer_notes": [], "status": "done", "summary": "Added a field.", "testing": "Not tested."
          }
        }
        """;

    // An implement session that the model's provider refused for a moment: the engine asks for a wait of 15 minutes and then the session again.
    private const string Overloaded = """
        {
          "changeVersion": null, "error": "Overloaded.", "limit": null, "noResult": false, "output": null, "seconds": null, "session": null, "timedOut": false,
          "tokens": null, "transient": true
        }
        """;

    /// <summary>The engine's client over HTTP.</summary>
    public static EngineClient Client(HttpClient http, Uri address) => new(new EngineHttpTransport(http, address));

    /// <summary>The policies the agent host sends with each <c>step</c> of a request that the author alone accepts.</summary>
    public static JsonObject Policies() =>
        EnginePolicies.Step(new EngineSettings(AiSettings.DefaultEngineUrl, AiSettings.DefaultFixRounds, AiSettings.DefaultRequestTokenBudget, AiSettings.DefaultRequestTimeout), false, false);

    /// <summary>The document of a request that waits for the end of a wait action of 15 minutes after <paramref name="at"/>: sent, approved, and its implement session refused as transient.</summary>
    public static async Task<JsonObject> WaitingAsync(EngineClient client, Guid id, DateTimeOffset at, CancellationToken cancellationToken)
    {
        var started = await StartedAsync(client, id, at, cancellationToken);
        return await StepAsync(client, started, Finished(id, "a2.1", JsonNode.Parse(Overloaded)!.AsObject(), at), cancellationToken);
    }

    /// <summary>The document of a request whose implement session finished, so the engine asks for the <c>publish</c> action.</summary>
    public static async Task<JsonObject> ImplementedAsync(EngineClient client, Guid id, DateTimeOffset at, CancellationToken cancellationToken)
    {
        var started = await StartedAsync(client, id, at, cancellationToken);
        return await StepAsync(client, started, Finished(id, "a2.1", JsonNode.Parse(Implemented)!.AsObject(), at), cancellationToken);
    }

    /// <summary>The document after the engine's answer to <paramref name="event"/>.</summary>
    public static async Task<JsonObject> StepAsync(EngineClient client, JsonObject? state, JsonObject @event, CancellationToken cancellationToken)
    {
        var answer = await client.StepAsync(new JsonObject { ["state"] = state?.DeepClone(), ["event"] = @event, ["policies"] = Policies() }, cancellationToken);
        return (JsonObject)answer["state"]!;
    }

    /// <summary>
    /// The document of a request that was just sent: the engine's answer to <c>created</c>, in <c>new</c> with a wait to start. Nothing is pending, so no turn has an
    /// action to carry out until the request starts, see <see cref="StartedForPlanAsync"/>.
    /// </summary>
    public static async Task<JsonObject> CreatedAsync(EngineClient client, Guid id, DateTimeOffset at, CancellationToken cancellationToken)
    {
        var created = EngineEvents.Envelope("created", "created-" + id.ToString("D"), id, at);
        created["actors"] = new JsonObject { ["plan"] = "engine", ["change"] = "engine", ["review"] = "engine" };
        created["change"] = null;
        created["itemKind"] = "change";
        created["plan"] = null;
        created["text"] = new JsonObject { ["name"] = "body", ["ref"] = id.ToString("D") };
        created["title"] = "A work item";
        return await StepAsync(client, null, created, cancellationToken);
    }

    /// <summary>
    /// The document of a sent request after the engine's own <c>start</c>, as NexKit's sweep starts an item that waits to start, with no person: the engine asks for the
    /// plan session.
    /// </summary>
    public static async Task<JsonObject> StartedForPlanAsync(EngineClient client, JsonObject created, Guid id, DateTimeOffset at, CancellationToken cancellationToken)
    {
        var start = EngineEvents.Envelope("requested", "start-" + id.ToString("D"), id, at);
        start["what"] = "start";
        start["by"] = null;
        start["note"] = "";
        start["plan"] = null;
        return await StepAsync(client, created, start, cancellationToken);
    }

    // A request that was sent and approved: the engine asks for the implement session, a2.1.
    private static async Task<JsonObject> StartedAsync(EngineClient client, Guid id, DateTimeOffset at, CancellationToken cancellationToken)
    {
        var sent = await CreatedAsync(client, id, at, cancellationToken);

        var go = EngineEvents.Envelope("requested", "go-" + id.ToString("D"), id, at);
        go["what"] = "go";
        go["by"] = new JsonObject { ["id"] = "author-1", ["role"] = "decides" };
        go["note"] = "";
        go["plan"] = null;
        return await StepAsync(client, sent, go, cancellationToken);
    }

    private static JsonObject Finished(Guid id, string action, JsonObject result, DateTimeOffset at) =>
        EngineEvents.ActionFinished(id, new JsonObject { ["id"] = action, ["changeVersion"] = null }, result, at);
}
