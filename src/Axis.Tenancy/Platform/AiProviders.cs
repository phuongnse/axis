namespace Axis.Tenancy.Platform;

/// <summary>
/// The provider names of an AI connection and of a model binding's <c>Kind</c> setting, which <c>ModelBindingKind</c> in <c>Axis.Agent</c>
/// stands for, see <c>docs/reference/model-bindings.md#bindings</c> and <c>docs/reference/user-administration.md#a-persons-secrets-and-ai-connections</c>.
/// </summary>
public static class AiProviders
{
    /// <summary>The Anthropic Messages API.</summary>
    public const string Anthropic = "anthropic";

    /// <summary>An API in the format of OpenAI's chat completions.</summary>
    public const string OpenAiCompatible = "openai-compatible";

    /// <summary>Whether the value is one of the two provider names, written exactly as here.</summary>
    public static bool IsKnown(string? value) => value is Anthropic or OpenAiCompatible;
}
