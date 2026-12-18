using System.Globalization;
using Axis.Configuration.Modules;
using Axis.Configuration.Packages;
using Axis.Core.Telemetry;
using Axis.Data.Records;
using Axis.Hosting;
using Axis.Processes;
using Axis.Processes.Instances;
using Axis.Processes.Work;
using Axis.Studio;
using Axis.Tenancy;
using Axis.Tenancy.Keys;
using Axis.Tenancy.Platform;
using Axis.Tenancy.Realms;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Npgsql;

namespace Axis.Worker;

public static class WorkerServiceCollectionExtensions
{
    /// <summary>
    /// Registers the tenancy and processes services, the installed extension packages and the
    /// background service that runs the due work items of every tenant, and the health checks
    /// that <see cref="HostHealthEndpoints.MapHostHealth"/> serves. Under <c>Tenancy:Source=directory</c> the
    /// tenants are read from the tenant directory over <c>ConnectionStrings:Platform</c> once the worker runs, and again every
    /// <c>Tenancy:RefreshInterval</c>. Under <c>directory</c> the worker also holds one direct connection to the platform database, named <c>axis-worker-listen</c>,
    /// that runs <c>LISTEN axis_work</c>: a wake signal for a tenant runs its work at once, and the worker connects again when the connection drops. The dry run of an import fails a file with more data rows than
    /// <c>Data:ImportMaxRows</c>, which defaults to 10000. Every statement of a work item runs under <c>Worker:StatementTimeout</c>,
    /// which defaults to one minute. The tenant connection pools take their sizes from <c>Data:TenantPoolMaxSize</c>,
    /// <c>Data:TenantPoolMinSize</c> and <c>Data:TenantPoolIdleLifetime</c>. The worker deletes in-app notifications older than
    /// <c>Notifications:RetentionDays</c>, which defaults to 90. Only a worker
    /// that runs in Development sends connector calls to an <c>http</c> base URL. The worker sends the emails that
    /// <c>notify</c> steps staged over the SMTP server of the <c>Email</c> section, which a tenant's own <c>Email</c> block
    /// replaces whole. With no <c>Email:Smtp:Host</c> it sends none, and only a worker that runs in Development sends email
    /// with <c>Email:Smtp:UseTls</c> off. Only a worker that runs in Development exports telemetry to an endpoint that is not <c>https</c>. With <c>Extensions:Isolation</c> <c>process</c>, the default, the worker reads package manifests only and sends each attempt of a C# package to a runner of the package host at <c>Extensions:Runners:Dotnet</c>, whose network route is the worker's egress proxy on <c>Extensions:Runners:ProxyPort</c>, which defaults to 5311, and with <c>inProcess</c> it loads the C# packages itself. Either way it sends each attempt of a <c>node</c> package to a runner of the Node.js package host at <c>Extensions:Runners:Node</c>, because it cannot load JavaScript, and each attempt of a <c>python</c> package to a runner of the Python package host at <c>Extensions:Runners:Python</c>. It sends each attempt of an application's own package, in any language, to a runner of the application package host at <c>Extensions:Runners:Application</c>, with the built files of the call's release and the call's tenant. With <c>Extensions:ApplicationPackages</c> <c>true</c> the worker first asks the application package host at <c>Extensions:Runners:Application</c> whether it runs under gVisor, and stops when the answer is no or does not come within 10 seconds, see docs/reference/package-runners.md#an-applications-packages.
    /// With <c>Cell:Id</c> set the worker is part of a cell and needs <c>Tenancy:Source=directory</c>, <c>Cell:Region</c> and <c>Cell:TenantDomain</c>.
    /// A worker in a cell also measures the storage of each tenant every hour and counts the work items it runs and the emails it sends for each tenant per UTC day, in the platform database over <c>ConnectionStrings:Platform</c>. It also counts each tenant's enabled realm users and applications and copies its emails sent into the day's usage row every hour, reading the tenant's Studio folder under <c>Studio:ApplicationsPath</c> and creating none, and brings the first-login deny step of each tenant's realm in step with its <c>users</c> quota every hour. An email past the tenant's <c>emailsPerDay</c> quota waits until 00:00 UTC. The dry run or commit of an import waits for a <c>concurrentImports</c> lease of the tenant, and is due again in one second when none is free.
    /// </summary>
    /// <exception cref="InvalidOperationException">
    /// The tenant, worker, health or cell configuration is invalid, <c>Worker:StatementTimeout</c> is not a duration of at least one millisecond, <c>Worker:IdlePollCeiling</c> is below <c>Worker:PollInterval</c>, <c>Worker:MaxPathsAtOnce</c>, <c>Worker:MaxRepeatItems</c>, <c>Worker:MaxRepeatPasses</c>, <c>Worker:Concurrency</c> or <c>Worker:Quantum</c> is below 1, <c>Data:ImportMaxRows</c> or <c>Notifications:RetentionDays</c> is not an integer of at least 1, <c>Data:TenantPoolMaxSize</c>, <c>Data:TenantPoolMinSize</c> or <c>Data:TenantPoolIdleLifetime</c> is invalid, <c>Tenancy:Source</c> is unknown, <c>ConnectionStrings:Platform</c>, <c>Platform:SecretKey</c> or <c>Tenancy:RefreshInterval</c> is missing or invalid under
    /// <c>directory</c>, <c>ConnectionStrings:Platform</c> sets an SSL mode below <c>VerifyFull</c> or none under <c>directory</c> outside Development and Testing, <c>KeyService:Kind</c> is blank under <c>directory</c> outside Development and Testing, <c>Extensions:Isolation</c> is not <c>process</c> or <c>inProcess</c> or is <c>inProcess</c> outside Development, <c>Extensions:Runners:Dotnet</c>, <c>Extensions:Runners:Node</c>, <c>Extensions:Runners:Python</c> or <c>Extensions:Runners:Application</c> is not a <c>host:port</c>, <c>Extensions:ApplicationPackages</c> is not <c>true</c> or <c>false</c>, <c>Extensions:Runners:Application</c> is not set while <c>Extensions:ApplicationPackages</c> is <c>true</c>, <c>Extensions:Runners:ProxyPort</c> is not a whole number from 0 to 65535, <c>Extensions:Path</c> or <c>Modules:Path</c> names a folder that does not exist, the <c>Email</c> section is invalid, or outside Development an OTLP endpoint variable is set and is not an absolute <c>https</c> URL.
    /// </exception>
    public static IServiceCollection AddAxisWorker(this IServiceCollection services, IConfiguration configuration, IHostEnvironment environment)
    {
        ArgumentNullException.ThrowIfNull(configuration);

        var options = new WorkerOptions();
        configuration.GetSection(WorkerOptions.SectionName).Bind(options);
        if (options.LeaseDuration <= TimeSpan.Zero)
        {
            throw new InvalidOperationException($"'{WorkerOptions.SectionName}:{nameof(WorkerOptions.LeaseDuration)}' must be positive.");
        }

        if (options.PollInterval <= TimeSpan.Zero)
        {
            throw new InvalidOperationException($"'{WorkerOptions.SectionName}:{nameof(WorkerOptions.PollInterval)}' must be positive.");
        }

        if (options.IdlePollCeiling < options.PollInterval)
        {
            throw new InvalidOperationException($"'{WorkerOptions.SectionName}:{nameof(WorkerOptions.IdlePollCeiling)}' must be at least '{WorkerOptions.SectionName}:{nameof(WorkerOptions.PollInterval)}'.");
        }

        if (options.MetricsInterval <= TimeSpan.Zero)
        {
            throw new InvalidOperationException($"'{WorkerOptions.SectionName}:{nameof(WorkerOptions.MetricsInterval)}' must be positive.");
        }

        if (options.DeliveryAttempts < 1)
        {
            throw new InvalidOperationException($"'{WorkerOptions.SectionName}:{nameof(WorkerOptions.DeliveryAttempts)}' must be at least 1.");
        }

        if (options.MaxPathsAtOnce < 1)
        {
            throw new InvalidOperationException($"'{WorkerOptions.SectionName}:{nameof(WorkerOptions.MaxPathsAtOnce)}' must be at least 1.");
        }

        if (options.MaxRepeatItems < 1)
        {
            throw new InvalidOperationException($"'{WorkerOptions.SectionName}:{nameof(WorkerOptions.MaxRepeatItems)}' must be at least 1.");
        }

        if (options.MaxRepeatPasses < 1)
        {
            throw new InvalidOperationException($"'{WorkerOptions.SectionName}:{nameof(WorkerOptions.MaxRepeatPasses)}' must be at least 1.");
        }

        if (options.Concurrency < 1)
        {
            throw new InvalidOperationException($"'{WorkerOptions.SectionName}:{nameof(WorkerOptions.Concurrency)}' must be at least 1.");
        }

        if (options.Quantum < 1)
        {
            throw new InvalidOperationException($"'{WorkerOptions.SectionName}:{nameof(WorkerOptions.Quantum)}' must be at least 1.");
        }

        var statementTimeout = StatementTimeout.Read(configuration, "Worker:StatementTimeout", WorkItemSettings.DefaultStatementTimeout);
        var pool = TenantPoolSettings.Load(configuration);

        var health = HealthOptions.Load(configuration, "http://127.0.0.1:5208");

        // Read before any database work too, so a bad value stops the start.
        var isolation = PackageIsolation.Load(configuration, environment);
        services.AddSingleton(isolation);

        // Read before any database work too, so a bad value stops the start.
        var applicationPackages = ApplicationPackageSettings.Load(configuration);
        services.AddSingleton(applicationPackages);
        services.AddSingleton<ApplicationSandboxCheck>();

        var cell = CellOptions.Load(configuration);
        services.AddSingleton(cell);

        // Read before any database work too, so a bad value stops the start.
        var runtimeAddress = TenantRuntimeAddress.Load(configuration, cell);
        services.AddSingleton(QuotaDefaults.Load(configuration, cell));
        services.AddSingleton<TenantQuotas>();

        BackgroundTenantCatalog catalog;
        ITenantKeySource keySource;
        if (TenancySettings.Source(configuration) == TenancySource.Directory)
        {
            var platformConnectionString = configuration.GetConnectionString("Platform");
            if (string.IsNullOrWhiteSpace(platformConnectionString))
            {
                throw new InvalidOperationException("ConnectionStrings:Platform is required when Tenancy:Source is 'directory'.");
            }

            DatabaseTlsRequirement.Require(environment, "ConnectionStrings:Platform", platformConnectionString);

            // Read first, so a bad value stops the start even when the database is not there.
            var refreshInterval = TenancySettings.RefreshInterval(configuration);

            var cipher = TenantSecretCipher.Load(configuration, environment);
            services.AddSingleton(cipher);

            // The worker reads the directory when it runs, retries until a read works, and reads it again every
            // refresh interval. It ignores a Tenants section.
            catalog = BackgroundTenantCatalog.FromDirectory(
                platformConnectionString,
                cipher,
                refreshInterval,
                configuration.GetSection(TenantOptions.SectionName).Exists(),
                runtimeAddress);
            keySource = new DirectoryTenantKeySource(platformConnectionString, cipher);

            // Listens for the wake signals of the server and the publisher, on one direct connection that does not use a pool.
            services.AddHostedService(provider => new WakeSignalListener(
                platformConnectionString,
                provider.GetRequiredService<WakeSignals>(),
                provider.GetRequiredService<WorkerOptions>(),
                provider.GetRequiredService<ILogger<WakeSignalListener>>()));

            // A cell always reads the directory, so its usage and its daily email count are written to the same platform database.
            if (cell.IsCell)
            {
                var platform = NpgsqlDataSource.Create(platformConnectionString);
                services.AddSingleton(new TenantUsageStore(platform));
                services.AddSingleton(new TenantDailyCounterStore(platform));
                services.AddSingleton<IEmailQuota, CellEmailQuota>();
                services.AddSingleton<IPackageRunTime, CellPackageRunTime>();
                services.AddSingleton(provider => new TenantLeases(platform, provider.GetRequiredService<ILogger<TenantLeases>>()));
                services.AddSingleton<IImportLeases, CellImportLeases>();
                services.AddSingleton<ICallLeases, CellCallLeases>();
                services.AddSingleton<IWorkItemUsage, CellWorkItemUsage>();
                services.AddHttpClient(nameof(RealmUsersQuota), client => client.Timeout = TimeSpan.FromSeconds(30));

                // Counts each tenant's applications in its Studio folder, see docs/reference/tenant-quotas.md#usage. The worker reads the folder and never creates or writes one.
                services.AddSingleton(StudioOptions.Load(configuration, environment.ContentRootPath, cell));
            }
        }
        else
        {
            catalog = BackgroundTenantCatalog.Loaded(ConfigurationTenantCatalog.Load(configuration, environment));
            keySource = new ConfigurationTenantKeySource(configuration);
        }

        services.AddWorkerTelemetry(configuration, environment);
        services.AddTenancy(catalog, pool);
        services.AddTenantKeys(keySource);
        services.AddSingleton<SensitiveValues>();
        services.AddSingleton(catalog);
        services.AddExtensionPackages(configuration, environment, isolation.InProcess ? PackageLoadMode.Run : PackageLoadMode.MetadataOnly);
        services.AddModules(configuration, environment);
        services.AddProcesses(environment.IsDevelopment(), environment.IsDevelopment(), options.DeliveryAttempts, new PathLimits(options.MaxPathsAtOnce, options.MaxRepeatItems, options.MaxRepeatPasses), statementTimeout, ImportMaxRows(configuration), EmailDefaults.Load(configuration));
        services.AddPackageRunners(isolation);

        services.AddSingleton(options);
        services.AddSingleton<WakeSignals>();
        services.AddSingleton(new NotificationOptions { RetentionDays = RetentionDays(configuration) });
        services.AddSingleton(health);
        services.TryAddSingleton(TimeProvider.System);
        services.AddSingleton<WorkerHealth>();
        services.AddHealthChecks()
            .AddCheck<WorkerLoopHealthCheck>("loop", tags: [HostHealthEndpoints.LiveTag, HostHealthEndpoints.ReadyTag])
            .AddCheck<TenantDirectoryHealthCheck>("directory", tags: [HostHealthEndpoints.ReadyTag])
            .AddCheck<TenantMigrationsHealthCheck>("migrations", tags: [HostHealthEndpoints.ReadyTag]);
        services.AddSingleton<StartupCheckState>();
        services.AddSingleton<AxisGauges>();
        services.AddSingleton<WorkerGauges>();
        services.AddMetrics();
        services.AddSingleton<WorkerPollMetrics>();
        services.AddHostedService<WorkerService>();
        services.AddHostedService<WorkerMetricsService>();
        return services;
    }

    private static int ImportMaxRows(IConfiguration configuration)
    {
        const string setting = "Data:ImportMaxRows";
        if (configuration[setting] is not { Length: > 0 } text)
        {
            return 10000;
        }

        return int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var rows) && rows >= 1
            ? rows
            : throw new InvalidOperationException($"'{setting}' must be an integer of at least 1.");
    }

    private static int RetentionDays(IConfiguration configuration)
    {
        const string setting = "Notifications:RetentionDays";
        if (configuration[setting] is not { Length: > 0 } text)
        {
            return 90;
        }

        return int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var days) && days >= 1
            ? days
            : throw new InvalidOperationException($"'{setting}' must be an integer of at least 1.");
    }
}
