using Axis.Configuration.Storage;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// Upgrading a tenant database fills the application name of an older request, see
/// docs/reference/authoring-request-storage.md#authoring-requests: it is the folder of the newest accept publish request of the request's application,
/// and a request whose application has none stays without a name.
/// </summary>
public sealed class AuthoringRequestApplicationNameMigrationTests
{
    private const string Before = "20261206032524_AddAuthoringRequestEngineState";

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Migrating_a_database_names_an_older_request_by_the_newest_accept_publish_request_of_its_application()
    {
        var connectionString = await PostgreSqlServer.CreateDatabaseAsync("authoring_request_app_name", CancellationToken);
        await using var context = new ConfigurationDbContext(new DbContextOptionsBuilder<ConfigurationDbContext>().UseNpgsql(connectionString).Options);
        await context.GetService<IMigrator>().MigrateAsync(Before, CancellationToken);
        var named = Guid.CreateVersion7();
        var unnamed = Guid.CreateVersion7();
        var application = Guid.NewGuid();
        var other = Guid.NewGuid();

        await context.Database.ExecuteSqlAsync(
            $"""
            INSERT INTO axis.authoring_requests (id, application_id, author, text, state)
            VALUES ({named}, {application}, 'author', 'Add a cost centre.', 'ready'),
                   ({unnamed}, {other}, 'author', 'Add a supplier.', 'ready')
            """,
            CancellationToken);
        await context.Database.ExecuteSqlAsync(
            $"""
            INSERT INTO axis.publish_requests (id, application_id, kind, status, folder, client, requested_by, requested_by_name, requested_at)
            VALUES ({Guid.CreateVersion7()}, {application}, 'accept', 'succeeded', 'OldName', 'studio', 'author', 'Author', '2026-11-01T10:00:00Z'),
                   ({Guid.CreateVersion7()}, {application}, 'accept', 'succeeded', 'NewName', 'agent', 'author', 'Author', '2026-12-01T10:00:00Z'),
                   ({Guid.CreateVersion7()}, {application}, 'publish', 'succeeded', 'LaterPublish', 'agent', 'author', 'Author', '2026-12-02T10:00:00Z')
            """,
            CancellationToken);

        await context.Database.MigrateAsync(CancellationToken);

        Assert.Equal("NewName", await NameAsync(connectionString, named));
        Assert.Null(await NameAsync(connectionString, unnamed));
    }

    private static async Task<string?> NameAsync(string connectionString, Guid id)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand("SELECT application_name FROM axis.authoring_requests WHERE id = @id", connection);
        command.Parameters.AddWithValue("id", id);
        return await command.ExecuteScalarAsync(CancellationToken) as string;
    }
}
