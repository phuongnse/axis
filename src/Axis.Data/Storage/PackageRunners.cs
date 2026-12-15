using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace Axis.Data.Storage;

/// <summary>
/// Reads and writes <c>axis.package_runners</c> of the tenant database, see
/// <c>docs/reference/user-administration.md#package-runners</c>. The database clock is the only clock used. Creating a runner, revoking it and
/// every package registration set <c>updated_at</c> and <c>updated_by</c>, see <c>docs/reference/tables.md#tables</c>.
/// </summary>
public static class PackageRunners
{
    private const string InsertSql =
        """
        INSERT INTO "axis"."package_runners" ("id", "name", "client_id", "updated_at", "updated_by") VALUES (@id, @name, @client, now(), @actor)
        """;

    private const string ListActiveSql =
        """
        SELECT "id", "name", "client_id", "packages"::text, "last_call_at", "created_at", "updated_at", "updated_by"
        FROM "axis"."package_runners" WHERE "revoked_at" IS NULL ORDER BY "created_at", "id"
        """;

    private const string FindSql =
        """
        SELECT "client_id", "revoked_at" FROM "axis"."package_runners" WHERE "id" = @id
        """;

    private const string RevokeSql =
        """
        UPDATE "axis"."package_runners" SET "revoked_at" = now(), "updated_at" = now(), "updated_by" = @actor WHERE "id" = @id AND "revoked_at" IS NULL
        """;

    private const string AddPackagesSql =
        """
        UPDATE "axis"."package_runners"
        SET "packages" = (SELECT COALESCE(jsonb_agg(DISTINCT p ORDER BY p), '[]'::jsonb) FROM jsonb_array_elements("packages" || @added) AS p),
            "updated_at" = now(), "updated_by" = "client_id"
        WHERE "id" = @id AND "revoked_at" IS NULL
        """;

    private const string MarkCalledSql =
        """
        UPDATE "axis"."package_runners" SET "last_call_at" = now() WHERE "id" = @id AND "revoked_at" IS NULL
        """;

    /// <summary>
    /// Stores a new runner in <paramref name="transaction"/>, with no packages, no last call and no revoke time. <paramref name="actor"/>,
    /// the administrator's user id, is its first Updated by.
    /// </summary>
    public static async Task InsertAsync(
        NpgsqlTransaction transaction, Guid id, string name, string clientId, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(transaction);
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        ArgumentException.ThrowIfNullOrWhiteSpace(clientId);
        ArgumentException.ThrowIfNullOrWhiteSpace(actor);

        await using var command = new NpgsqlCommand(InsertSql, transaction.Connection, transaction);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("name", name);
        command.Parameters.AddWithValue("client", clientId);
        command.Parameters.AddWithValue("actor", actor);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    /// <summary>Reads the runners that are not revoked, oldest first.</summary>
    public static async Task<IReadOnlyList<PackageRunner>> ListActiveAsync(NpgsqlConnection connection, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(connection);

        var runners = new List<PackageRunner>();
        await using var command = new NpgsqlCommand(ListActiveSql, connection);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            runners.Add(new PackageRunner(
                reader.GetGuid(0),
                reader.GetString(1),
                reader.GetString(2),
                ReadPackages(reader.GetString(3)),
                await reader.IsDBNullAsync(4, cancellationToken) ? null : await reader.GetFieldValueAsync<DateTimeOffset>(4, cancellationToken),
                await reader.GetFieldValueAsync<DateTimeOffset>(5, cancellationToken),
                await reader.IsDBNullAsync(6, cancellationToken) ? null : await reader.GetFieldValueAsync<DateTimeOffset>(6, cancellationToken),
                await reader.IsDBNullAsync(7, cancellationToken) ? null : reader.GetString(7)));
        }

        return runners;
    }

    /// <summary>Reads the client id and revoke time of a runner, or <c>null</c> when there is no such runner.</summary>
    public static async Task<(string ClientId, DateTimeOffset? RevokedAt)?> FindAsync(
        NpgsqlConnection connection, Guid id, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(connection);

        await using var command = new NpgsqlCommand(FindSql, connection);
        command.Parameters.AddWithValue("id", id);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return (
            reader.GetString(0),
            await reader.IsDBNullAsync(1, cancellationToken) ? null : await reader.GetFieldValueAsync<DateTimeOffset>(1, cancellationToken));
    }

    /// <summary>
    /// Sets the revoke time of the runner to now in <paramref name="transaction"/>, with its Updated at and Updated by as
    /// <paramref name="actor"/>, the administrator's user id. It returns whether it changed a row, so a runner that was revoked keeps its
    /// first revoke time and a repeat returns <c>false</c>.
    /// </summary>
    public static async Task<bool> RevokeAsync(NpgsqlTransaction transaction, Guid id, string actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(transaction);
        ArgumentException.ThrowIfNullOrWhiteSpace(actor);

        await using var command = new NpgsqlCommand(RevokeSql, transaction.Connection, transaction);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("actor", actor);
        return await command.ExecuteNonQueryAsync(cancellationToken) > 0;
    }

    /// <summary>
    /// Sets the last call time of the runner to now in <paramref name="transaction"/>, when the runner takes a call. It returns whether it
    /// changed a row, so a runner that is missing or revoked gets <c>false</c>.
    /// </summary>
    public static async Task<bool> MarkCalledAsync(NpgsqlTransaction transaction, Guid id, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(transaction);

        await using var command = new NpgsqlCommand(MarkCalledSql, transaction.Connection, transaction);
        command.Parameters.AddWithValue("id", id);
        return await command.ExecuteNonQueryAsync(cancellationToken) > 0;
    }

    /// <summary>
    /// Adds <paramref name="packages"/> to the packages of the runner in one statement, so a package that is already stored stays once. It
    /// also sets Updated at to now and Updated by to the runner's own client id, even when no package is new, so the row count does not
    /// depend on the packages. It returns whether it changed a row, so a runner that is missing or revoked gets <c>false</c> and nothing is stored.
    /// </summary>
    public static async Task<bool> AddPackagesAsync(
        NpgsqlConnection connection, Guid id, IReadOnlyCollection<PackageRunnerPackage> packages, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(connection);
        ArgumentNullException.ThrowIfNull(packages);

        await using var command = new NpgsqlCommand(AddPackagesSql, connection);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.Add(new NpgsqlParameter("added", NpgsqlDbType.Jsonb)
        {
            Value = JsonSerializer.Serialize(packages.Select(package => new { id = package.Id, version = package.Version })),
        });
        return await command.ExecuteNonQueryAsync(cancellationToken) > 0;
    }

    private static IReadOnlyList<PackageRunnerPackage> ReadPackages(string json)
    {
        using var document = JsonDocument.Parse(json);
        return
        [
            .. document.RootElement.EnumerateArray().Select(package => new PackageRunnerPackage(
                package.GetProperty("id").GetString()!,
                package.GetProperty("version").GetString()!)),
        ];
    }
}

/// <summary>A runner that is not revoked, as the list reads it. <c>UpdatedAt</c> and <c>UpdatedBy</c> are <c>null</c> for a runner stored before they existed.</summary>
public sealed record PackageRunner(
    Guid Id,
    string Name,
    string ClientId,
    IReadOnlyList<PackageRunnerPackage> Packages,
    DateTimeOffset? LastCallAt,
    DateTimeOffset CreatedAt,
    DateTimeOffset? UpdatedAt,
    string? UpdatedBy);

/// <summary>A package a runner registered.</summary>
public sealed record PackageRunnerPackage(string Id, string Version);
