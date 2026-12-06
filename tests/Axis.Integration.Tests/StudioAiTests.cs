using System.Net;
using Axis.Server.Tests;
using Microsoft.AspNetCore.TestHost;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// <c>GET /api/me</c> answers <c>studioAi</c> for a person who may use Studio when the server has <c>Ai:DefaultBinding</c>
/// set, so Studio knows when to show Ask AI, see <c>docs/reference/security.md#roles-and-the-current-user</c>. <c>GET /api/studio/ai</c> answers
/// <c>connected</c> by the rule of AI status, see <c>docs/reference/authoring-requests.md#routes</c>: the connections of a person are in
/// <see cref="StudioAiStatusTests"/>.
/// </summary>
public sealed class StudioAiTests : IAsyncLifetime
{
    private const string HostA = StudioPublishTests.HostA;

    private readonly PostgreSqlFixture _database = new();

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync() => await _database.InitializeAsync();

    public async ValueTask DisposeAsync() => await _database.DisposeAsync();

    [Fact]
    public async Task An_author_on_a_server_with_a_default_binding_gets_studioAi()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("studio_ai_allowed", CancellationToken);
        await using var plain = StudioPublishTests.NewFactory(folder.Path, [("a", HostA, connectionString)]);
        await using var factory = plain.WithWebHostBuilder(builder => builder.UseSetting("Ai:DefaultBinding", "main"));
        using var employee = factory.CreateClient().SignedInAs("employee");

        using var me = await StudioPublishTests.GetJsonAsync(employee, "/api/me", HostA);

        Assert.True(me.RootElement.GetProperty("studio").GetBoolean());
        Assert.True(me.RootElement.GetProperty("studioAi").GetBoolean());
    }

    [Fact]
    public async Task An_author_of_a_tenant_with_AI_authoring_off_gets_no_studioAi()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("studio_ai_tenant_off", CancellationToken);
        await using var plain = StudioPublishTests.NewFactory(folder.Path, [("a", HostA, connectionString)]);
        await using var factory = plain.WithWebHostBuilder(builder =>
        {
            builder.UseSetting("Ai:DefaultBinding", "main");
            builder.ConfigureTestServices(services => ChangedTenantCatalog.Change(services, entry => entry with { AiAuthoring = false }));
        });
        using var employee = factory.CreateClient().SignedInAs("employee");

        using var me = await StudioPublishTests.GetJsonAsync(employee, "/api/me", HostA);

        Assert.True(me.RootElement.GetProperty("studio").GetBoolean());
        Assert.False(me.RootElement.GetProperty("studioAi").GetBoolean());
    }

    [Fact]
    public async Task A_person_without_the_author_role_gets_no_studioAi()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("studio_ai_no_author", CancellationToken);
        await using var plain = StudioPublishTests.NewFactory(folder.Path, [("a", HostA, connectionString)]);
        await using var factory = plain.WithWebHostBuilder(builder => builder.UseSetting("Ai:DefaultBinding", "main"));
        using var requester = factory.CreateClient().SignedInAs("requester");

        using var me = await StudioPublishTests.GetJsonAsync(requester, "/api/me", HostA);

        Assert.False(me.RootElement.GetProperty("studio").GetBoolean());
        Assert.False(me.RootElement.GetProperty("studioAi").GetBoolean());
    }

    [Theory]
    [InlineData(null)]
    [InlineData(" ")]
    public async Task An_author_on_a_server_without_a_default_binding_gets_no_studioAi(string? binding)
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync($"studio_ai_none_{(binding is null ? "unset" : "blank")}", CancellationToken);
        await using var plain = StudioPublishTests.NewFactory(folder.Path, [("a", HostA, connectionString)]);
        await using var factory = binding is null
            ? plain
            : plain.WithWebHostBuilder(builder => builder.UseSetting("Ai:DefaultBinding", binding));
        using var employee = factory.CreateClient().SignedInAs("employee");

        using var me = await StudioPublishTests.GetJsonAsync(employee, "/api/me", HostA);

        Assert.True(me.RootElement.GetProperty("studio").GetBoolean());
        Assert.False(me.RootElement.GetProperty("studioAi").GetBoolean());
    }

    [Fact]
    public async Task An_author_is_connected_when_the_default_binding_has_no_KeyFile_and_not_when_AI_authoring_is_off()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("studio_ai_status_no_key", CancellationToken);
        await using var plain = StudioPublishTests.NewFactory(folder.Path, [("a", HostA, connectionString)]);
        await using var keyless = plain.WithWebHostBuilder(builder => builder.UseSetting("Ai:DefaultBinding", "main"));
        await using var off = plain.WithWebHostBuilder(builder =>
        {
            builder.UseSetting("Ai:DefaultBinding", "main");
            builder.ConfigureTestServices(services => ChangedTenantCatalog.Change(services, entry => entry with { AiAuthoring = false }));
        });
        using var onAuthor = keyless.CreateClient().SignedInAs("author");
        using var offAuthor = off.CreateClient().SignedInAs("author");

        using var connected = await StudioPublishTests.GetJsonAsync(onAuthor, "/api/studio/ai", HostA);
        using var disconnected = await StudioPublishTests.GetJsonAsync(offAuthor, "/api/studio/ai", HostA);

        Assert.True(connected.RootElement.GetProperty("connected").GetBoolean());
        Assert.False(disconnected.RootElement.GetProperty("connected").GetBoolean());
    }

    [Fact]
    public async Task A_send_by_an_author_with_no_usable_connection_on_a_binding_with_a_KeyFile_is_a_409_and_stores_no_request()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await _database.CreateDatabaseAsync("studio_ai_send_no_key", CancellationToken);
        await using var plain = StudioPublishTests.NewFactory(folder.Path, [("a", HostA, connectionString)]);
        await using var factory = plain.WithWebHostBuilder(builder =>
        {
            builder.UseSetting("Ai:DefaultBinding", "main");
            builder.UseSetting("Ai:Bindings:main:KeyFile", "/run/secrets/main");
        });
        using var author = factory.CreateClient().SignedInAs("author");

        using var status = await StudioPublishTests.GetJsonAsync(author, "/api/studio/ai", HostA);
        using var refused = await StudioPublishTests.SendAsync(
            author,
            HttpMethod.Post,
            "/api/studio/apps/PurchaseRequests/authoring-requests",
            HostA,
            """{ "text": "Add a cost centre to every purchase request." }""");

        Assert.False(status.RootElement.GetProperty("connected").GetBoolean());
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(CancellationToken);
        await using var count = new NpgsqlCommand("SELECT count(*) FROM axis.authoring_requests", connection);
        Assert.Equal(0L, (long)(await count.ExecuteScalarAsync(CancellationToken))!);
    }
}
