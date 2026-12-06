using System.Text.Json;
using Axis.Agent;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Npgsql;
using static Axis.Server.Tests.Polling;

namespace Axis.Integration.Tests;

/// <summary>
/// The agent host's store keeps a request's engine state document under compare-and-set on its revision, see
/// <c>docs/reference/authoring-request-storage.md#authoring-requests</c>.
/// </summary>
public sealed class AuthoringRequestEngineStateTests(PostgreSqlFixture database) : IClassFixture<PostgreSqlFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_document_is_stored_from_revision_0_and_read_back_and_a_stale_write_changes_nothing()
    {
        await using var host = await StartAsync();
        var id = await InsertRequestAsync(host.ConnectionString);

        var first = await host.Store.ReadEngineStateAsync("a", id, CancellationToken);
        var stored = await host.Store.WriteEngineStateAsync("a", id, 0, """{ "state": "working", "round": 1 }""", CancellationToken);
        var second = await host.Store.ReadEngineStateAsync("a", id, CancellationToken);
        var stale = await host.Store.WriteEngineStateAsync("a", id, 0, """{"state":"failed"}""", CancellationToken);
        var third = await host.Store.ReadEngineStateAsync("a", id, CancellationToken);
        var next = await host.Store.WriteEngineStateAsync("a", id, 1, """{"state":"ready"}""", CancellationToken);
        var fourth = await host.Store.ReadEngineStateAsync("a", id, CancellationToken);

        Assert.Equal(new AuthoringRequestEngineState(null, 0), first);
        Assert.True(stored);
        Assert.Equal(1, second!.Revision);
        Assert.Equal("""{"round":1,"state":"working"}""", Compact(second.Document));
        Assert.False(stale);
        Assert.Equal(second, third);
        Assert.True(next);
        Assert.Equal(2, fourth!.Revision);
        Assert.Equal("""{"state":"ready"}""", Compact(fourth.Document));
    }

    [Fact]
    public async Task An_oversized_or_invalid_document_is_refused_and_the_stored_document_and_revision_stay()
    {
        await using var host = await StartAsync();
        var id = await InsertRequestAsync(host.ConnectionString);
        Assert.True(await host.Store.WriteEngineStateAsync("a", id, 0, """{"state":"working"}""", CancellationToken));
        var before = await host.Store.ReadEngineStateAsync("a", id, CancellationToken);
        var oversized = $$"""{"a":"{{new string('x', AuthoringRequestStore.MaxEngineStateBytes - 7)}}"}""";

        await Assert.ThrowsAsync<ArgumentException>(() => host.Store.WriteEngineStateAsync("a", id, 1, oversized, CancellationToken));
        await Assert.ThrowsAsync<ArgumentException>(() => host.Store.WriteEngineStateAsync("a", id, 1, "{", CancellationToken));

        Assert.Equal(before, await host.Store.ReadEngineStateAsync("a", id, CancellationToken));
    }

    [Fact]
    public async Task A_write_or_read_for_an_unknown_request_changes_nothing_and_finds_nothing()
    {
        await using var host = await StartAsync();

        Assert.False(await host.Store.WriteEngineStateAsync("a", Guid.NewGuid(), 0, """{"state":"working"}""", CancellationToken));
        Assert.Null(await host.Store.ReadEngineStateAsync("a", Guid.NewGuid(), CancellationToken));
    }

    [Fact]
    public async Task Of_two_writes_from_the_same_revision_that_wait_on_the_row_exactly_one_wins()
    {
        await using var host = await StartAsync();
        var id = await InsertRequestAsync(host.ConnectionString);
        var superuser = await PostgreSqlServer.SuperuserConnectionStringAsync(host.ConnectionString);

        // The row lock holds both writes at their UPDATE until both wait, so the race happens on every run.
        await using var holder = new NpgsqlConnection(superuser);
        await holder.OpenAsync(CancellationToken);
        await using var transaction = await holder.BeginTransactionAsync(CancellationToken);
        await using (var lockRow = new NpgsqlCommand($"SELECT 1 FROM axis.authoring_requests WHERE id = '{id}' FOR UPDATE", holder, transaction))
        {
            await lockRow.ExecuteScalarAsync(CancellationToken);
        }

        var writeA = host.Store.WriteEngineStateAsync("a", id, 0, """{"winner":"A"}""", CancellationToken);
        var writeB = host.Store.WriteEngineStateAsync("a", id, 0, """{"winner":"B"}""", CancellationToken);
        await WaitForAsync(
            async () => (long)(await PostgreSqlServer.AdminScalarAsync(
                host.ConnectionString,
                """
                SELECT count(*) FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'UPDATE axis.authoring_requests SET engine_state%'
                """,
                CancellationToken))!,
            waiting => waiting == 2,
            "The two writes did not both wait on the row lock.");
        await transaction.CommitAsync(CancellationToken);
        var results = await Task.WhenAll(writeA, writeB);

        Assert.Single(results, won => won);
        var stored = await host.Store.ReadEngineStateAsync("a", id, CancellationToken);
        Assert.Equal(1, stored!.Revision);
        using var document = JsonDocument.Parse(stored.Document!);
        Assert.Equal(results[0] ? "A" : "B", document.RootElement.GetProperty("winner").GetString());
    }

    private async Task<TestHost> StartAsync()
    {
        var connectionString = await database.CreateDatabaseAsync("engine_state", CancellationToken);
        await DataDatabaseFixture.MigrateTenantAsync(connectionString, CancellationToken);
        var app = AgentTestHost.Build(
            aiOn: true,
            new Dictionary<string, string?>
            {
                ["Tenants:a:Hosts:0"] = "a.example.test",
                ["Tenants:a:ConnectionString"] = PostgreSqlServer.RuntimeConnectionString(connectionString),
            },
            new LogCollector(),
            // The built-in planning step would claim the planning rows these tests insert, so they run with no step.
            services => services.RemoveAll<IAuthoringStep>());
        await app.StartAsync(CancellationToken);
        return new TestHost(app, connectionString);
    }

    // The row goes in as the superuser of the container, which names the database through the connection string.
    private static async Task<Guid> InsertRequestAsync(string connectionString)
    {
        var id = Guid.NewGuid();
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"INSERT INTO axis.authoring_requests (id, application_id, author, text, state) VALUES ('{id}', '{Guid.NewGuid()}', 'author-1', 'Add a field.', 'planning')",
            CancellationToken);
        return id;
    }

    // jsonb keeps its own spacing and key order, so a test compares the document as the canonical store writes it.
    private static string Compact(string? document)
    {
        using var parsed = JsonDocument.Parse(document!);
        return Axis.Configuration.Releases.JsonCanonicalizer.Canonicalize(parsed.RootElement);
    }

    private sealed class TestHost(WebApplication app, string connectionString) : IAsyncDisposable
    {
        public string ConnectionString { get; } = connectionString;

        public AuthoringRequestStore Store { get; } = app.Services.GetRequiredService<AuthoringRequestStore>();

        public ValueTask DisposeAsync() => app.DisposeAsync();
    }
}
