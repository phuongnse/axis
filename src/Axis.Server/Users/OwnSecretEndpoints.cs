using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Axis.Core.Tenancy;
using Axis.Data.Audit;
using Axis.Data.Storage;
using Axis.Hosting.Problems;
using Axis.Server.Authentication;
using Axis.Server.CellApi;
using Axis.Server.Http;
using Axis.Server.Tenancy;
using Axis.Tenancy;
using Axis.Tenancy.Platform;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Axis.Server.Users;

/// <summary>
/// A person's own secrets, see <c>docs/reference/user-administration.md#a-persons-secrets-and-ai-connections</c> and D149. The routes
/// check, in order, a session (<c>401</c>) and a tenant with a directory row that is not a preview tenant (<c>404</c>), then the name
/// and the body (<c>400</c>). A service account's bearer token has no right here.
/// <para>
/// The browser seals each value with HPKE for the agent host, and this server never opens it. It wraps the sealed value once more with a
/// data key of its own for the secret, with AES-256-GCM, see <c>docs/reference/storage.md#secrets-in-the-platform-database</c>. The data key
/// is stored in <c>platform.person_secret_keys</c>, encrypted by the installation key. A replace makes a new data key and deletes the old
/// key row, and a remove deletes the secret and its key row, so the old key is gone for good.
/// </para>
/// <para>
/// Each write stores its rows over the schema role in one platform transaction and, before that transaction commits, writes a tenant audit
/// record that holds the name and never the value. A failure can leave a record without a change but never a change without a record.
/// </para>
/// </summary>
internal static partial class OwnSecretEndpoints
{
    /// <summary>The shortest sealed value: the 65-byte encapsulated key, the 16-byte tag and at least one byte of the value.</summary>
    private const int MinSealedLength = 82;

    /// <summary>The longest sealed value the server accepts.</summary>
    private const int MaxSealedLength = 8192;

    /// <summary>The first byte of an uncompressed P-256 point, with which the encapsulated key and so every sealed value starts.</summary>
    private const byte UncompressedPoint = 0x04;

    public static void MapOwnSecretEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/me/secrets", ListAsync);
        endpoints.MapPost("/api/me/secrets", AddAsync);
        endpoints.MapPut("/api/me/secrets/{name}", ChangeAsync);
        endpoints.MapDelete("/api/me/secrets/{name}", RemoveAsync);
    }

    private static async Task<IResult> ListAsync(HttpContext httpContext, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        var (opening, refusal) = await OpenAsync(httpContext);
        if (opening is not { } open)
        {
            return refusal!;
        }

        await using var platform = CellEndpoints.Open(dataSource);
        if (!await HasDirectoryRowAsync(platform, open.TenantId, cancellationToken))
        {
            return NoTenant();
        }

        var rows = await platform.PersonSecrets.AsNoTracking()
            .Where(secret => secret.TenantId == open.TenantId && secret.UserId == open.UserId)
            .Select(secret => new OwnSecretItem(secret.Name, secret.UpdatedAt, secret.LastUsedAt))
            .ToListAsync(cancellationToken);
        rows.Sort((left, right) => string.CompareOrdinal(left.Name, right.Name));
        return Results.Ok(new OwnSecretsResponse(rows));
    }

    private static async Task<IResult> AddAsync(
        HttpContext httpContext,
        CellPlatformWriter writer,
        TenantSecretCipher cipher,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        var (opening, refusal) = await OpenAsync(httpContext);
        if (opening is not { } open)
        {
            return refusal!;
        }

        var body = await ReadBodyAsync(httpContext, cancellationToken);
        if (ReadName(body?.Name) is not { } name)
        {
            return BadName();
        }

        if (ReadSealed(body?.SealedValue) is not { } sealedValue)
        {
            return BadSealedValue();
        }

        await using var platform = writer.Open();
        await using var transaction = await platform.Database.BeginTransactionAsync(cancellationToken);
        if (!await HasDirectoryRowAsync(platform, open.TenantId, cancellationToken))
        {
            return NoTenant();
        }

        platform.PersonSecretKeys.Add(NewKey(open, cipher, sealedValue, name, out var keyId, out var wrapped));
        platform.PersonSecrets.Add(new PersonSecretRow
        {
            TenantId = open.TenantId,
            UserId = open.UserId,
            Name = name,
            SealedValue = wrapped,
            DataKeyId = keyId,
            UpdatedAt = clock.GetUtcNow(),
        });
        try
        {
            await platform.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException exception) when (exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation, ConstraintName: "pk_person_secrets" })
        {
            return ProblemAnswer.Of(ProblemTypes.ValueNotUnique, "The person already has a secret with this name.");
        }

        await AuditAsync(httpContext, open, AuditActions.SecretAdded, name, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.Created($"/api/me/secrets/{name}", null);
    }

    private static async Task<IResult> ChangeAsync(
        string name,
        HttpContext httpContext,
        CellPlatformWriter writer,
        TenantSecretCipher cipher,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        var (opening, refusal) = await OpenAsync(httpContext);
        if (opening is not { } open)
        {
            return refusal!;
        }

        if (ReadName(name) is not { } upper)
        {
            return BadName();
        }

        var body = await ReadBodyAsync(httpContext, cancellationToken);
        if (ReadSealed(body?.SealedValue) is not { } sealedValue)
        {
            return BadSealedValue();
        }

        await using var platform = writer.Open();
        await using var transaction = await platform.Database.BeginTransactionAsync(cancellationToken);
        if (!await HasDirectoryRowAsync(platform, open.TenantId, cancellationToken))
        {
            return NoTenant();
        }

        var secret = await FindAsync(platform, open, upper, cancellationToken);
        if (secret is null)
        {
            return NoSecret();
        }

        var oldKeyId = secret.DataKeyId;
        platform.PersonSecretKeys.Add(NewKey(open, cipher, sealedValue, upper, out var keyId, out var wrapped));
        secret.DataKeyId = keyId;
        secret.SealedValue = wrapped;
        secret.UpdatedAt = clock.GetUtcNow();
        await platform.SaveChangesAsync(cancellationToken);

        // The old key goes after the secret points at the new one, and with it the old wrapped value can no longer be opened.
        platform.PersonSecretKeys.Remove(new PersonSecretKeyRow { Id = oldKeyId });
        await platform.SaveChangesAsync(cancellationToken);

        await AuditAsync(httpContext, open, AuditActions.SecretChanged, upper, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.NoContent();
    }

    private static async Task<IResult> RemoveAsync(
        string name,
        HttpContext httpContext,
        CellPlatformWriter writer,
        CancellationToken cancellationToken)
    {
        var (opening, refusal) = await OpenAsync(httpContext);
        if (opening is not { } open)
        {
            return refusal!;
        }

        if (ReadName(name) is not { } upper)
        {
            return BadName();
        }

        await using var platform = writer.Open();
        await using var transaction = await platform.Database.BeginTransactionAsync(cancellationToken);
        if (!await HasDirectoryRowAsync(platform, open.TenantId, cancellationToken))
        {
            return NoTenant();
        }

        var secret = await FindAsync(platform, open, upper, cancellationToken);
        if (secret is null)
        {
            return NoSecret();
        }

        platform.PersonSecrets.Remove(secret);
        platform.PersonSecretKeys.Remove(new PersonSecretKeyRow { Id = secret.DataKeyId });
        await platform.SaveChangesAsync(cancellationToken);

        await AuditAsync(httpContext, open, AuditActions.SecretRemoved, upper, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.NoContent();
    }

    // The secrets refer to the directory row, which a tenant under the configuration source may not have, and a preview tenant keeps none.
    private static Task<bool> HasDirectoryRowAsync(PlatformDbContext platform, string tenantId, CancellationToken cancellationToken) =>
        platform.Tenants.AsNoTracking().AnyAsync(row => row.Id == tenantId && row.PreviewOf == null, cancellationToken);

    // The row is locked until the transaction ends, so two changes of one secret run one after the other.
    private static Task<PersonSecretRow?> FindAsync(PlatformDbContext platform, Opening open, string name, CancellationToken cancellationToken) =>
        platform.PersonSecrets
            .FromSqlInterpolated($"SELECT * FROM platform.person_secrets WHERE tenant_id = {open.TenantId} AND user_id = {open.UserId} AND name = {name} FOR UPDATE")
            .SingleOrDefaultAsync(cancellationToken);

    // Makes the secret's data key: 32 random bytes, kept encrypted by the installation key and bound to the tenant and the key id. The
    // wrapped value is the sealed value under that key, bound to the tenant, the person and the name.
    private static PersonSecretKeyRow NewKey(Opening open, TenantSecretCipher cipher, byte[] sealedValue, string name, out Guid keyId, out byte[] wrapped)
    {
        keyId = Guid.CreateVersion7();
        var raw = RandomNumberGenerator.GetBytes(TenantSecretCipher.KeySize);
        try
        {
            wrapped = TenantSecretCipher.FromKey(raw)
                .EncryptBytes(open.TenantId, TenantSecretFields.PersonSecretValue(open.UserId, name), sealedValue);
            return new PersonSecretKeyRow
            {
                Id = keyId,
                Key = cipher.Encrypt(open.TenantId, TenantSecretFields.PersonSecretKey(keyId), Convert.ToBase64String(raw)),
            };
        }
        finally
        {
            CryptographicOperations.ZeroMemory(raw);
        }
    }

    // The record goes into the tenant's database and commits before the platform transaction does. It holds the name and never the value.
    private static async Task AuditAsync(HttpContext httpContext, Opening open, string action, string name, CancellationToken cancellationToken)
    {
        var connection = await httpContext.RequestServices.GetRequiredService<TenantDatabase>().GetConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        await AuditRecords.AppendAsync(
            transaction,
            new AuditEntry(open.UserId, action, null, null, null, null, new JsonObject { ["name"] = name }),
            cancellationToken);
        await transaction.CommitAsync(cancellationToken);
    }

    private static async Task<OwnSecretRequest?> ReadBodyAsync(HttpContext httpContext, CancellationToken cancellationToken)
    {
        if (!httpContext.Request.HasJsonContentType())
        {
            return null;
        }

        try
        {
            return await httpContext.Request.ReadFromJsonAsync<OwnSecretRequest>(cancellationToken);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>The name in upper case, or <see langword="null"/> when it does not match the pattern.</summary>
    private static string? ReadName(string? name) => name is not null && NamePattern().IsMatch(name) ? name.ToUpperInvariant() : null;

    /// <summary>
    /// The decoded value, or <see langword="null"/> when it is not base64url without padding, is not 82 to 8192 bytes long or does not
    /// start with <c>0x04</c>. The server cannot open the value, so this shape check is the only check it makes.
    /// </summary>
    private static byte[]? ReadSealed(string? sealedValue)
    {
        if (sealedValue is null || sealedValue.Contains('='))
        {
            return null;
        }

        byte[] bytes;
        try
        {
            bytes = Base64Url.DecodeFromChars(sealedValue);
        }
        catch (FormatException)
        {
            return null;
        }

        return bytes.Length is >= MinSealedLength and <= MaxSealedLength && bytes[0] == UncompressedPoint ? bytes : null;
    }

    [GeneratedRegex("^[A-Za-z][A-Za-z0-9_]*$", RegexOptions.CultureInvariant)]
    private static partial Regex NamePattern();

    private static IResult BadName() =>
        ProblemAnswer.Of(ProblemTypes.InvalidRequest, "A secret's name starts with a letter and has only letters, digits and underscores.");

    private static IResult BadSealedValue() =>
        ProblemAnswer.Of(ProblemTypes.InvalidRequest, "The request needs a sealed value in base64url without padding, 82 to 8192 bytes long.");

    private static IResult NoTenant() =>
        ProblemAnswer.Of(ProblemTypes.NotFound, "This tenant keeps no secrets.");

    private static IResult NoSecret() =>
        ProblemAnswer.Of(ProblemTypes.NotFound, "The person has no secret with this name.");

    // A signed-in user from the session only, because a service account's bearer token has no right here (401), and a tenant that is
    // not a preview tenant (404). The directory row is checked over the platform database by each route.
    private static async Task<(Opening? Opening, IResult? Refusal)> OpenAsync(HttpContext httpContext)
    {
        var services = httpContext.RequestServices;
        var authenticated = await httpContext.AuthenticateAsync(Session.Scheme);
        if (!authenticated.Succeeded || Session.Read(authenticated.Principal) is not { } caller)
        {
            return (null, Grants.SignInRequired());
        }

        if (services.GetRequiredService<ITenantContextAccessor>().Current is not { } tenant
            || services.GetRequiredService<ITenantCatalog>().Find(tenant.TenantId) is not { PreviewOf: null })
        {
            return (null, NoTenant());
        }

        return (new Opening(tenant.TenantId, caller.Id), null);
    }

    private sealed record Opening(string TenantId, string UserId);
}

/// <summary>The body of <c>POST /api/me/secrets</c> and, with the name left out, of <c>PUT /api/me/secrets/{name}</c>.</summary>
internal sealed record OwnSecretRequest(string? Name, string? SealedValue);

/// <summary>One secret in the answer of <c>GET /api/me/secrets</c>. It holds no part of the value.</summary>
internal sealed record OwnSecretItem(string Name, DateTimeOffset UpdatedAt, DateTimeOffset? LastUsedAt);

/// <summary>The answer of <c>GET /api/me/secrets</c>, sorted by name.</summary>
internal sealed record OwnSecretsResponse(IReadOnlyList<OwnSecretItem> Secrets);
