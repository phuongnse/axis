using Axis.Configuration.Modules;
using Axis.Configuration.Packages;
using Axis.Configuration.Templates;
using Axis.Data;
using Axis.Data.Engine;
using Axis.Data.Records;
using Axis.Hosting.Problems;
using Axis.Presentation.Sites;
using Axis.Presentation.Texts;
using Axis.Processes.Storage;
using Axis.Server.Applications;
using Axis.Server.Authentication;
using Axis.Server.CellApi;
using Axis.Server.Console;
using Axis.Server.DataSources;
using Axis.Server.Endpoints;
using Axis.Server.Exports;
using Axis.Server.Files;
using Axis.Server.Health;
using Axis.Server.Http;
using Axis.Server.Mcp;
using Axis.Server.Presentation;
using Axis.Server.Processes;
using Axis.Server.Records;
using Axis.Server.Studio;
using Axis.Server.Telemetry;
using Axis.Server.Tenancy;
using Axis.Server.Users;
using Axis.Studio;
using Axis.Tenancy;
using Axis.Tenancy.Keys;
using Axis.Tenancy.Platform;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.DataProtection.KeyManagement;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Npgsql;

var builder = WebApplication.CreateBuilder(args);

// A file in /run/secrets, named as a setting in its environment variable form, wins over the variable.
builder.Configuration.AddKeyPerFile("/run/secrets", optional: true);

var platformConnectionString = builder.Configuration.GetConnectionString("Platform");
if (string.IsNullOrWhiteSpace(platformConnectionString))
{
    throw new InvalidOperationException("Connection string 'Platform' is not configured.");
}

// Read before any database work, so a bad value stops the start.
var forwardedHeaders = ForwardedHeadersSettings.Load(builder.Configuration);
builder.Services.PostConfigure<ForwardedHeadersOptions>(forwardedHeaders.Apply);

// Read before any database work too, so a bad value stops the start.
var rateLimits = RateLimitSettings.Load(builder.Configuration);
builder.Services.AddSingleton(rateLimits);
builder.Services.AddSingleton<RateLimitRefusals>();
builder.Services.AddRateLimiter(_ => { });
builder.Services.AddOptions<RateLimiterOptions>().Configure<RateLimitSettings, RateLimitRefusals>(RateLimits.Configure);

// Read before any database work too, so a bad value stops the start. Only Development may run packages in the worker, see docs/reference/extension-packages.md#loading.
PackageIsolation.Check(builder.Configuration, builder.Environment);

// Read before any database work too, so a bad value stops the start.
var cell = CellOptions.Load(builder.Configuration);

// Only the Internal endpoint asks for a client certificate. The public endpoints never do.
var internalListener = CellInternalListener.Load(builder.Configuration, cell);
if (internalListener is not null)
{
    builder.WebHost.ConfigureKestrel((context, kestrel) => kestrel
        .Configure(context.Configuration.GetSection("Kestrel"), reloadOnChange: false)
        .Endpoint(CellInternalListener.EndpointName, endpoint => internalListener.Apply(endpoint.HttpsOptions)));
}

var runtimeAddress = TenantRuntimeAddress.Load(builder.Configuration, cell);
builder.Services.AddSingleton(cell);
builder.Services.AddSingleton(new CellHosts(cell));

// A cell with a console or internal host reads the address of the operator realm, so a missing setting stops the start.
var operatorRealm = CellOperator.Load(builder.Configuration, cell, builder.Environment);
builder.Services.AddSingleton(QuotaDefaults.Load(builder.Configuration, cell));
builder.Services.AddSingleton<TenantQuotas>();

// Both sources need the schema connection, a reader role and the key, so a missing setting stops the start
// before any database work.
var platformSchemaConnectionString = builder.Configuration.GetConnectionString("PlatformSchema");
if (string.IsNullOrWhiteSpace(platformSchemaConnectionString))
{
    throw new InvalidOperationException("Connection string 'PlatformSchema' is not configured.");
}

// Read before any database work, so a connection without full certificate checks stops the start.
DatabaseTlsRequirement.Require(builder.Environment, "ConnectionStrings:Platform", platformConnectionString);
DatabaseTlsRequirement.Require(builder.Environment, "ConnectionStrings:PlatformSchema", platformSchemaConnectionString);

var readerRole = new NpgsqlConnectionStringBuilder(platformConnectionString).Username;
if (string.IsNullOrWhiteSpace(readerRole))
{
    throw new InvalidOperationException("Connection string 'Platform' must name a user.");
}

if (string.Equals(readerRole, new NpgsqlConnectionStringBuilder(platformSchemaConnectionString).Username, StringComparison.Ordinal))
{
    throw new InvalidOperationException(
        "Connection strings 'Platform' and 'PlatformSchema' name the same user. They must be different roles.");
}

// The provisioning API's writes that need no job open this role's connection for the write alone, see CellPlatformWriter.
builder.Services.AddSingleton(new CellPlatformWriter(platformSchemaConnectionString));

// The route that lists a tenant's administrators opens the tenant database of a suspended tenant too, see CellTenantDatabases.
builder.Services.AddSingleton(new CellTenantDatabases(TenantDatabaseTls.From(platformConnectionString), runtimeAddress));

// A download of a tenant export streams the ZIP from this storage. Without the settings the server starts and only a download answers 503.
builder.Services.AddSingleton(new CellExportStorage(Axis.Administration.CellBackupStorage.Read(builder.Configuration, Axis.Administration.CellBackupStorage.ExportSection, out _)));

var cipher = TenantSecretCipher.Load(builder.Configuration, builder.Environment);
builder.Services.AddSingleton(cipher);
var platformMigration = new PlatformMigrationOptions(platformSchemaConnectionString, readerRole);

// Under directory, the platform migrations and the first directory load run now, before the services are
// built, because sign-in registers one client per tenant. Under configuration, the migrations run as a hosted
// service. Either way the platform migrations run before anything else reads the platform tables.
ITenantCatalog tenants;
var directorySource = TenancySettings.Source(builder.Configuration) == TenancySource.Directory;
if (directorySource)
{
    // Read first, so a bad value stops the start even when the database is not there.
    var refreshInterval = TenancySettings.RefreshInterval(builder.Configuration);

    // Activation needs schema connections, which the directory source does not give. Axis.Admin activates releases.
    var activateOnStartup = builder.Configuration.GetSection(StartupActivationOptions.SectionName).Get<string[]>() ?? [];
    if (activateOnStartup.Any(folder => !string.IsNullOrWhiteSpace(folder)))
    {
        throw new InvalidOperationException(
            "ActivateOnStartup must be empty when Tenancy:Source is 'directory'. Activate releases with Axis.Admin.");
    }

    await PlatformMigration.ApplyAsync(platformMigration, CancellationToken.None);
    var loaded = await DirectoryTenantCatalog.LoadAsync(platformConnectionString, cipher, CancellationToken.None, runtimeAddress);

    // The server serves a tenant only on its own schema version. Axis.Admin migrate brings a tenant there.
    var otherSchema = loaded.OnOtherSchemaVersion(TenantSchemaVersion.Current);

    // The tenants served at start count as checked: the release check runs the role check on them before the server listens.
    var directory = new TenantDirectoryCatalog(loaded.Withhold(otherSchema));
    tenants = directory;

    // Registered first, so it logs before the release check runs.
    builder.Services.AddSingleton(directory);
    builder.Services.AddSingleton<TenantDirectoryRefreshStatus>();
    builder.Services.AddSingleton(new TenantDirectoryRefreshOptions(platformConnectionString, refreshInterval, runtimeAddress));
    builder.Services.AddSingleton<TenantDirectoryRefresh>();
    builder.Services.AddHostedService(sp => sp.GetRequiredService<TenantDirectoryRefresh>());
    builder.Services.AddSingleton(new TenantDirectoryStart(
        readerRole,
        tenants.Tenants.Count,
        builder.Configuration.GetSection(TenantOptions.SectionName).Exists(),
        otherSchema));
    builder.Services.AddHostedService<TenantDirectoryStartLog>();
}
else
{
    // The first hosted service. It migrates in StartingAsync, as StartupActivation does, and the host runs those in
    // registration order, so it runs before StartupActivation. Nothing above registers a hosted service.
    builder.Services.AddSingleton(platformMigration);
    builder.Services.AddHostedService<PlatformMigrationStart>();

    tenants = ConfigurationTenantCatalog.Load(builder.Configuration, builder.Environment);

    // Fails startup when a tenant has no schema connection string. Only startup activation uses it,
    // and the worker never uses it.
    builder.Services.AddSingleton(TenantSchemaConnections.Load(tenants));
}

// Every replica reads the same keys, encrypted with Platform:SecretKey. The start check decrypts them all, after
// the platform migrations and before startup activation. The application name is fixed, because ASP.NET otherwise
// isolates keys by content root path, and replicas at different paths would refuse each other's cookies.
builder.Services.AddSingleton<PlatformKeyRing>();
builder.Services.AddDataProtection().SetApplicationName("Axis");
builder.Services.AddOptions<KeyManagementOptions>().Configure<PlatformKeyRing>((options, ring) => options.XmlRepository = ring);
builder.Services.AddHostedService<PlatformKeyRingStart>();

builder.Services.AddSingleton(_ => NpgsqlDataSource.Create(platformConnectionString));
builder.Services.AddSingleton<TenantUsageStore>();
builder.Services.AddSingleton<HostKeyStore>();
builder.Services.AddSingleton<TenantDailyCounterStore>();
builder.Services.AddSingleton<IStudioWriteLock, PlatformStudioWriteLock>();
builder.Services.AddSingleton<OperatorTermsHere>();
builder.Services.AddSingleton(provider => new TenantLeases(provider.GetRequiredService<NpgsqlDataSource>(), provider.GetRequiredService<ILogger<TenantLeases>>()));
builder.Services.AddSingleton<QueryLeases>();
builder.Services.AddSingleton<IStudioFileWriter, StudioFileWriter>();
builder.Services.AddSingleton<TenantDatabaseGauge>();

// Under directory, the server serves its tenants from the last good read while the platform database is down.
// Readiness is Degraded then, not Unhealthy, so a load balancer keeps the server in service.
var health = builder.Services.AddHealthChecks()
    .AddCheck<DatabaseHealthCheck>(
        "database",
        failureStatus: directorySource ? HealthStatus.Degraded : HealthStatus.Unhealthy,
        tags: [HealthEndpoints.ReadyTag])
    .AddCheck<StartupActivationHealthCheck>("activation", tags: [HealthEndpoints.ReadyTag])
    .AddCheck<TenantDatabasesHealthCheck>("tenant-databases", failureStatus: HealthStatus.Degraded, tags: [HealthEndpoints.ReadyTag]);
if (directorySource)
{
    health.AddCheck<TenantDirectoryHealthCheck>("tenant-directory", failureStatus: HealthStatus.Degraded, tags: [HealthEndpoints.ReadyTag]);
}

// Every problem details answer carries the request's trace id.
// An answer without a catalog type gets the default of its status, see docs/reference/problem-types.md#defaults.
builder.Services.AddProblemDetails(options => options.CustomizeProblemDetails = context =>
{
    ProblemTypeDefaults.Apply(context);
    ProblemTraceId.Apply(context);
});
builder.Services.AddExceptionHandler<TenantDataKeyMissingHandler>();
builder.Services.AddServerTelemetry(builder.Configuration, builder.Environment);
// The clients that startup activation uses to bring a tenant's realm in step.
builder.Services.AddHttpClient();
builder.Services.AddTenancy(tenants, TenantPoolSettings.Load(builder.Configuration));
builder.Services.AddTenantKeys(directorySource
    ? new DirectoryTenantKeySource(platformConnectionString, cipher)
    : new ConfigurationTenantKeySource(builder.Configuration));
builder.Services.AddSingleton<SensitiveValues>();
// The server checks and compiles against packages and never runs their code, see docs/reference/extension-packages.md#loading.
builder.Services.AddExtensionPackages(builder.Configuration, builder.Environment, PackageLoadMode.MetadataOnly);
builder.Services.AddModules(builder.Configuration, builder.Environment);
builder.Services.AddTemplates(builder.Configuration, builder.Environment);

// Fails startup when a tenant has no complete Oidc block. Only the server signs people in.
var oidcTenants = new TenantSignInSettings(TenantOidcSettings.Load(tenants));

// The development, E2E and test servers run over http, where a Secure cookie never comes back.
var plainHttpAllowed = Session.AllowsPlainHttp(builder.Environment);
var sessionCookiePolicy = plainHttpAllowed ? CookieSecurePolicy.SameAsRequest : CookieSecurePolicy.Always;
builder.Services.TryAddSingleton(TimeProvider.System);

// Record writes, process starts, tasks and GET /api/me read the session. It is the default
// everywhere except endpoint paths and service account routes with a bearer token, so a request that carries a
// session renews it. On endpoint paths the default is the caller's bearer token, and on a service account route
// that has one it is the service account's, so a session cookie there is never read or renewed.
builder.Services.AddAuthentication(EndpointCaller.RequestScheme)
    .AddSession(plainHttpAllowed)
    .AddTenantSignIn(oidcTenants, sessionCookiePolicy, allowHttp: plainHttpAllowed)
    .AddEndpointCallers(oidcTenants, allowHttp: plainHttpAllowed)
    .AddCellOperator(operatorRealm, allowHttp: plainHttpAllowed)
    .AddCellOperatorSession(operatorRealm, plainHttpAllowed)
    .AddCellConsoleSignIn(
        operatorRealm,
        cell,
        builder.Configuration[CellConsoleSignIn.ClientSecretSetting],
        sessionCookiePolicy,
        allowHttp: plainHttpAllowed);
builder.Services.AddRouteAuthorization(cell.OperatorRole);

// Off unless folders are listed, which is the Production default.
var startupFolders = builder.Configuration.GetSection(StartupActivationOptions.SectionName).Get<string[]>() ?? [];
builder.Services.AddSingleton(new StartupActivationStatus(finished: startupFolders.Length == 0));
if (startupFolders.Length > 0)
{
    builder.Services.AddSingleton(new StartupActivationOptions(
        [.. startupFolders.Select(folder => Path.GetFullPath(folder, builder.Environment.ContentRootPath))],
        builder.Configuration.GetValue("Activation:InlineRecomputeLimit", ReleaseActivator.DefaultInlineRecomputeLimit),
        ReleaseActivator.ReadActivationTimeout(builder.Configuration),
        ApplicationPackageSettings.IsOn(builder.Configuration)));
    builder.Services.AddHostedService<StartupActivation>();
}

// Registered after StartupActivation, so a release activated at this start is the one checked.
builder.Services.AddHostedService<StartupReleaseCheck>();

// Studio is off unless folders or an applications path, and an author role, are set, which is the Production default.
builder.Services.AddSingleton(QueryTimeoutSettings.Load(builder.Configuration));
builder.Services.AddSingleton(ExportSettings.Load(builder.Configuration));
builder.Services.AddSingleton(FileSettings.Load(builder.Configuration));
builder.Services.AddSingleton(RecordImportSettings.Load(builder.Configuration));
builder.Services.AddSingleton(StudioOptions.Load(builder.Configuration, builder.Environment.ContentRootPath, cell));
StudioRevisions.Start();
builder.Services.AddSingleton(ConsoleSettings.Load(builder.Configuration));
builder.Services.AddSingleton(UsersSettings.Load(builder.Configuration));
builder.Services.AddSingleton(TenantModelKeySettings.Load(builder.Configuration));

// The server reaches NexKit's engine at Ai:EngineUrl with the client it shares with the agent host, see docs/reference/authoring-request-engine.md#the-calls.
// Studio's authoring request routes call it for a request that has a state document, and so does the users disable route for each open request of the disabled person.
// Nothing calls it at start or in a health check. A bad setting
// stops the start, and its error never quotes the value.
var engineSettings = EngineSettings.Load(builder.Configuration);
builder.Services.AddSingleton(engineSettings);
// A call to the engine follows no redirect.
builder.Services.AddHttpClient(EngineHttpTransport.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(30))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false });
builder.Services.AddSingleton<IEngineTransport>(provider =>
    new EngineHttpTransport(provider.GetRequiredService<IHttpClientFactory>().CreateClient(EngineHttpTransport.HttpClientName), engineSettings.EngineUrl));
builder.Services.AddSingleton<EngineClient>();

builder.Services.AddSingleton<McpSession>();
builder.Services.AddScoped<TenantDatabase>();
builder.Services.AddSingleton<ActiveModelCache>();
builder.Services.AddScoped<ActiveApplicationResolver>();
builder.Services.AddScoped<SiteSignIn>();
builder.Services.AddSingleton<SessionTokens>();
builder.Services.AddSingleton<IAuthorTokenExchange, AuthorTokenExchange>();
builder.Services.AddSingleton<ISiteMetadataProvider, PlatformSiteMetadataProvider>();
builder.Services.AddSingleton<ITextResourceProvider, EmbeddedTextResourceProvider>();

// Registers the OpenAPI document generator and maps no route for it. The build writes the document to a file, see
// docs/development.md#build.
builder.Services.AddOpenApi(options => options.OpenApiVersion = Microsoft.OpenApi.OpenApiSpecVersion.OpenApi3_1);

var app = builder.Build();

// First, so every answer carries the security headers. They are written when the response starts, after the
// forwarded headers have set the scheme and after any error answer is written.
app.UseSecurityHeaders(strictTransportSecurity: !app.Environment.IsDevelopment());

// Outermost after the security headers, so an unexpected error on any path is a 500 problem without exception text.
app.UseExceptionHandler();

// Only the directory source has a platform database to send the wake signal on.
if (directorySource)
{
    app.UseWorkSignals();
}

// Before tenant resolution, so the forwarded host picks the tenant. The built-in middleware skips the proxy check
// when a request has no client address, so such a request is kept out of it. Off when no proxy is named.
if (!forwardedHeaders.IsEmpty)
{
    app.UseWhen(context => context.Connection.RemoteIpAddress is not null, branch => branch.UseForwardedHeaders());
}

// After the forwarded headers, so the client address is the real one, and before tenant resolution and sign-in, so a
// refused request does no work.
app.UseConsoleNetworks(cell);

// Then tenant resolution, so API and SPA paths alike need a known tenant host, and a session is
// checked against the resolved tenant.
app.UseTenantResolution();

// Right after tenant resolution and before the CSRF check and authentication, so a request that a site's host refuses
// or redirects does no sign-in work and renews no session.
app.UseSiteHosts();

// After tenant resolution, so the warning for a 403 carries the tenant, and before the CSRF check, so that refusal is logged.
app.UseRefusedRequestLog();

// Right after, so a foreign origin's 403 is logged, and before the CSRF check and authentication, so a preview tenant's
// host and a foreign origin are refused on the MCP routes before any sign-in work.
app.UseMcpGuard();

// Before the session, so a refused write does no work and renews no cookie.
app.UseCsrfHeader();

// The OIDC handler answers the callback inside authentication, so a limiter after it never sees the callback. The
// callback is counted here, and only here.
app.UseWhen(RateLimits.IsCallback, branch => branch.UseRateLimiter());
app.UseAuthentication();

// After the session, so a service account or session is known, and before the limiter and every route, so a refused write
// reads no body and uses no limit.
app.UseReadOnlyTenant();
// After the session and the read-only check, before the limiter and the routes.
app.UseOperatorTermsGate();

// After authentication, so the caller is known and a refused request still gets its 401 or 403 first.
app.UseWhen(context => !RateLimits.IsCallback(context), branch => branch.UseRateLimiter());

app.UseDefaultFiles();

// Vite writes the hashed files under /assets/, so they never change under their name. index.html and the other
// files keep revalidating by ETag.
app.UseStaticFiles(new StaticFileOptions
{
    OnPrepareResponse = context =>
    {
        if (context.Context.Request.Path.StartsWithSegments("/assets"))
        {
            context.Context.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
        }
    },
});

// After the static files, so they stay public, and after the limiter, so anonymous requests are counted. Without
// this call WebApplication adds it before tenant resolution and authentication.
app.UseAuthorization();

// Open routes have no limit and need no session. Every other route has a limit and needs a session or a token, and a route
// that sets its own partition overrides its group's.
app.MapOpenRoutes();

var sessions = app.MapGroup(string.Empty).WithRateLimit(Partition.Session);
sessions.MapSiteEndpoints();
sessions.MapRecordEndpoints();
sessions.MapFileEndpoints();
sessions.MapRecordImportEndpoints();
sessions.MapFormStateEndpoints();
sessions.MapProcessEndpoints();
sessions.MapProcessInspectionEndpoints();
sessions.MapProcessOperatorEndpoints();
sessions.MapDeadLetterEndpoints();
sessions.MapTaskEndpoints();
sessions.MapNotificationEndpoints();
sessions.MapTenantNoticeEndpoints();
sessions.MapDataSourceEndpoints();
sessions.MapUserEndpoints();
sessions.MapAgentHostKeyEndpoints();
sessions.MapUserCommandEndpoints();
sessions.MapConsoleEndpoints();
sessions.MapAboutEndpoints();
sessions.MapLicenceEndpoints();
sessions.MapSessionEndpoints();
sessions.MapAuthenticatorEndpoints();
sessions.MapOwnSecretEndpoints();
sessions.MapOwnAiConnectionEndpoints();
sessions.MapTableViewEndpoints();
sessions.MapNotificationPreferenceEndpoints();
sessions.MapUserPickerEndpoints();
sessions.MapUserIdFieldEndpoints();
sessions.MapStudioEndpoints();
sessions.MapCellEndpoints();
sessions.MapTenantExportEndpoints();
sessions.MapTenantUsageEndpoints();
sessions.MapTenantModelKeyEndpoints();
sessions.MapTenantOutsideClientsEndpoints();
sessions.MapTenantApplicationPackagesEndpoints();
sessions.MapTenantAiAuthoringEndpoints();
sessions.MapTenantPackageRunnersEndpoints();
sessions.MapTenantHostsEndpoints();
sessions.MapOperatorTermsEndpoints();

// An /api path that matches no route answers a 404 problem, never the SPA's page. GET and HEAD only, as the SPA fallback,
// so a wrong method on a real route still answers 405. It is a request delegate, because the Request Delegate Generator
// maps a fallback lambda without its pattern, so the route would catch page paths.
sessions.MapFallback("/api/{**path}", context =>
        ProblemAnswer.Of(ProblemTypes.NotFound, "No API route matches this path.").ExecuteAsync(context))
    .WithMetadata(new HttpMethodMetadata([HttpMethods.Get, HttpMethods.Head]));

app.MapGroup(string.Empty).WithBearerRateLimit().MapInboundEndpoints();
app.MapGroup(string.Empty).WithMcpRateLimit().WithMetadata(McpRoute.Instance).MapMcpEndpoints();
app.MapGroup(string.Empty).WithBearerRateLimit().WithMetadata(PackageRunnerRoute.Instance).MapPackageRunnerEndpoints();

app.Run();

/// <summary>Entry point, exposed for integration tests.</summary>
public partial class Program;
