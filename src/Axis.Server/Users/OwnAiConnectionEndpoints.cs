using Axis.Hosting.Problems;
using Axis.Server.CellApi;
using Axis.Tenancy.Platform;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Axis.Server.Users;

/// <summary>
/// A person's own AI connections, see <c>docs/reference/user-administration.md#a-persons-secrets-and-ai-connections</c>. The routes check,
/// in order, a session (<c>401</c>) and a tenant with a directory row that is not a preview tenant (<c>404</c>), then the connection's id
/// (<c>404</c>) and the body (<c>400</c>), and answer <c>409</c> when the person has a connection of that name already. A service account's
/// bearer token has no right here. The routes share their checks with <see cref="OwnSecretEndpoints"/> through <see cref="OwnRows"/>.
/// <para>
/// A connection holds no secret value. It names a secret of the person, in upper case, and need not name one that exists, because removing a
/// secret is never blocked and a connection can already point at a removed one. Removing a connection never touches the secret.
/// </para>
/// </summary>
internal static class OwnAiConnectionEndpoints
{
    // The unique index of a person's connection names, which ignores case.
    private const string NameIndex = "ux_person_ai_connections_name";

    public static void MapOwnAiConnectionEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/me/ai-connections", ListAsync);
        endpoints.MapPost("/api/me/ai-connections", AddAsync);
        endpoints.MapPut("/api/me/ai-connections/{id}", ChangeAsync);
        endpoints.MapDelete("/api/me/ai-connections/{id}", RemoveAsync);
    }

    private static async Task<IResult> ListAsync(HttpContext httpContext, NpgsqlDataSource dataSource, CancellationToken cancellationToken)
    {
        var (opening, refusal) = await OwnRows.OpenAsync(httpContext);
        if (opening is not { } open)
        {
            return refusal!;
        }

        await using var platform = CellEndpoints.Open(dataSource);
        if (!await OwnRows.HasDirectoryRowAsync(platform, open.TenantId, cancellationToken))
        {
            return OwnRows.NoTenant();
        }

        var rows = await platform.PersonAiConnections.AsNoTracking()
            .Where(connection => connection.TenantId == open.TenantId && connection.UserId == open.UserId)
            .Select(connection => new OwnAiConnectionItem(
                connection.Id,
                connection.Name,
                connection.Provider,
                connection.Endpoint,
                connection.SecretName,
                connection.UpdatedAt,
                connection.LastUsedAt))
            .ToListAsync(cancellationToken);
        rows.Sort((left, right) => StringComparer.OrdinalIgnoreCase.Compare(left.Name, right.Name));
        return Results.Ok(new OwnAiConnectionsResponse(rows));
    }

    private static async Task<IResult> AddAsync(
        HttpContext httpContext,
        CellPlatformWriter writer,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        var (opening, refusal) = await OwnRows.OpenAsync(httpContext);
        if (opening is not { } open)
        {
            return refusal!;
        }

        var (fields, bad) = Read(await OwnRows.ReadBodyAsync<OwnAiConnectionRequest>(httpContext, cancellationToken));
        if (fields is null)
        {
            return bad!;
        }

        await using var platform = writer.Open();
        if (!await OwnRows.HasDirectoryRowAsync(platform, open.TenantId, cancellationToken))
        {
            return OwnRows.NoTenant();
        }

        var id = Guid.CreateVersion7();
        platform.PersonAiConnections.Add(new PersonAiConnectionRow
        {
            Id = id,
            TenantId = open.TenantId,
            UserId = open.UserId,
            Name = fields.Name,
            Provider = fields.Provider,
            Endpoint = fields.Endpoint,
            SecretName = fields.SecretName,
            UpdatedAt = clock.GetUtcNow(),
        });
        try
        {
            await platform.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException exception) when (IsNameTaken(exception))
        {
            return NameTaken();
        }

        return Results.Created($"/api/me/ai-connections/{id}", null);
    }

    private static async Task<IResult> ChangeAsync(
        string id,
        HttpContext httpContext,
        CellPlatformWriter writer,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        var (opening, refusal) = await OwnRows.OpenAsync(httpContext);
        if (opening is not { } open)
        {
            return refusal!;
        }

        if (!Guid.TryParse(id, out var connectionId))
        {
            return NoConnection();
        }

        var (fields, bad) = Read(await OwnRows.ReadBodyAsync<OwnAiConnectionRequest>(httpContext, cancellationToken));
        if (fields is null)
        {
            return bad!;
        }

        await using var platform = writer.Open();
        if (!await OwnRows.HasDirectoryRowAsync(platform, open.TenantId, cancellationToken))
        {
            return OwnRows.NoTenant();
        }

        var connection = await FindAsync(platform, open, connectionId, cancellationToken);
        if (connection is null)
        {
            return NoConnection();
        }

        connection.Name = fields.Name;
        connection.Provider = fields.Provider;
        connection.Endpoint = fields.Endpoint;
        connection.SecretName = fields.SecretName;
        connection.UpdatedAt = clock.GetUtcNow();
        try
        {
            await platform.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException exception) when (IsNameTaken(exception))
        {
            return NameTaken();
        }

        return Results.NoContent();
    }

    private static async Task<IResult> RemoveAsync(
        string id,
        HttpContext httpContext,
        CellPlatformWriter writer,
        CancellationToken cancellationToken)
    {
        var (opening, refusal) = await OwnRows.OpenAsync(httpContext);
        if (opening is not { } open)
        {
            return refusal!;
        }

        if (!Guid.TryParse(id, out var connectionId))
        {
            return NoConnection();
        }

        await using var platform = writer.Open();
        if (!await OwnRows.HasDirectoryRowAsync(platform, open.TenantId, cancellationToken))
        {
            return OwnRows.NoTenant();
        }

        var connection = await FindAsync(platform, open, connectionId, cancellationToken);
        if (connection is null)
        {
            return NoConnection();
        }

        // Only the connection goes. The secret it names stays in person_secrets.
        platform.PersonAiConnections.Remove(connection);
        await platform.SaveChangesAsync(cancellationToken);
        return Results.NoContent();
    }

    // Another person's connection is not found, so a route never tells whether an id exists.
    private static Task<PersonAiConnectionRow?> FindAsync(PlatformDbContext platform, Opening open, Guid id, CancellationToken cancellationToken) =>
        platform.PersonAiConnections.SingleOrDefaultAsync(
            connection => connection.Id == id && connection.TenantId == open.TenantId && connection.UserId == open.UserId,
            cancellationToken);

    private static bool IsNameTaken(DbUpdateException exception) =>
        exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation, ConstraintName: NameIndex };

    /// <summary>
    /// The checked fields, or the <c>400</c> answer. The checks run in this order: a body that is JSON, a name that is not empty once trimmed,
    /// a known provider, an endpoint that is empty or an absolute <c>http</c> or <c>https</c> address, and a secret name that is empty or
    /// follows the secret name pattern.
    /// </summary>
    private static (Fields? Fields, IResult? Refusal) Read(OwnAiConnectionRequest? body)
    {
        if (body is null)
        {
            return (null, ProblemAnswer.Of(ProblemTypes.InvalidRequest, "The request needs a JSON body."));
        }

        var name = body.Name?.Trim();
        if (string.IsNullOrEmpty(name))
        {
            return (null, ProblemAnswer.Of(ProblemTypes.InvalidRequest, "A connection needs a name."));
        }

        if (!AiProviders.IsKnown(body.Provider))
        {
            return (null, ProblemAnswer.Of(ProblemTypes.InvalidRequest, $"A connection's provider is '{AiProviders.Anthropic}' or '{AiProviders.OpenAiCompatible}'."));
        }

        var endpoint = string.IsNullOrWhiteSpace(body.Endpoint) ? null : body.Endpoint.Trim();
        if (endpoint is not null
            && !(Uri.TryCreate(endpoint, UriKind.Absolute, out var uri) && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)))
        {
            return (null, ProblemAnswer.Of(ProblemTypes.InvalidRequest, "A connection's endpoint is an address that starts with http:// or https://."));
        }

        string? secretName = null;
        if (!string.IsNullOrEmpty(body.SecretName))
        {
            secretName = OwnRows.ReadSecretName(body.SecretName);
            if (secretName is null)
            {
                return (null, ProblemAnswer.Of(ProblemTypes.InvalidRequest, "A secret's name starts with a letter and has only letters, digits and underscores."));
            }
        }

        return (new Fields(name, body.Provider!, endpoint, secretName), null);
    }

    private static IResult NameTaken() =>
        ProblemAnswer.Of(ProblemTypes.ValueNotUnique, "The person already has a connection with this name.");

    private static IResult NoConnection() =>
        ProblemAnswer.Of(ProblemTypes.NotFound, "The person has no AI connection with this id.");

    private sealed record Fields(string Name, string Provider, string? Endpoint, string? SecretName);
}

/// <summary>The body of <c>POST /api/me/ai-connections</c> and of <c>PUT /api/me/ai-connections/{id}</c>.</summary>
internal sealed record OwnAiConnectionRequest(string? Name, string? Provider, string? Endpoint, string? SecretName);

/// <summary>One connection in the answer of <c>GET /api/me/ai-connections</c>.</summary>
internal sealed record OwnAiConnectionItem(
    Guid Id,
    string Name,
    string Provider,
    string? Endpoint,
    string? SecretName,
    DateTimeOffset UpdatedAt,
    DateTimeOffset? LastUsedAt);

/// <summary>The answer of <c>GET /api/me/ai-connections</c>, sorted by name without regard to case.</summary>
internal sealed record OwnAiConnectionsResponse(IReadOnlyList<OwnAiConnectionItem> Connections);
