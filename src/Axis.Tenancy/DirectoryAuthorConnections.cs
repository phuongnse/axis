using System.Security.Cryptography;
using Axis.Tenancy.Platform;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Axis.Tenancy;

/// <summary>
/// The AI connection of an author and the sealed value of the secret it names, read from the platform database in the <c>directory</c> source, see
/// <c>docs/reference/model-bindings.md#a-persons-own-key</c>. The server's wrap of the sealed value is removed here with the installation key, so what
/// <see cref="AuthorConnection.Sealed"/> holds is the browser's HPKE value, which only the agent host's key opens, see
/// <c>docs/reference/user-administration.md#a-persons-secrets-and-ai-connections</c>. Each read opens its own connection, so a connection or a secret that the
/// author changes or removes is seen at the next read. Each read that hands out a connection records <c>last_used_at</c> on it and on the secret it names, from the
/// database clock, see <c>docs/reference/model-bindings.md#a-persons-own-key</c>.
/// </summary>
public sealed class DirectoryAuthorConnections(string platformConnectionString, TenantSecretCipher cipher)
{
    /// <summary>
    /// The connection that runs the author's requests, or <see langword="null"/> when the author has no usable one. A connection is usable when it names no secret, or
    /// names a secret of the author that still exists, the rule of the server's send check. Of several, the connection whose provider is
    /// <paramref name="preferredProvider"/> comes first, then the most recently updated, then the lowest id.
    /// </summary>
    /// <exception cref="InvalidOperationException">
    /// The data key or the wrapped value does not decrypt. The message names the tenant and the field and never a value.
    /// </exception>
    public async Task<AuthorConnection?> ReadAsync(string tenantId, string userId, string preferredProvider, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrEmpty(tenantId);
        ArgumentException.ThrowIfNullOrEmpty(userId);
        ArgumentException.ThrowIfNullOrEmpty(preferredProvider);

        await using var platform = new PlatformDbContext(new DbContextOptionsBuilder<PlatformDbContext>().UseNpgsql(platformConnectionString).Options);
        var connection = await platform.PersonAiConnections.AsNoTracking()
            .Where(row => row.TenantId == tenantId
                && row.UserId == userId
                && (row.SecretName == null
                    || platform.PersonSecrets.Any(secret => secret.TenantId == tenantId && secret.UserId == userId && secret.Name == row.SecretName)))
            .OrderByDescending(row => row.Provider == preferredProvider)
            .ThenByDescending(row => row.UpdatedAt)
            .ThenBy(row => row.Id)
            .FirstOrDefaultAsync(cancellationToken);
        if (connection is null)
        {
            return null;
        }

        if (connection.SecretName is null)
        {
            await StampAsync(platform, connection.Id, null, tenantId, userId, cancellationToken);
            return new AuthorConnection(connection.Provider, connection.Endpoint, null, null);
        }

        var secret = await platform.PersonSecrets.AsNoTracking()
            .SingleOrDefaultAsync(row => row.TenantId == tenantId && row.UserId == userId && row.Name == connection.SecretName, cancellationToken);
        var stored = secret is null
            ? null
            : await platform.PersonSecretKeys.AsNoTracking().Where(row => row.Id == secret.DataKeyId).Select(row => row.Key).SingleOrDefaultAsync(cancellationToken);
        if (secret is null || stored is null)
        {
            // The secret was removed after the first read, or its data key is gone for good.
            return null;
        }

        byte[] sealedValue;
        var raw = Convert.FromBase64String(cipher.Decrypt(tenantId, TenantSecretFields.PersonSecretKey(secret.DataKeyId), stored).Reveal());
        try
        {
            sealedValue = TenantSecretCipher.FromKey(raw).DecryptBytes(tenantId, TenantSecretFields.PersonSecretValue(userId, secret.Name), secret.SealedValue);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(raw);
        }

        await StampAsync(platform, connection.Id, secret.Name, tenantId, userId, cancellationToken);
        return new AuthorConnection(connection.Provider, connection.Endpoint, secret.Name, sealedValue);
    }

    /// <summary>
    /// Records the use: <c>last_used_at</c> of the connection and, when it names one, of the secret. The platform role may update that column alone. The record never stops a
    /// request, so a database that refuses the write, for example one that has not yet applied the grant, leaves the time as it was.
    /// </summary>
    private static async Task StampAsync(PlatformDbContext platform, Guid connectionId, string? secretName, string tenantId, string userId, CancellationToken cancellationToken)
    {
        try
        {
            await platform.Database.ExecuteSqlAsync($"UPDATE platform.person_ai_connections SET last_used_at = now() WHERE id = {connectionId}", cancellationToken);
            if (secretName is not null)
            {
                await platform.Database.ExecuteSqlAsync(
                    $"UPDATE platform.person_secrets SET last_used_at = now() WHERE tenant_id = {tenantId} AND user_id = {userId} AND name = {secretName}",
                    cancellationToken);
            }
        }
        catch (PostgresException)
        {
            // The time is only a record of use, so a refused write is not a reason to refuse the request.
        }
    }
}

/// <summary>
/// An author's AI connection with the sealed value of its secret. <see cref="Sealed"/> is the browser's HPKE value, or <see langword="null"/> when the connection names no secret. It is a class and not a record, so
/// that no generated <c>ToString</c> prints the value.
/// </summary>
public sealed class AuthorConnection(string provider, string? endpoint, string? secretName, byte[]? sealedValue)
{
    /// <summary>One of the names of <see cref="AiProviders"/>.</summary>
    public string Provider { get; } = provider;

    public string? Endpoint { get; } = endpoint;

    public string? SecretName { get; } = secretName;

    public byte[]? Sealed { get; } = sealedValue;
}
