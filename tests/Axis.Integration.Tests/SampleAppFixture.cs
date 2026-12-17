using System.Globalization;
using System.Net;
using System.Text.Json;
using Axis.Configuration.Packages;
using Axis.Configuration.Releases;
using Axis.Configuration.Storage;
using Axis.Configuration.Tests;
using Axis.PackageHost;
using Axis.Processes.Instances;
using Axis.Processes.Work;
using Axis.PurchasingStub;
using Axis.Server.Tests;
using Axis.Worker;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Hosting.Internal;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// One tenant database, <c>a</c>, served by the real server on host <c>a.example.test</c>. The
/// server migrates it and activates the purchase request sample through <c>ActivateOnStartup</c>,
/// so the sample's department seeds are applied as well. The test authentication scheme signs in
/// <c>requester</c> and <c>employee</c>, two employees, <c>manager-2</c>, the Operations manager, <c>manager</c>, the
/// Engineering manager, and <c>finance-reviewer</c> and <c>reviewer</c>, two finance reviewers. <c>platform-operator</c> holds only the role that
/// <c>Console:OperatorRole</c> names, so it is the operator of the console with no grant in the sample. The fixture also holds the worker's services for the tenant, with the host never
/// started, so a test runs the work items itself. A test can instead start real worker hosts with
/// <see cref="StartWorkerAsync"/>, and stop them to stand for a worker that is down.
/// The purchasing system stub runs in process over <c>http</c>. The workers run in Development, the
/// only environment that lets a connector call an <c>http</c> URL, and their purchasing bindings
/// point at the stub. The server runs as Testing, so it would not load the development settings,
/// and its bindings hold an <c>https</c> placeholder: it only checks them when it activates the
/// sample, and never calls the stub.
/// Every worker sends its <c>node</c> calls to a package host in this process, over a copy of the sample packages with
/// <c>payment-terms</c> installed, see docs/reference/extension-packages.md#sample-and-test-packages. The fixture needs
/// Node.js and npm on the path. The server's <c>Extensions:Path</c> stays the metadata-only <see cref="SamplePackages.Path"/>.
/// </summary>
public sealed class SampleAppFixture : IAsyncLifetime
{
    public const string Tenant = "a";

    public const string Host = "a.example.test";

    /// <summary>The id of the seeded Operations department, whose head is <c>manager-2</c>.</summary>
    public static readonly Guid Operations = Guid.Parse("d1b09f14-34f5-4831-9708-158361c860df");

    /// <summary>The id of the seeded Engineering department, whose head is <c>manager</c>.</summary>
    public static readonly Guid Engineering = Guid.Parse("949c1d11-aaba-44aa-b0d1-6c9d659d6bd5");

    private static readonly string _appFolder = Path.Combine(AppContext.BaseDirectory, "Samples", "purchase-requests");

    private const string App = "/api/apps/PurchaseRequests";

    private static readonly TimeSpan _lease = TimeSpan.FromSeconds(30);

    private readonly PostgreSqlFixture _database = new();
    private WebApplication? _purchasing;
    private string? _purchasingUrl;
    private string? _connectionString;
    private NpgsqlDataSource? _dataSource;
    private WebApplicationFactory<Program>? _factory;
    private ServiceProvider? _services;
    private TemporaryFolder? _extensions;
    private TestPackageHost? _packageHost;

    /// <summary>A new client of the server with its own cookies. The caller disposes it.</summary>
    public HttpClient CreateClient() =>
        (_factory ?? throw new InvalidOperationException("The test host is not started.")).CreateClient();

    /// <summary>The address of the purchasing system stub, such as <c>http://127.0.0.1:41234</c>.</summary>
    public string PurchasingUrl => _purchasingUrl ?? throw new InvalidOperationException("The fixture is not initialized.");

    /// <summary>The copy of the sample packages with <c>payment-terms</c> installed, which the fixture's package host runs.</summary>
    internal string InstalledPackagesPath => _extensions?.Path ?? throw new InvalidOperationException("The fixture is not initialized.");

    public async ValueTask InitializeAsync()
    {
        _extensions = new TemporaryFolder();
        _packageHost = await TestPackageHost.StartOnSamplesAsync(_extensions.Path, CancellationToken);

        _purchasing = PurchasingStubApp.Create(["--urls", "http://127.0.0.1:0"]);
        await _purchasing.StartAsync(CancellationToken);
        _purchasingUrl = _purchasing.Services.GetRequiredService<IServer>().Features.GetRequiredFeature<IServerAddressesFeature>().Addresses.Single();

        await _database.InitializeAsync();
        _connectionString = await _database.CreateDatabaseAsync("sample_a");
        _dataSource = NpgsqlDataSource.Create(_connectionString);
        _factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseTestPlatform(_connectionString);
            builder.UseSetting($"Tenants:{Tenant}:Hosts:0", Host);
            builder.UseSetting($"Tenants:{Tenant}:ConnectionString", PostgreSqlServer.RuntimeConnectionString(_connectionString));
            builder.UseSetting($"Tenants:{Tenant}:SchemaConnectionString", _connectionString);
            builder.UseTestOidc(Tenant);
            builder.UseSetting($"Tenants:{Tenant}:Bindings:PurchasingSystemUrl:Kind", "url");
            builder.UseSetting($"Tenants:{Tenant}:Bindings:PurchasingSystemUrl:Value", "https://purchasing.example.test");
            foreach (var (key, value) in PurchasingBindings.Settings(Tenant))
            {
                builder.UseSetting(key, value);
            }
            foreach (var (key, value) in CompanyBindings.Settings(Tenant))
            {
                builder.UseSetting(key, value);
            }
            builder.UseSetting("Extensions:Path", SamplePackages.Path);
            builder.UseSetting("Modules:Path", SampleModules.Path);
            builder.UseSetting("ActivateOnStartup:0", _appFolder);
            builder.UseSetting("Console:OperatorRole", "platform-operator");
            builder.UseTestAuthentication(
                new TestIdentity("requester", "Requester User", "employee"),
                new TestIdentity("employee", "Employee User", "employee"),
                new TestIdentity("manager-2", "Manager 2 User", "department-manager"),
                new TestIdentity("manager", "Manager User", "department-manager"),
                new TestIdentity("finance-reviewer", "Finance Reviewer User", "finance-reviewer"),
                new TestIdentity("reviewer", "Reviewer User", "finance-reviewer"),
                new TestIdentity("operator", "Operator User", "operator"),
                new TestIdentity("khanh", "Khanh Operator Reviewer", "operator", "finance-reviewer"),
                new TestIdentity("platform-operator", "Platform Operator User", "platform-operator"));
        });

        // Creating a client starts the server, which migrates the database and activates the sample first.
        _factory.CreateClient().Dispose();

        _services = BuildWorker(new Dictionary<string, string?>());
    }

    public async ValueTask DisposeAsync()
    {
        if (_factory is not null)
        {
            await _factory.DisposeAsync();
        }

        if (_services is not null)
        {
            await _services.DisposeAsync();
        }

        if (_dataSource is not null)
        {
            await _dataSource.DisposeAsync();
        }

        if (_packageHost is not null)
        {
            await _packageHost.DisposeAsync();
        }

        _extensions?.Dispose();

        await _database.DisposeAsync();

        if (_purchasing is not null)
        {
            await _purchasing.DisposeAsync();
        }
    }

    /// <summary>Claims and runs the tenant's due work items until none is left, and returns how many it ran.</summary>
    public async Task<int> RunUntilIdleAsync(CancellationToken cancellationToken)
    {
        var runner = (_services ?? throw new InvalidOperationException("The fixture is not initialized.")).GetRequiredService<WorkItemRunner>();
        var ran = 0;
        while (await runner.RunNextAsync(Tenant, _lease, cancellationToken))
        {
            ran++;
        }

        return ran;
    }

    /// <summary>
    /// Claims and runs the tenant's due <c>process.step</c> work items until none is left or <paramref name="limit"/>
    /// have run, and returns how many it ran. A staged connector call is not sent, because its work item is of another kind.
    /// </summary>
    public async Task<int> RunStepsUntilIdleAsync(CancellationToken cancellationToken, int limit = int.MaxValue)
    {
        var runner = (_services ?? throw new InvalidOperationException("The fixture is not initialized.")).GetRequiredService<WorkItemRunner>();
        await using var connection = await OpenConnectionAsync();
        var ran = 0;
        while (ran < limit
            && await WorkItemQueue.ClaimAsync(connection, Tenant, [ProcessStarts.StepWorkItemKind], _lease, cancellationToken) is { } item)
        {
            await runner.ExecuteAsync(item, cancellationToken);
            ran++;
        }

        return ran;
    }

    /// <summary>
    /// Claims and runs the tenant's due work items of the given <paramref name="kinds"/> until none is left, and
    /// returns how many it ran. Work items of other kinds, such as a staged package call, are left due.
    /// </summary>
    public Task<int> RunKindsUntilIdleAsync(CancellationToken cancellationToken, params string[] kinds) =>
        RunKindsUntilIdleAsync((_services ?? throw new InvalidOperationException("The fixture is not initialized.")).GetRequiredService<WorkItemRunner>(), cancellationToken, kinds);

    /// <summary>
    /// Claims and runs the tenant's due work items of the given <paramref name="kinds"/> on <paramref name="runner"/>,
    /// the runner of a worker that <see cref="BuildWorker"/> built, until none is left, and returns how many it ran.
    /// </summary>
    internal async Task<int> RunKindsUntilIdleAsync(WorkItemRunner runner, CancellationToken cancellationToken, params string[] kinds)
    {
        await using var connection = await OpenConnectionAsync();
        var ran = 0;
        while (await WorkItemQueue.ClaimAsync(connection, Tenant, kinds, _lease, cancellationToken) is { } item)
        {
            await runner.ExecuteAsync(item, cancellationToken);
            ran++;
        }

        return ran;
    }

    /// <summary>
    /// Starts a worker host for the tenant, with a two second lease, that logs to <paramref name="logs"/>.
    /// The caller stops and disposes it.
    /// </summary>
    internal async Task<IHost> StartWorkerAsync(LogCollector logs)
    {
        var builder = Microsoft.Extensions.Hosting.Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = "Development" });

        // In Development the host would also read appsettings.Development.json and user secrets,
        // which could add a default tenant this fixture cannot reach.
        builder.Configuration.Sources.Clear();
        var settings = WorkerTenantSettings();
        settings["Worker:PollInterval"] = "00:00:00.05";
        settings["Worker:IdlePollCeiling"] = "00:00:00.05";
        settings["Worker:LeaseDuration"] = "00:00:02";
        builder.Configuration.AddInMemoryCollection(settings);
        builder.Logging.ClearProviders();
        builder.Logging.AddProvider(logs);
        builder.Services.AddAxisWorker(builder.Configuration, builder.Environment);
        var host = builder.Build();
        await host.StartAsync(CancellationToken);
        return host;
    }

    /// <summary>
    /// Builds a worker's services for the tenant, in Development and with its host never started. Its
    /// settings are those of <see cref="WorkerTenantSettings"/>, which <paramref name="extra"/> adds to or replaces.
    /// The caller disposes it.
    /// </summary>
    internal ServiceProvider BuildWorker(IReadOnlyDictionary<string, string?> extra)
    {
        var values = WorkerTenantSettings();
        foreach (var (key, value) in extra)
        {
            values[key] = value;
        }

        var settings = new ConfigurationBuilder().AddInMemoryCollection(values).Build();
        return new ServiceCollection().AddLogging().AddAxisWorker(settings, new HostingEnvironment { EnvironmentName = "Development", ContentRootPath = AppContext.BaseDirectory }).BuildServiceProvider();
    }

    /// <summary>The worker's settings for the tenant, with its purchasing bindings pointing at the stub.</summary>
    private Dictionary<string, string?> WorkerTenantSettings()
    {
        var settings = new Dictionary<string, string?>
        {
            ["Extensions:Path"] = SamplePackages.Path,
            ["Extensions:Isolation"] = "inProcess",
            [PackageIsolation.NodeRunnerSetting] = (_packageHost ?? throw new InvalidOperationException("The fixture is not initialized.")).Address,
            [PackageIsolation.ProxySetting] = "0",
            [$"Tenants:{Tenant}:Hosts:0"] = Host,
            [$"Tenants:{Tenant}:ConnectionString"] = PostgreSqlServer.RuntimeConnectionString(ConnectionString),
            [$"Tenants:{Tenant}:Bindings:PurchasingSystemUrl:Kind"] = "url",
            [$"Tenants:{Tenant}:Bindings:PurchasingSystemUrl:Value"] = PurchasingUrl,
        };
        foreach (var (key, value) in PurchasingBindings.Settings(Tenant, $"{PurchasingUrl}/oauth/token", $"{PurchasingUrl}/webhooks/purchase-request-approved"))
        {
            settings[key] = value;
        }

        return settings;
    }

    /// <summary>Creates a draft Operations request with one line item of <paramref name="unitPrice"/>, and returns its id.</summary>
    public static Task<Guid> CreateRequestAsync(HttpClient client, decimal unitPrice) =>
        CreateRequestAsync(client, unitPrice, Operations);

    /// <summary>
    /// Creates a draft request in <paramref name="department"/> with one line item of <paramref name="unitPrice"/>,
    /// and returns its id.
    /// </summary>
    public static Task<Guid> CreateRequestAsync(HttpClient client, decimal unitPrice, Guid department) =>
        CreateRequestAsync(client, department, ("Desk", 1, unitPrice));

    /// <summary>Creates a draft request in <paramref name="department"/> with the line items <paramref name="lines"/>, and returns its id.</summary>
    public static async Task<Guid> CreateRequestAsync(HttpClient client, Guid department, params (string Description, int Quantity, decimal UnitPrice)[] lines)
    {
        var lineItems = string.Join(
            ", ",
            lines.Select(line => $$"""{ "description": "{{line.Description}}", "quantity": {{line.Quantity}}, "unitPrice": {{line.UnitPrice.ToString(CultureInfo.InvariantCulture)}} }"""));
        using var response = await SendAsync(
            client,
            HttpMethod.Post,
            $"{App}/entities/PurchaseRequest/records",
            $$"""
            {
              "values": {
                "title": "Request {{Guid.NewGuid():N}}",
                "status": "draft",
                "department": "{{department:D}}",
                "lineItems": [{{lineItems}}]
              }
            }
            """);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return await ReadIdAsync(response);
    }

    /// <summary>Starts the approval process for the request <paramref name="subjectId"/>, and returns the instance id.</summary>
    public static async Task<Guid> StartAsync(HttpClient client, Guid subjectId)
    {
        using var response = await SendAsync(
            client,
            HttpMethod.Post,
            $"{App}/processes/PurchaseRequestApproval/instances",
            $$"""{ "subjectId": "{{subjectId:D}}" }""");
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return await ReadIdAsync(response);
    }

    /// <summary>Completes the task <paramref name="taskId"/> with the JSON <paramref name="body"/>. The caller disposes the response.</summary>
    public static Task<HttpResponseMessage> CompleteAsync(HttpClient client, Guid taskId, string body) =>
        SendAsync(client, HttpMethod.Post, $"{App}/tasks/{taskId:D}/complete", body);

    /// <summary>Cancels the approval instance <paramref name="instanceId"/> with the JSON <paramref name="body"/>. The caller disposes the response.</summary>
    public static Task<HttpResponseMessage> CancelAsync(HttpClient client, Guid instanceId, string body) =>
        SendAsync(client, HttpMethod.Post, $"{App}/processes/PurchaseRequestApproval/instances/{instanceId:D}/cancel", body);

    /// <summary>Cancels the task <paramref name="taskId"/> of the approval instance <paramref name="instanceId"/> with the JSON <paramref name="body"/>. The caller disposes the response.</summary>
    public static Task<HttpResponseMessage> CancelTaskAsync(HttpClient client, Guid instanceId, Guid taskId, string body) =>
        SendAsync(client, HttpMethod.Post, $"{App}/processes/PurchaseRequestApproval/instances/{instanceId:D}/tasks/{taskId:D}/cancel", body);

    /// <summary>Retries the failed approval instance <paramref name="instanceId"/> with the JSON <paramref name="body"/>. The caller disposes the response.</summary>
    public static Task<HttpResponseMessage> RetryAsync(HttpClient client, Guid instanceId, string body) =>
        SendAsync(client, HttpMethod.Post, $"{App}/processes/PurchaseRequestApproval/instances/{instanceId:D}/retry", body);

    /// <summary>Resolves the connector or package call <paramref name="callId"/> of the approval instance <paramref name="instanceId"/> with the JSON <paramref name="body"/>. The caller disposes the response.</summary>
    public static Task<HttpResponseMessage> ResolveAsync(HttpClient client, Guid instanceId, Guid callId, string body) =>
        SendAsync(client, HttpMethod.Post, $"{App}/processes/PurchaseRequestApproval/instances/{instanceId:D}/calls/{callId:D}/resolve", body);

    /// <summary>The request's number and purchase order number, read through the record API.</summary>
    public static async Task<(string Number, string? PurchaseOrderNumber)> NumbersAsync(HttpClient client, Guid subject)
    {
        using var request = RecordApiFixture.Request(HttpMethod.Get, $"{App}/entities/PurchaseRequest/records/{subject:D}", Host);
        using var response = await client.SendAsync(request, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));
        var values = body.RootElement.GetProperty("values");
        return (
            values.GetProperty("number").GetString()!,
            values.TryGetProperty("purchaseOrderNumber", out var order) ? order.GetString() : null);
    }

    /// <summary>The order numbers that the purchasing system stub holds for the request <paramref name="requestNumber"/>.</summary>
    public async Task<IReadOnlyList<string?>> OrdersAsync(string requestNumber)
    {
        using var client = new HttpClient { BaseAddress = new Uri(PurchasingUrl) };
        using var body = JsonDocument.Parse(await client.GetStringAsync("/purchase-orders", CancellationToken));
        return [.. body.RootElement.EnumerateArray()
            .Where(order => order.GetProperty("requestNumber").GetString() == requestNumber)
            .Select(order => order.GetProperty("orderNumber").GetString())];
    }

    /// <summary>The orders that the purchasing system stub holds for the request <paramref name="requestNumber"/>, as the stub lists them.</summary>
    public async Task<IReadOnlyList<JsonElement>> PurchaseOrdersAsync(string requestNumber)
    {
        using var client = new HttpClient { BaseAddress = new Uri(PurchasingUrl) };
        using var body = JsonDocument.Parse(await client.GetStringAsync("/purchase-orders", CancellationToken));
        return [.. body.RootElement.EnumerateArray()
            .Where(order => order.GetProperty("requestNumber").GetString() == requestNumber)
            .Select(order => order.Clone())];
    }

    /// <summary>The connection string of the tenant database's owner, <see cref="PostgreSqlServer.SchemaRole"/>.</summary>
    public string ConnectionString => _connectionString ?? throw new InvalidOperationException("The fixture is not initialized.");

    /// <summary>
    /// Runs <paramref name="sql"/> on the tenant database, a <c>SELECT count(*)</c>, as the PostgreSQL superuser,
    /// which is the only role that sees or ends the sessions of other roles.
    /// </summary>
    public async Task<long> AdminCountAsync(string sql) =>
        (long)(await PostgreSqlServer.AdminScalarAsync(ConnectionString, sql, CancellationToken))!;

    /// <summary>Runs <paramref name="sql"/> on the tenant database, a <c>SELECT count(*)</c>, with the named parameters.</summary>
    public async Task<long> CountAsync(string sql, params (string Name, object Value)[] parameters) =>
        (long)(await ScalarAsync(sql, parameters))!;

    /// <summary>Runs <paramref name="sql"/> on the tenant database with the named parameters, and returns the first column of the first row.</summary>
    public async Task<object?> ScalarAsync(string sql, params (string Name, object Value)[] parameters)
    {
        await using var command = (_dataSource ?? throw new InvalidOperationException("The fixture is not initialized.")).CreateCommand(sql);
        foreach (var (name, value) in parameters)
        {
            command.Parameters.AddWithValue(name, value);
        }

        var result = await command.ExecuteScalarAsync(CancellationToken);
        return result is DBNull ? null : result;
    }

    /// <summary>Opens a new connection to the tenant database. The caller disposes it.</summary>
    public ValueTask<NpgsqlConnection> OpenConnectionAsync() =>
        (_dataSource ?? throw new InvalidOperationException("The fixture is not initialized.")).OpenConnectionAsync(CancellationToken);

    /// <summary>The id of the sample's active release in the tenant.</summary>
    public async Task<Guid> ActiveReleaseIdAsync(CancellationToken cancellationToken)
    {
        await using var configuration = new ConfigurationDbContext(
            new DbContextOptionsBuilder<ConfigurationDbContext>().UseNpgsql(_connectionString).Options);
        var active = await new ActiveReleaseStore(configuration).FindByNameAsync("PurchaseRequests", cancellationToken);
        Assert.NotNull(active);
        return active.ReleaseId;
    }

    /// <summary>The id, state and release of each process instance of the record <paramref name="subjectId"/>, oldest first.</summary>
    public async Task<IReadOnlyList<InstanceRow>> InstancesAsync(Guid subjectId)
    {
        await using var command = (_dataSource ?? throw new InvalidOperationException("The fixture is not initialized.")).CreateCommand(
            "SELECT id, state, release_id FROM axis.process_instances WHERE subject_id = @subject ORDER BY created_at, id");
        command.Parameters.AddWithValue("subject", subjectId);
        var rows = new List<InstanceRow>();
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            rows.Add(new InstanceRow(reader.GetGuid(0), reader.GetString(1), reader.GetGuid(2)));
        }

        return rows;
    }

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    private static async Task<HttpResponseMessage> SendAsync(HttpClient client, HttpMethod method, string path, string body)
    {
        using var request = RecordApiFixture.Request(method, path, Host, body);
        return await client.SendAsync(request, CancellationToken);
    }

    private static async Task<Guid> ReadIdAsync(HttpResponseMessage response)
    {
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));
        return body.RootElement.GetProperty("id").GetGuid();
    }
}

/// <summary>A process instance's id, state and the release it is pinned to.</summary>
public sealed record InstanceRow(Guid Id, string State, Guid ReleaseId);
