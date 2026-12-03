using Axis.Data.Storage;
using Npgsql;

namespace Axis.Integration.Tests;

public sealed partial class PostgreSqlServer
{
    /// <summary>
    /// Runs the server's grant step on the database that <paramref name="schemaConnectionString"/> names, for
    /// fixtures that migrate a database themselves. Call it after the migrations.
    /// </summary>
    public static async Task GrantRuntimeRoleAsync(string schemaConnectionString, CancellationToken cancellationToken = default)
    {
        await using var connection = new NpgsqlConnection(schemaConnectionString);
        await connection.OpenAsync(cancellationToken);
        await RuntimeRoleGrants.ApplyAsync(connection, RuntimeRole, cancellationToken);
    }
}
