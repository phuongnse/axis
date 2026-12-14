using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Agent.Models;

namespace Axis.Agent;

/// <summary>How a <see cref="ModelLoop"/> ended.</summary>
internal enum ModelLoopEnd
{
    /// <summary>The model ended its turn.</summary>
    EndTurn,

    /// <summary>An answer stopped at the output limit, or for a reason the loop does not know.</summary>
    CutOff,

    /// <summary>The model did not end its turn within the calls it was allowed.</summary>
    OutOfCalls,

    /// <summary>The step took what it needed from a tool call and asked the loop to stop.</summary>
    Finished,
}

/// <summary>What a <see cref="ModelLoop"/> leaves: how it ended, the last answer and every message as JSON.</summary>
internal sealed record ModelLoopResult(ModelLoopEnd End, ModelAnswer? Last, string Messages);

/// <summary>
/// The one loop of model calls that the engine's model sessions share, see <c>docs/reference/authoring-requests.md#states</c> and
/// <c>docs/reference/authoring-requests.md#budgets</c>. A session offers the model some tools of the MCP server, and the loop calls the model up to a bound,
/// answers each tool call through the session's policy and adds the tokens of every call to the request. It makes no call that the request's token budget cannot hold.
/// </summary>
internal static class ModelLoop
{
    /// <summary>Runs the model until it ends its turn, is cut off, has made <paramref name="maxCalls"/> calls, or the step says it is finished.</summary>
    /// <param name="answer">The step's answer to one tool call. A tool error is a result with <see cref="ModelToolResult.IsError"/>.</param>
    /// <param name="finished">Asked after the answers to a turn's tool calls. When it says <see langword="true"/> the loop stops with <see cref="ModelLoopEnd.Finished"/> and makes no further call.</param>
    /// <param name="sessionTokenBudget">The tokens this run alone may use, with the same estimate as the request's budget, or <see langword="null"/> for none, see <c>docs/reference/model-bindings.md#the-runner</c>.</param>
    /// <param name="maxOutputTokens">The binding's output limit, which the estimate before each call counts as the call's output.</param>
    /// <exception cref="AuthoringClaimLostException">The host no longer holds the claim.</exception>
    /// <exception cref="AuthoringOverBudgetException">
    /// The tokens used so far, the last call's input in this step and <paramref name="maxOutputTokens"/> together pass the request's token budget or the run's <paramref name="sessionTokenBudget"/>,
    /// see <c>docs/reference/authoring-requests.md#budgets</c>. The loop makes no further call.
    /// </exception>
    internal static async Task<ModelLoopResult> RunAsync(
        IModelAdapter model,
        AuthoringStepContext context,
        string system,
        string firstMessage,
        IReadOnlyList<ModelTool> tools,
        int maxCalls,
        int maxOutputTokens,
        Func<ModelToolCall, CancellationToken, Task<ModelToolResult>> answer,
        CancellationToken cancellationToken,
        Func<bool>? finished = null,
        long? sessionTokenBudget = null)
    {
        long sessionTokens = 0;
        var messages = new List<ModelMessage> { new(ModelRole.User, [new ModelText(firstMessage)]) };
        ModelAnswer? last = null;
        for (var call = 0; call < maxCalls; call++)
        {
            var estimate = context.Tokens + (last?.Tokens.Input ?? 0) + maxOutputTokens;
            if (estimate > context.TokenBudget || (sessionTokenBudget is { } budget && sessionTokens + (last?.Tokens.Input ?? 0) + maxOutputTokens > budget))
            {
                throw new AuthoringOverBudgetException();
            }

            last = await model.CallAsync(new ModelCall(system, [.. messages], tools), cancellationToken);
            sessionTokens += (long)last.Tokens.Input + last.Tokens.Output;
            await context.AddTokensAsync((long)last.Tokens.Input + last.Tokens.Output, cancellationToken);
            messages.Add(new ModelMessage(ModelRole.Assistant, last.Content));
            switch (last.StopReason)
            {
                case ModelStopReason.ToolUse:
                    var results = new List<ModelContent>();
                    foreach (var toolCall in last.Content.OfType<ModelToolCall>())
                    {
                        results.Add(await answer(toolCall, cancellationToken));
                    }

                    // A model that says it uses a tool and names none gets an empty turn, and the call counts against the bound.
                    messages.Add(new ModelMessage(ModelRole.User, results.Count > 0 ? results : [new ModelText("No tool was called.")]));
                    if (finished?.Invoke() == true)
                    {
                        return new ModelLoopResult(ModelLoopEnd.Finished, last, MessagesJson(messages));
                    }

                    break;
                case ModelStopReason.EndTurn:
                    return new ModelLoopResult(ModelLoopEnd.EndTurn, last, MessagesJson(messages));
                default:
                    return new ModelLoopResult(ModelLoopEnd.CutOff, last, MessagesJson(messages));
            }
        }

        return new ModelLoopResult(ModelLoopEnd.OutOfCalls, last, MessagesJson(messages));
    }

    /// <summary>The tools of the MCP server whose names are in <paramref name="names"/>, as the model is offered them.</summary>
    internal static async Task<IReadOnlyList<ModelTool>> ListToolsAsync(AuthoringStepContext context, IReadOnlySet<string> names, CancellationToken cancellationToken) =>
        [.. (await context.Mcp.ListToolsAsync(cancellationToken))
            .OfType<JsonObject>()
            .Where(tool => tool["name"]?.GetValue<string>() is { } name && names.Contains(name))
            .Select(tool => new ModelTool(
                tool["name"]!.GetValue<string>(),
                tool["description"]?.GetValue<string>() ?? "",
                JsonSerializer.SerializeToElement(tool["inputSchema"])))];

    // The request stores the application's id, and the tools take its name, so the step finds the name in the author's list of applications,
    // read from every page, see docs/reference/authoring-requests.md#the-agent-host.
    internal static async Task<string?> FindApplicationNameAsync(AuthoringStepContext context, CancellationToken cancellationToken)
    {
        var listed = await context.Mcp.ReadToolAsync("list_applications", null, cancellationToken);
        if (listed.IsError || listed.StructuredContent?["items"] is not JsonArray items)
        {
            return null;
        }

        foreach (var item in items.OfType<JsonObject>())
        {
            if (item["id"] is JsonValue id && id.TryGetValue<string>(out var text)
                && Guid.TryParse(text, out var applicationId) && applicationId == context.Request.ApplicationId
                && item["name"] is JsonValue name && name.TryGetValue<string>(out var applicationName))
            {
                return applicationName;
            }
        }

        return null;
    }

    /// <summary>
    /// Checks the input of a tool call: it is an object or absent, and an <c>application</c> field names <paramref name="application"/>, ignoring letter case,
    /// as the server matches it. It answers the arguments, or the error the model gets.
    /// </summary>
    internal static (JsonObject? Arguments, string? Error) CheckInput(ModelToolCall call, string application)
    {
        if (call.Input.ValueKind is not (JsonValueKind.Object or JsonValueKind.Undefined or JsonValueKind.Null))
        {
            return (null, "The input of a tool must be an object.");
        }

        var arguments = call.Input.ValueKind == JsonValueKind.Object ? JsonObject.Create(call.Input) : null;
        if (arguments is not null
            && arguments.TryGetPropertyValue("application", out var named)
            && !(named is JsonValue value && value.TryGetValue<string>(out var text) && string.Equals(text, application, StringComparison.OrdinalIgnoreCase)))
        {
            return (null, $"The tool may name only the application '{application}'.");
        }

        return (arguments, null);
    }

    // ModelContent has no type discriminator, so the messages are written by hand.
    private static string MessagesJson(IReadOnlyList<ModelMessage> messages) =>
        new JsonArray([.. messages.Select(message => (JsonNode)new JsonObject
        {
            ["role"] = message.Role == ModelRole.User ? "user" : "assistant",
            ["content"] = new JsonArray([.. message.Content.Select(Part)]),
        })]).ToJsonString();

    private static JsonNode Part(ModelContent content) => content switch
    {
        ModelText text => new JsonObject { ["type"] = "text", ["text"] = text.Text },
        ModelToolCall call => new JsonObject { ["type"] = "toolCall", ["id"] = call.Id, ["name"] = call.Name, ["input"] = call.Input.ValueKind == JsonValueKind.Undefined ? null : JsonNode.Parse(call.Input.GetRawText()) },
        ModelToolResult result => new JsonObject { ["type"] = "toolResult", ["callId"] = result.CallId, ["content"] = result.Content, ["isError"] = result.IsError },
        _ => throw new ArgumentOutOfRangeException(nameof(content), content, null),
    };
}
