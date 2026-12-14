using System.Security.Cryptography;
using System.Text;
using Axis.Tenancy;
using Axis.Tenancy.Platform;

namespace Axis.Agent;

/// <summary>
/// The AI connection that runs an author's requests, with its key opened, see <c>docs/reference/model-bindings.md#a-persons-own-key</c>. <see cref="Key"/> is
/// <see langword="null"/> when the connection names no secret, which suits a local model that needs no key. It is a class and not a record, so that no generated
/// <c>ToString</c> prints the key. Never write it to a log.
/// </summary>
public sealed class AuthorKey(ModelBindingKind kind, string? endpoint, string? key)
{
    public ModelBindingKind Kind { get; } = kind;

    /// <summary>The connection's endpoint, or <see langword="null"/> for the provider's own API.</summary>
    public string? Endpoint { get; } = endpoint;

    public string? Key { get; } = key;
}

/// <summary>Reads an author's AI connection and opens its key, see <see cref="AuthorKey"/>. It is public so that a test can register a reader of its own.</summary>
public interface IAuthorKeys
{
    /// <summary>
    /// The connection of the author that fits <paramref name="preferred"/> best, with its key opened, or <see langword="null"/> when the author has no usable connection, or its
    /// secret does not open.
    /// </summary>
    Task<AuthorKey?> ReadAsync(string tenantId, string userId, ModelBindingKind preferred, CancellationToken cancellationToken);
}

/// <summary>
/// Opens the sealed secret of an author's connection with the agent host's key, in memory and for one call. The info is <c>axis person secret v1</c> and the associated data
/// <c>&lt;user id&gt;\0&lt;NAME&gt;</c>, see <c>docs/reference/user-administration.md#a-persons-secrets-and-ai-connections</c>. A secret that does not open is the same as no
/// connection: the answer is <see langword="null"/>, and nothing names a value.
/// </summary>
internal sealed class AuthorKeys(DirectoryAuthorConnections connections, AgentHostKey? hostKey) : IAuthorKeys
{
    private static readonly byte[] _info = "axis person secret v1"u8.ToArray();

    public async Task<AuthorKey?> ReadAsync(string tenantId, string userId, ModelBindingKind preferred, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrEmpty(tenantId);
        ArgumentException.ThrowIfNullOrEmpty(userId);

        AuthorConnection? connection;
        try
        {
            connection = await connections.ReadAsync(tenantId, userId, ProviderOf(preferred), cancellationToken);
        }
        catch (Exception exception) when (exception is CryptographicException or InvalidOperationException or FormatException)
        {
            // The wrap of the server does not open. The exception is not kept: its message names a tenant and a field.
            return null;
        }

        if (connection is null || KindOf(connection.Provider) is not { } kind)
        {
            return null;
        }

        if (connection.Sealed is null || connection.SecretName is null)
        {
            return new AuthorKey(kind, connection.Endpoint, null);
        }

        if (hostKey is null)
        {
            return null;
        }

        byte[] opened;
        try
        {
            opened = hostKey.Open(_info, Encoding.UTF8.GetBytes($"{userId}\0{connection.SecretName}"), connection.Sealed);
        }
        catch (CryptographicException)
        {
            return null;
        }

        try
        {
            return new AuthorKey(kind, connection.Endpoint, Encoding.UTF8.GetString(opened).Trim());
        }
        finally
        {
            CryptographicOperations.ZeroMemory(opened);
        }
    }

    private static ModelBindingKind? KindOf(string provider) => provider switch
    {
        AiProviders.Anthropic => ModelBindingKind.Anthropic,
        AiProviders.OpenAiCompatible => ModelBindingKind.OpenAiCompatible,
        _ => null,
    };

    private static string ProviderOf(ModelBindingKind kind) => kind == ModelBindingKind.Anthropic ? AiProviders.Anthropic : AiProviders.OpenAiCompatible;
}
