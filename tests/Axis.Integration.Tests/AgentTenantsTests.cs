using System.Net;
using System.Text.Json;
using Axis.Agent;
using Axis.Tenancy;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using static Axis.Server.Tests.Polling;

namespace Axis.Integration.Tests;

/// <summary>
/// With <c>Ai:DefaultBinding</c> set, the agent host reads its tenants as the worker does and reads each tenant database as the runtime role, see
/// <c>docs/reference/authoring-requests.md#the-agent-host</c>. The open request has the engine's <c>created</c> document, and the host lists it the way the engine turn does, with
/// <see cref="AuthoringRequestStore.ListOnEngineAsync"/>.
/// </summary>
public sealed class AgentTenantsTests(PostgreSqlFixture database, NexKitEngineFixture engine) : IClassFixture<PostgreSqlFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_directory_tenant_is_read_as_the_runtime_role_and_only_its_requests_that_need_work_are_listed()
    {
        var platform = await CellTestPlatform.CreateAsync(database, new Uri("https://127.0.0.1:1/realms/axis"), CancellationToken);
        await using var app = AgentTestHost.Build(
            aiOn: true,
            new Dictionary<string, string?>
            {
                ["Tenancy:Source"] = "directory",
                ["ConnectionStrings:Platform"] = PostgreSqlServer.RuntimeConnectionString(platform),
                ["Platform:SecretKey"] = TestPlatform.SecretKey,
                ["Tenancy:RefreshInterval"] = "00:00:00.2",
                ["Ai:EngineUrl"] = (await engine.BaseAddressAsync()).ToString(),
            },
            new LogCollector());
        await app.StartAsync(CancellationToken);
        var catalog = app.Services.GetRequiredService<BackgroundTenantCatalog>();
        var tenant = await WaitForAsync(() => catalog.Find("a"), entry => entry is not null, "The agent host did not read tenant a.");
        var connectionString = tenant!.ConnectionString.Reveal();
        var planning = Guid.NewGuid();
        await InsertPlanningRequestAsync(connectionString, planning);
        await InsertRequestAsync(connectionString, Guid.NewGuid(), "accepted");

        var listed = await app.Services.GetRequiredService<AuthoringRequestStore>().ListOnEngineAsync("a", CancellationToken);

        Assert.Equal([planning], listed.Select(request => request.Id));
        await using var connection = await app.Services.GetRequiredService<TenantConnectionFactory>().OpenConnectionAsync("a", CancellationToken);
        await using var command = new NpgsqlCommand("SELECT current_user", connection);
        Assert.Equal(PostgreSqlServer.RuntimeRole, await command.ExecuteScalarAsync(CancellationToken));
    }

    [Fact]
    public async Task A_tenant_whose_role_owns_the_schema_is_refused_and_no_row_is_read()
    {
        var owner = await database.CreateDatabaseAsync("agent_tenants", CancellationToken);
        await DataDatabaseFixture.MigrateTenantAsync(owner, CancellationToken);
        var planning = Guid.NewGuid();
        await InsertPlanningRequestAsync(owner, planning);
        await using var app = AgentTestHost.Build(
            aiOn: true,
            new Dictionary<string, string?>
            {
                ["Tenants:a:Hosts:0"] = "a.example.test",
                ["Tenants:a:ConnectionString"] = PostgreSqlServer.RuntimeConnectionString(owner),
                ["Tenants:owner:Hosts:0"] = "owner.example.test",
                ["Tenants:owner:ConnectionString"] = owner,
                ["Ai:EngineUrl"] = (await engine.BaseAddressAsync()).ToString(),
            },
            new LogCollector());
        await app.StartAsync(CancellationToken);
        var store = app.Services.GetRequiredService<AuthoringRequestStore>();

        var listed = await store.ListOnEngineAsync("a", CancellationToken);
        var exception = await Assert.ThrowsAsync<InvalidOperationException>(() => store.ListOnEngineAsync("owner", CancellationToken));

        Assert.Equal([planning], listed.Select(request => request.Id));
        Assert.Contains("'owner'", exception.Message, StringComparison.Ordinal);
        Assert.Contains($"'{PostgreSqlServer.SchemaRole}'", exception.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("Password", exception.ToString(), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task An_outside_apps_request_in_working_is_neither_listed_nor_claimed_while_a_studio_request_in_working_is_both()
    {
        var connectionString = await database.CreateDatabaseAsync("agent_outside_app", CancellationToken);
        await DataDatabaseFixture.MigrateTenantAsync(connectionString, CancellationToken);
        var studio = Guid.NewGuid();
        var outside = Guid.NewGuid();
        await InsertPlanningRequestAsync(connectionString, studio, "working", "studio");
        await InsertPlanningRequestAsync(connectionString, outside, "working", "outside-app");
        // The host is built and not started, so no turn of its own claims either row before the test reads them.
        await using var app = AgentTestHost.Build(
            aiOn: true,
            new Dictionary<string, string?>
            {
                ["Tenants:a:Hosts:0"] = "a.example.test",
                ["Tenants:a:ConnectionString"] = PostgreSqlServer.RuntimeConnectionString(connectionString),
                ["Ai:EngineUrl"] = (await engine.BaseAddressAsync()).ToString(),
            },
            new LogCollector());
        var store = app.Services.GetRequiredService<AuthoringRequestStore>();

        var listed = await store.ListOnEngineAsync("a", CancellationToken);
        var refused = await store.ClaimOnEngineAsync("a", outside, "host-1", TimeSpan.FromMinutes(1), CancellationToken);
        var claimed = await store.ClaimOnEngineAsync("a", studio, "host-1", TimeSpan.FromMinutes(1), CancellationToken);

        Assert.Equal([studio], listed.Select(request => request.Id));
        Assert.Null(refused);
        Assert.NotNull(claimed);
        Assert.Equal(studio, claimed.Request.Id);
    }

    [Fact]
    public async Task With_ai_authoring_off_the_agent_host_starts_ready_and_reads_no_tenants()
    {
        var logs = new LogCollector();
        await using var app = AgentTestHost.Build(aiOn: false, new Dictionary<string, string?> { ["Tenancy:Source"] = "directory" }, logs);

        await app.StartAsync(CancellationToken);
        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
        using var response = await client.GetAsync("/health/ready", CancellationToken);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));

        Assert.Equal((HttpStatusCode.OK, "Healthy"), (response.StatusCode, body.RootElement.GetProperty("status").GetString()));
        Assert.Null(app.Services.GetService<ITenantCatalog>());
        Assert.Null(app.Services.GetService<AuthoringRequestStore>());
        await WaitForAsync(
            () => logs.Entries.FirstOrDefault(entry => entry.Contains("AI authoring is off", StringComparison.Ordinal)),
            entry => entry is not null,
            "The agent host did not say that AI authoring is off.");
    }

    // The row goes in with the engine's created document in one statement, so no turn of the started host sees an open request without one and moves or claims it.
    private async Task InsertPlanningRequestAsync(string connectionString, Guid id, string state = "planning", string client = "studio")
    {
        using var http = new HttpClient();
        var document = await EngineTestDocuments.CreatedAsync(EngineTestDocuments.Client(http, await engine.BaseAddressAsync()), id, DateTimeOffset.UtcNow, CancellationToken);
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"INSERT INTO axis.authoring_requests (id, application_id, author, text, state, client, engine_state, engine_revision) VALUES ('{id}', '{Guid.NewGuid()}', 'author-1', 'Add a field.', '{state}', '{client}', '{document.ToJsonString().Replace("'", "''", StringComparison.Ordinal)}'::jsonb, 1)",
            CancellationToken);
    }

    // The rows go in as the superuser of the container, which names the database through the connection string.
    private static async Task InsertRequestAsync(string connectionString, Guid id, string state) =>
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"INSERT INTO axis.authoring_requests (id, application_id, author, text, state) VALUES ('{id}', '{Guid.NewGuid()}', 'author-1', 'Add a field.', '{state}')",
            CancellationToken);
}
