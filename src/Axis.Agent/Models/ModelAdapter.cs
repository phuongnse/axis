using System.Text.Json;

namespace Axis.Agent.Models;

/// <summary>
/// Calls the model of a binding. The request loop talks to this interface and does not know which provider is behind it,
/// see <c>docs/reference/model-bindings.md#bindings</c>.
/// </summary>
public interface IModelAdapter
{
    /// <summary>Sends one call and returns the model's answer.</summary>
    /// <exception cref="ModelCallException">The provider answered with an error, or could not be reached. The message never holds the key.</exception>
    Task<ModelAnswer> CallAsync(ModelCall request, CancellationToken cancellationToken);
}

/// <summary>One call: the system text, the conversation so far, the tools the model may use and an output limit.</summary>
/// <param name="MaxOutputTokens">The largest output of this call, or <see langword="null"/> for the binding's limit. The binding's limit is never exceeded.</param>
public sealed record ModelCall(string System, IReadOnlyList<ModelMessage> Messages, IReadOnlyList<ModelTool> Tools, int? MaxOutputTokens = null);

public enum ModelRole
{
    User,
    Assistant,
}

public sealed record ModelMessage(ModelRole Role, IReadOnlyList<ModelContent> Content);

public abstract record ModelContent;

public sealed record ModelText(string Text) : ModelContent;

public sealed record ModelToolCall(string Id, string Name, JsonElement Input) : ModelContent;

public sealed record ModelToolResult(string CallId, string Content, bool IsError) : ModelContent;

public sealed record ModelTool(string Name, string Description, JsonElement InputSchema);

public enum ModelStopReason
{
    EndTurn,
    ToolUse,
    MaxTokens,
}

/// <summary>The tokens of one call, as the provider counts them. <paramref name="Input"/> is the whole input, the <paramref name="Cached"/> tokens included.</summary>
public sealed record ModelTokens(int Input, int Output, int Cached = 0);

public sealed record ModelAnswer(IReadOnlyList<ModelContent> Content, ModelStopReason StopReason, ModelTokens Tokens);

/// <summary>
/// A model call failed. The message names the binding and, for a provider's error, the status code, and never a key, a body or a header.
/// <see cref="RateLimitReset"/> is set when the provider still answered a rate limit after the last try, and <see cref="Transient"/> when a later turn could get past
/// the failure, see <c>docs/reference/model-bindings.md#the-runner</c>. <see cref="Refused"/> is set when the provider answered 401 or 403.
/// </summary>
public sealed class ModelCallException(string message, DateTimeOffset? rateLimitReset = null, bool transient = false, bool refused = false) : Exception(message)
{
    /// <summary>When the provider's rate limit ends, or <see langword="null"/> when the failure was no rate limit.</summary>
    public DateTimeOffset? RateLimitReset { get; } = rateLimitReset;

    /// <summary>Whether the provider could not be reached or answered a server error, so that a later try could work.</summary>
    public bool Transient { get; } = transient;

    /// <summary>Whether the provider answered 401 or 403, which on the author's own key is a refused key, see <c>docs/reference/model-bindings.md#the-runner</c>.</summary>
    public bool Refused { get; } = refused;
}
