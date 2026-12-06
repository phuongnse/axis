using System.Text.Json;
using System.Text.Json.Nodes;

namespace Axis.Agent.Engine;

/// <summary>
/// The agent host's client for NexKit's engine, protocol 1.1: the four calls <c>describe</c>, <c>step</c>, <c>prompt</c> and
/// <c>sweep</c>, see <c>docs/reference/authoring-request-engine.md#the-calls</c>. Requests and answers stay JSON objects. The client checks only
/// the protocol's major version and the two fields that protocol 1.1 added, <c>stated</c> in <c>partEnded</c> and <c>upToDate</c> in
/// <c>runAgent</c>'s result, which the agent host never sends. An engine error, a refused call or an answer of another major
/// version is an <see cref="EngineCallException"/> that names the call and never quotes the answer.
/// </summary>
public sealed class EngineClient(IEngineTransport transport)
{
    /// <summary>The major version of the protocol that this client speaks.</summary>
    public const int ProtocolMajor = 1;

    /// <summary>Asks which protocol the engine speaks. The answer holds <c>protocol</c> with its <c>major</c> and <c>minor</c>, the engine's version and its calls.</summary>
    public Task<JsonObject> DescribeAsync(CancellationToken cancellationToken) => SendAsync("describe", new JsonObject(), cancellationToken);

    /// <summary>Sends a state and an event, and gets the new state and the actions to carry out.</summary>
    /// <exception cref="EngineCallException">The event is <c>partEnded</c> with <c>stated</c>, or <c>actionFinished</c> with a result that holds <c>upToDate</c>, or the call failed.</exception>
    public Task<JsonObject> StepAsync(JsonObject request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        RefuseNewFields(request);
        return SendAsync("step", request, cancellationToken);
    }

    /// <summary>Gets the text of a stage's prompt.</summary>
    public Task<JsonObject> PromptAsync(JsonObject request, CancellationToken cancellationToken) => SendAsync("prompt", request, cancellationToken);

    /// <summary>Gets which requests start and which wait.</summary>
    public Task<JsonObject> SweepAsync(JsonObject request, CancellationToken cancellationToken) => SendAsync("sweep", request, cancellationToken);

    private async Task<JsonObject> SendAsync(string call, JsonObject request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        // A copy, so the caller's request is not changed. Both forms carry the same two fields.
        var sent = (JsonObject)request.DeepClone();
        sent["protocol"] = ProtocolMajor;
        sent["call"] = call;
        var text = await transport.SendAsync(call, sent.ToJsonString(), cancellationToken);

        JsonObject answer;
        try
        {
            answer = JsonNode.Parse(text) as JsonObject ?? throw EngineCallException.Failed(call, "the answer is not a JSON object");
        }
        catch (JsonException)
        {
            throw EngineCallException.Failed(call, "the answer is not JSON");
        }

        if (answer.ContainsKey("error"))
        {
            throw EngineCallException.Failed(call, "the engine answered an error");
        }

        CheckVersion(call, answer);
        return answer;
    }

    // `describe` answers {"major", "minor"}, the other calls the major version as a number.
    private static void CheckVersion(string call, JsonObject answer)
    {
        var protocol = answer["protocol"];
        var major = protocol switch
        {
            JsonValue value when value.TryGetValue<int>(out var number) => number,
            JsonObject version when version["major"] is JsonValue value && value.TryGetValue<int>(out var number) => number,
            _ => (int?)null,
        };
        if (major is null)
        {
            throw EngineCallException.Failed(call, "the answer names no protocol version");
        }

        if (major != ProtocolMajor)
        {
            throw new EngineCallException(call, $"The engine's '{call}' call answered protocol {major}, not {ProtocolMajor}.x.");
        }
    }

    // Protocol 1.0 lacks both fields: an engine that does not know them refuses the request, and the agent host sends neither.
    private static void RefuseNewFields(JsonObject request)
    {
        if (request["event"] is not JsonObject @event)
        {
            return;
        }

        var kind = @event["kind"] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
        if (kind == "partEnded" && @event.ContainsKey("stated"))
        {
            throw new EngineCallException("step", "The engine's 'step' call holds 'stated' in 'partEnded', which the agent host never sends.");
        }

        // Only the result of runAgent has the field.
        if (kind == "actionFinished" && @event["result"] is JsonObject result && result.ContainsKey("upToDate"))
        {
            throw new EngineCallException("step", "The engine's 'step' call holds 'upToDate' in a 'runAgent' result, which the agent host never sends.");
        }
    }
}
