using System.Net;
using Axis.Admin;
using Axis.Server.Tenancy;
using Axis.Server.Tests;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using static Axis.Integration.Tests.RecordApiFixture;

namespace Axis.Integration.Tests;

public sealed class AdminTenantStatusTests(PostgreSqlFixture database) : IClassFixture<PostgreSqlFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Suspend_makes_the_host_answer_503_after_one_refresh_and_resume_serves_it_again()
    {
        await using var scenario = await NewScenarioAsync();
        var id = scenario.NewTenantId();
        (await scenario.CreateAsync(id, "shop.example.test")).AssertExit(0);
        await using var factory = AdminScenario.CreateServer(scenario.Platform);
        using var client = factory.CreateClient().SignedInAs("requester");
        Assert.Equal(HttpStatusCode.OK, await StatusAsync(client, "shop.example.test"));

        var suspend = await scenario.RunAsync(["tenant", "suspend", id]);
        await RefreshAsync(factory);

        suspend.AssertExit(0);
        Assert.Equal([$"{id} status ok"], suspend.Output);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, await StatusAsync(client, "shop.example.test"));

        var resume = await scenario.RunAsync(["tenant", "resume", id]);
        await RefreshAsync(factory);

        resume.AssertExit(0);
        Assert.Equal([$"{id} status ok"], resume.Output);
        Assert.Equal(HttpStatusCode.OK, await StatusAsync(client, "shop.example.test"));

        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task Suspend_and_resume_raise_the_version_by_one_and_repeating_them_changes_nothing()
    {
        await using var scenario = await NewScenarioAsync();
        var id = scenario.NewTenantId();
        (await scenario.CreateAsync(id, "shop.example.test")).AssertExit(0);
        var created = await scenario.RowAsync(id);

        (await scenario.RunAsync(["tenant", "suspend", id])).AssertExit(0);
        var suspended = await scenario.RowAsync(id);
        var snapshot = await scenario.SnapshotAsync();
        var again = await scenario.RunAsync(["tenant", "suspend", id]);

        Assert.Equal("suspended", suspended.Status);
        Assert.Equal(created.Version + 1, suspended.Version);
        again.AssertExit(0);
        Assert.Equal([$"{id} status ok"], again.Output);
        Assert.Equal(snapshot, await scenario.SnapshotAsync());

        (await scenario.RunAsync(["tenant", "resume", id])).AssertExit(0);
        var resumed = await scenario.RowAsync(id);
        snapshot = await scenario.SnapshotAsync();
        var resumeAgain = await scenario.RunAsync(["tenant", "resume", id]);

        Assert.Equal("active", resumed.Status);
        Assert.Equal(suspended.Version + 1, resumed.Version);
        resumeAgain.AssertExit(0);
        Assert.Equal(snapshot, await scenario.SnapshotAsync());

        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task Read_only_keeps_the_host_served_and_raises_the_version_by_one_and_repeating_it_changes_nothing()
    {
        await using var scenario = await NewScenarioAsync();
        var id = scenario.NewTenantId();
        (await scenario.CreateAsync(id, "shop.example.test")).AssertExit(0);
        var created = await scenario.RowAsync(id);
        await using var factory = AdminScenario.CreateServer(scenario.Platform);
        using var client = factory.CreateClient().SignedInAs("requester");

        var readOnly = await scenario.RunAsync(["tenant", "read-only", id]);
        await RefreshAsync(factory);
        var row = await scenario.RowAsync(id);
        var snapshot = await scenario.SnapshotAsync();
        var again = await scenario.RunAsync(["tenant", "read-only", id]);

        readOnly.AssertExit(0);
        Assert.Equal([$"{id} status ok"], readOnly.Output);
        Assert.Equal("readOnly", row.Status);
        Assert.Equal(created.Version + 1, row.Version);
        Assert.Equal(HttpStatusCode.OK, await StatusAsync(client, "shop.example.test"));
        again.AssertExit(0);
        Assert.Equal([$"{id} status ok"], again.Output);
        Assert.Equal(snapshot, await scenario.SnapshotAsync());

        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task Resume_and_suspend_each_leave_the_read_only_status_and_raise_the_version_by_one()
    {
        await using var scenario = await NewScenarioAsync();
        var id = scenario.NewTenantId();
        (await scenario.CreateAsync(id, "shop.example.test")).AssertExit(0);

        (await scenario.RunAsync(["tenant", "read-only", id])).AssertExit(0);
        var readOnly = await scenario.RowAsync(id);
        (await scenario.RunAsync(["tenant", "resume", id])).AssertExit(0);
        var resumed = await scenario.RowAsync(id);
        (await scenario.RunAsync(["tenant", "read-only", id])).AssertExit(0);
        var readOnlyAgain = await scenario.RowAsync(id);
        (await scenario.RunAsync(["tenant", "suspend", id])).AssertExit(0);
        var suspended = await scenario.RowAsync(id);

        Assert.Equal("active", resumed.Status);
        Assert.Equal(readOnly.Version + 1, resumed.Version);
        Assert.Equal("readOnly", readOnlyAgain.Status);
        Assert.Equal("suspended", suspended.Status);
        Assert.Equal(readOnlyAgain.Version + 1, suspended.Version);

        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task Read_only_of_a_suspended_tenant_exits_1_and_an_unknown_tenant_exits_2_and_nothing_changes()
    {
        await using var scenario = await NewScenarioAsync();
        var id = scenario.NewTenantId();
        (await scenario.CreateAsync(id, "shop.example.test")).AssertExit(0);
        (await scenario.RunAsync(["tenant", "suspend", id])).AssertExit(0);
        var before = await scenario.SnapshotAsync();

        var suspended = await scenario.RunAsync(["tenant", "read-only", id]);
        var unknown = await scenario.RunAsync(["tenant", "read-only", "t-unknown"]);

        suspended.AssertExit(1);
        Assert.Equal([$"{id} status failed: {TenantStatus.SuspendedMessage}"], suspended.Output);
        unknown.AssertExit(2);
        Assert.Equal(["The tenant does not exist."], unknown.Error);
        Assert.Equal(before, await scenario.SnapshotAsync());
        Assert.Equal("suspended", (await scenario.RowAsync(id)).Status);
    }

    [Fact]
    public async Task List_prints_the_read_only_status()
    {
        await using var scenario = await NewScenarioAsync();
        var id = scenario.NewTenantId();
        (await scenario.CreateAsync(id, "shop.example.test")).AssertExit(0);
        (await scenario.RunAsync(["tenant", "read-only", id])).AssertExit(0);

        var result = await scenario.RunAsync(["tenant", "list"]);

        result.AssertExit(0);
        Assert.Equal([id, "readOnly"], Cells(result.Output[1]).Take(2));
    }

    [Fact]
    public async Task List_prints_every_tenant_in_id_order_with_status_hosts_and_schema_version_and_no_secret()
    {
        await using var scenario = await NewScenarioAsync();
        var ids = new[] { scenario.NewTenantId(), scenario.NewTenantId() }.Order(StringComparer.Ordinal).ToArray();
        (await scenario.CreateAsync(ids[0], "b.example.test", "a.example.test")).AssertExit(0);
        (await scenario.CreateAsync(ids[1], "c.example.test")).AssertExit(0);
        (await scenario.RunAsync(["tenant", "host", "add", ids[1], "d.example.test", "--site", "shop"], extra: AdminScenario.Directory)).AssertExit(0);
        (await scenario.RunAsync(["tenant", "suspend", ids[1]])).AssertExit(0);
        var first = await scenario.RowAsync(ids[0]);
        var second = await scenario.RowAsync(ids[1]);

        var result = await scenario.RunAsync(["tenant", "list"]);

        result.AssertExit(0);
        Assert.Equal(3, result.Output.Length);
        Assert.Equal(["id", "status", "hosts", "schema version", "preview of"], Cells(result.Output[0]));
        Assert.Equal([ids[0], "active", "a.example.test,b.example.test", first.SchemaVersion, "-"], Cells(result.Output[1]));
        Assert.Equal([ids[1], "suspended", "c.example.test,d.example.test (shop)", second.SchemaVersion, "-"], Cells(result.Output[2]));

        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task List_of_an_empty_directory_prints_only_the_header()
    {
        await using var scenario = await NewScenarioAsync();

        var result = await scenario.RunAsync(["tenant", "list"]);

        result.AssertExit(0);
        Assert.Equal(["id", "status", "hosts", "schema version", "preview of"], Cells(Assert.Single(result.Output)));
    }

    [Fact]
    public async Task Suspend_of_an_unknown_tenant_exits_2_and_resume_of_a_provisioning_tenant_exits_1_and_nothing_changes()
    {
        await using var scenario = await NewScenarioAsync();
        var id = scenario.NewTenantId();
        using var stop = new CancellationTokenSource();
        await scenario.RunAsync(AdminScenario.CreateArgs(id, "shop.example.test"), new CancelOnLineWriter(stop), stop);
        Assert.Equal("provisioning", (await scenario.RowAsync(id)).Status);
        var before = await scenario.SnapshotAsync();

        var unknown = await scenario.RunAsync(["tenant", "suspend", "t-unknown"]);
        var resume = await scenario.RunAsync(["tenant", "resume", id]);
        var suspend = await scenario.RunAsync(["tenant", "suspend", id]);

        unknown.AssertExit(2);
        Assert.Equal(["The tenant does not exist."], unknown.Error);
        resume.AssertExit(1);
        Assert.Contains("tenant create", Assert.Single(resume.Output), StringComparison.Ordinal);
        suspend.AssertExit(1);
        Assert.Equal(before, await scenario.SnapshotAsync());

        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task A_wrong_shape_exits_2_with_the_usage_and_the_commands_need_only_the_platform_setting()
    {
        await using var scenario = await NewScenarioAsync();

        var noId = await scenario.RunAsync(["tenant", "suspend"]);
        var extra = await scenario.RunAsync(["tenant", "list", "t-x"]);
        await using var unmigrated = await AdminScenario.NewAsync(database, migrate: false, CancellationToken);
        var noTables = await unmigrated.RunAsync(["tenant", "list"]);

        noId.AssertExit(2);
        Assert.StartsWith("Usage:", noId.Error[0], StringComparison.Ordinal);
        extra.AssertExit(2);
        Assert.StartsWith("Usage:", extra.Error[0], StringComparison.Ordinal);
        noTables.AssertExit(2);
        Assert.Contains("platform tables do not exist", noTables.Error[0], StringComparison.Ordinal);

        var onlyPlatform = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["DOTNET_ENVIRONMENT"] = "Testing",
                ["ConnectionStrings:PlatformSchema"] = scenario.Platform,
            })
            .Build();
        using var output = new StringWriter();
        using var error = new StringWriter();
        Assert.Equal(0, await AdminCommands.RunAsync(["tenant", "list"], onlyPlatform, output, error, CancellationToken));
    }

    private static async Task<HttpStatusCode> StatusAsync(HttpClient client, string host)
    {
        using var response = await client.SendAsync(Request("/api/me", host), CancellationToken);
        return response.StatusCode;
    }

    private static Task RefreshAsync(WebApplicationFactory<Program> factory) =>
        factory.Services.GetRequiredService<TenantDirectoryRefresh>().RefreshAsync(CancellationToken);

    private static string[] Cells(string line) => line.Split("  ", StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    private Task<AdminScenario> NewScenarioAsync() => AdminScenario.NewAsync(database, migrate: true, CancellationToken);
}
