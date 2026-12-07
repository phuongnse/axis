using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Data.Engine;
using Axis.Data.Records;
using Axis.Hosting;
using Axis.Tenancy;
using Axis.Tenancy.Keys;
using Axis.Tenancy.Platform;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Npgsql;

namespace Axis.Agent;

public static class AgentServiceCollectionExtensions
{
    /// <summary>
    /// Registers the model bindings, the adapters that call them and the health checks that <see cref="HostHealthEndpoints.MapHostHealth"/> serves, and the
    /// background service of the agent host. The host reads <c>Ai:Bindings:&lt;name&gt;</c> with its <c>Kind</c>, <c>Endpoint</c>,
    /// <c>Model</c>, <c>KeyFile</c> and <c>MaxOutputTokens</c>, which defaults to 16000, and <c>Ai:DefaultBinding</c>,
    /// <c>Ai:ReviewBinding</c> and <c>Ai:FixRounds</c>, which defaults to 3. With no <c>Ai:DefaultBinding</c> it starts idle, because AI authoring is off: it reads no tenant setting
    /// and no secret. With one, it reads <c>Ai:AllowTenantKeys</c>, its tenants and their data keys as the worker does, see <c>docs/reference/host-settings.md#ai-settings</c>: from the
    /// <c>Tenants</c> section, or under <c>Tenancy:Source=directory</c> from the tenant directory over <c>ConnectionStrings:Platform</c>,
    /// once the host runs and again every <c>Tenancy:RefreshInterval</c>. With them it gives a step the author's access token through
    /// <see cref="AuthoringStepContext.AccessTokenAsync"/>, refreshed at the tenant's realm as the agent client, see <c>docs/reference/authoring-requests.md#acting-for-the-author</c>, and a step calls the tenant's MCP server as the author through <see cref="AuthoringStepContext.Mcp"/>. It also runs every registered <see cref="IAuthoringStep"/> on the
    /// requests it claims with a lease, one step of one request per tenant turn, see <c>docs/reference/authoring-requests.md#durable-requests</c>, and claims only a state that has a step.
    /// With AI authoring on it registers <see cref="EngineClient"/>, which calls NexKit's engine at <c>Ai:EngineUrl</c>, <c>http://engine:8080</c> by default, over HTTP, see <c>docs/reference/authoring-request-engine.md#the-calls</c>, which the <see cref="EngineTurn"/> calls, and <see cref="OpenRequestMove"/>, which gives each open request a state document, see <c>docs/reference/authoring-request-engine.md#moving-open-requests</c>, which the <see cref="EngineTurn"/> runs once per process before its first turn for a tenant, and <see cref="EngineActions"/>, which carries out the engine's <c>publish</c>, <c>updateChange</c>, <c>replaceChange</c>, <c>runChecks</c>, <c>accept</c>, <c>close</c>, <c>cancel</c> and <c>wait</c> actions, see <c>docs/reference/authoring-request-engine.md#actions</c>, which the <see cref="EngineTurn"/> calls, and <see cref="EngineRunner"/>, which carries out the engine's <c>runAgent</c> action, see <c>docs/reference/model-bindings.md#the-runner</c>, which the <see cref="EngineTurn"/> calls. The <see cref="EngineTurn"/> claims and runs a request that has an engine state document, one action per turn, before the old loop's claim, see <c>docs/reference/authoring-requests.md#durable-requests</c>. It also registers <see cref="PlanningStep"/>, which writes the plan of a request in <c>planning</c>, and <see cref="WorkingStep"/>, which makes the approved change in the request's draft in <c>working</c>, and <see cref="CheckingStep"/>, which compiles the draft and runs every scenario on it in <c>checking</c>, and <see cref="ReviewingStep"/>, which reviews the checked draft in a new model session in <c>reviewing</c>, and <see cref="FixingStep"/>, which works on the stored draft again in <c>fixing</c>, and <see cref="AcceptingStep"/>, which asks for the accept of the draft of a <c>ready</c> request that asked for auto-accept. <see cref="TenantModelAdapters"/> gives the steps the adapter of a binding for a tenant, and under <c>directory</c> the adapter adds the tokens of each call to the tenant's usage over <c>ConnectionStrings:Platform</c>, see <c>docs/reference/tenant-quotas.md#usage</c>. With <c>Ai:HostKeyFile</c> set, it reads the agent host's key pair from that EC P-256 PEM, or from the wrapped key in that file when <c>KeyService:Kind</c> is set, registers it as <see cref="AgentHostKey"/> and, under <c>directory</c>, publishes the public half in <c>platform.host_keys</c> at the start, retrying every <c>Tenancy:RefreshInterval</c> until it works, see <c>docs/reference/host-settings.md#ai-settings</c>. With <c>Ai:ScriptedAnswersFile</c> set, every binding replays the answers of that file in order and no provider is called, see <c>docs/reference/model-bindings.md#bindings</c>. It has no health check yet, so both endpoints answer Healthy while it runs. <c>Health:Urls</c> defaults to <c>http://127.0.0.1:5209</c>.
    /// </summary>
    /// <exception cref="InvalidOperationException">
    /// <c>Health:Urls</c> is blank, a binding has an unknown <c>Kind</c>, no <c>Model</c>, a <c>KeyFile</c> that cannot be read or a
    /// <c>MaxOutputTokens</c> that is not a whole number of at least 1, <c>Ai:DefaultBinding</c> or <c>Ai:ReviewBinding</c> names no binding, <c>Ai:FixRounds</c> is not a whole number of at least 0,
    /// <c>Ai:RequestTokenBudget</c> is not a whole number of at least 1, <c>Ai:RequestTimeout</c> is not a positive time span, <c>Ai:EngineUrl</c> is not an absolute http or https URL, <c>Ai:HostKeyFile</c> with <c>Ai:DefaultBinding</c> set names a file that cannot be read, does not unwrap with the key service or holds no EC P-256 private key, <c>KeyService:Kind</c> is set and its settings are wrong, <c>KeyService:Kind</c> is blank outside Development and Testing while a host key or the installation key is read, or <c>Ai:ScriptedAnswersFile</c> is set outside Development and Testing,
    /// names a file that cannot be read or holds no array of answers.
    /// With <c>Ai:DefaultBinding</c> set, also <c>Tenancy:Source</c> is unknown, no tenant is configured under <c>configuration</c>,
    /// <c>Ai:AllowTenantKeys</c> is not <c>true</c> or <c>false</c>,
    /// <c>ConnectionStrings:Platform</c>, <c>Platform:SecretKey</c> or <c>Tenancy:RefreshInterval</c> is missing or invalid under
    /// <c>directory</c>, or <c>ConnectionStrings:Platform</c> sets an SSL mode below <c>VerifyFull</c> or none outside Development and Testing.
    /// Also two registered <see cref="IAuthoringStep"/> work on one state, or one works on a state that needs no work.
    /// The message names the setting and never a connection value.
    /// </exception>
    public static IServiceCollection AddAxisAgent(this IServiceCollection services, IConfiguration configuration, IHostEnvironment environment)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        ArgumentNullException.ThrowIfNull(environment);

        // Read before anything starts, so a bad value stops the start.
        var health = HealthOptions.Load(configuration, "http://127.0.0.1:5209");
        var settings = AiSettings.Load(configuration);
        IReadOnlyList<ModelAnswer>? scriptedAnswers = null;
        if (settings.ScriptedAnswersFile is { } scriptedAnswersFile)
        {
            if (!environment.IsDevelopment() && !environment.IsEnvironment("Testing"))
            {
                throw new InvalidOperationException($"'{AiSettings.ScriptedAnswersFileSetting}' is refused outside Development and Testing.");
            }

            scriptedAnswers = ScriptedModelAdapter.ReadAnswers(scriptedAnswersFile, AiSettings.ScriptedAnswersFileSetting);
        }

        var hostKey = settings.HostKeyFile is { } hostKeyFile ? AgentHostKey.Load(hostKeyFile, KeyService.Load(configuration, environment)) : null;
        var tenantKeys = settings.DefaultBinding is null ? null : TenantModelKeySettings.Load(configuration);
        (BackgroundTenantCatalog Catalog, DirectoryTenantModelKeys? ModelKeys, TenantUsageStore? Usage, ITenantKeySource KeySource, HostKeyStore? HostKeys)? tenants =
            settings.DefaultBinding is null ? null : LoadTenantCatalog(configuration, environment);

        services.AddSingleton(health);
        services.AddSingleton(settings);
        if (hostKey is not null)
        {
            services.AddSingleton(hostKey);
        }

        if (tenants is var (catalog, modelKeys, usage, keySource, hostKeys))
        {
            services.AddTenancy(catalog);
            services.AddSingleton(catalog);
            services.AddSingleton(tenantKeys!);
            if (modelKeys is not null)
            {
                services.AddSingleton(modelKeys);
            }

            if (usage is not null)
            {
                services.AddSingleton(usage);
            }

            if (hostKeys is not null)
            {
                services.AddSingleton(hostKeys);
            }

            // The data keys decrypt the stored refresh tokens of the requests.
            services.AddTenantKeys(keySource);
            services.AddSingleton<SensitiveValues>();
            services.AddSingleton<TenantModelAdapters>();
            services.AddSingleton<AuthoringRequestStore>();
            services.AddSingleton<OpenRequestMove>();
            services.TryAddSingleton(AuthoringLoopOptions.Default);
            services.AddSingleton<IAuthoringStep, PlanningStep>();
            services.AddSingleton<IAuthoringStep, WorkingStep>();
            services.TryAddSingleton(CheckingOptions.Default);
            services.AddSingleton<IAuthoringStep, CheckingStep>();
            services.AddSingleton<IAuthoringStep, ReviewingStep>();
            services.AddSingleton<IAuthoringStep, FixingStep>();
            services.AddSingleton<IAuthoringStep, AcceptingStep>();
            services.AddSingleton<AuthoringSteps>();
            services.AddSingleton<AuthoringStepContexts>();
            services.AddSingleton<DraftChecks>();
            services.AddSingleton<DraftAccept>();
            services.AddSingleton(provider => new EngineActions(
                provider.GetRequiredService<AuthoringStepContexts>().ForAction,
                provider.GetRequiredService<DraftChecks>(),
                provider.GetRequiredService<DraftAccept>(),
                provider.GetRequiredService<TimeProvider>()));
            services.AddSingleton<AuthoringRequestTokenRefresher>();
            services.AddSingleton<AuthoringLease>();
            services.AddSingleton<AuthoringRequestRunner>();
            services.AddSingleton(provider => new EngineTurn(
                provider.GetRequiredService<AuthoringRequestStore>(),
                provider.GetRequiredService<EngineClient>(),
                provider.GetRequiredService<EngineActions>(),
                provider.GetRequiredService<EngineRunner>(),
                provider.GetRequiredService<AuthoringStepContexts>(),
                provider.GetRequiredService<AuthoringLease>(),
                provider.GetRequiredService<AuthoringLoopOptions>(),
                provider.GetRequiredService<AiSettings>(),
                provider.GetRequiredService<TimeProvider>(),
                provider.GetService<OpenRequestMove>(),
                provider.GetRequiredService<ILogger<EngineTurn>>()));
            // A realm call follows no redirect and never logs a body.
            services.AddHttpClient(AuthoringRequestTokenRefresher.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(30))
                .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false });
            // A call to the engine follows no redirect.
            services.AddHttpClient(EngineHttpTransport.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(30))
                .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false });
            services.AddSingleton<IEngineTransport>(provider =>
                new EngineHttpTransport(provider.GetRequiredService<IHttpClientFactory>().CreateClient(EngineHttpTransport.HttpClientName), settings.EngineUrl));
            services.AddSingleton<EngineClient>();
            // The runner of the engine's runAgent action, see docs/reference/model-bindings.md#the-runner. The engine turn calls it.
            services.AddSingleton<EngineRunner>();
            // A call to the tenant's MCP server follows no redirect and never logs the token or the session id.
            services.AddHttpClient(AuthorMcpClient.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(60))
                .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false })
                .RedactLoggedHeaders(["Authorization", "Mcp-Session-Id"]);
        }

        services.TryAddSingleton(TimeProvider.System);
        // A model call follows no redirect and never logs the key. It can take minutes, because the adapters do not stream.
        services.AddHttpClient(ModelAdapters.HttpClientName, client => client.Timeout = TimeSpan.FromMinutes(10))
            .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false })
            .RedactLoggedHeaders(["x-api-key", "Authorization"]);
        if (scriptedAnswers is not null)
        {
            services.AddScriptedModelAdapter(environment, scriptedAnswers);
        }

        services.AddSingleton<ModelAdapters>();
        // Both endpoints answer Healthy while the process runs, until the request loop has something to report on.
        services.AddHealthChecks();
        services.AddHostedService<AgentService>();
        return services;
    }

    // The agent host reads its tenants as the worker does. Under directory it reads them when it runs, retries until a read works,
    // and reads the directory again every refresh interval. It ignores a Tenants section. Its key source reads the data keys from the
    // Tenants section, or under directory from the tenant directory as the server does. Under directory it also
    // reads a tenant's own model key from the same database, see docs/reference/model-bindings.md#a-tenants-own-key, and writes the tokens of
    // its model calls to the tenant's usage there, see docs/reference/tenant-quotas.md#usage. It publishes the public half of its host key
    // there too, see docs/reference/keys-and-data-protection.md#cryptographic-inventory.
    private static (BackgroundTenantCatalog Catalog, DirectoryTenantModelKeys? ModelKeys, TenantUsageStore? Usage, ITenantKeySource KeySource, HostKeyStore? HostKeys) LoadTenantCatalog(IConfiguration configuration, IHostEnvironment environment)
    {
        if (TenancySettings.Source(configuration) != TenancySource.Directory)
        {
            return (BackgroundTenantCatalog.Loaded(ConfigurationTenantCatalog.Load(configuration, environment)), null, null, new ConfigurationTenantKeySource(configuration), null);
        }

        var platformConnectionString = configuration.GetConnectionString("Platform");
        if (string.IsNullOrWhiteSpace(platformConnectionString))
        {
            throw new InvalidOperationException("ConnectionStrings:Platform is required when Tenancy:Source is 'directory'.");
        }

        DatabaseTlsRequirement.Require(environment, "ConnectionStrings:Platform", platformConnectionString);

        // Read first, so a bad value stops the start even when the database is not there.
        var refreshInterval = TenancySettings.RefreshInterval(configuration);
        var cipher = TenantSecretCipher.Load(configuration, environment);
        var catalog = BackgroundTenantCatalog.FromDirectory(
            platformConnectionString,
            cipher,
            refreshInterval,
            configuration.GetSection(TenantOptions.SectionName).Exists());
        var platform = NpgsqlDataSource.Create(platformConnectionString);
        return (catalog, new DirectoryTenantModelKeys(platformConnectionString, cipher), new TenantUsageStore(platform), new DirectoryTenantKeySource(platformConnectionString, cipher), new HostKeyStore(platform));
    }

    /// <summary>Makes every binding return the scripted answers in order, for tests and the journey.</summary>
    /// <exception cref="InvalidOperationException">The environment is not Development or Testing.</exception>
    public static IServiceCollection AddScriptedModelAdapter(this IServiceCollection services, IHostEnvironment environment, IEnumerable<ModelAnswer> answers)
    {
        ArgumentNullException.ThrowIfNull(environment);
        ArgumentNullException.ThrowIfNull(answers);

        if (!environment.IsDevelopment() && !environment.IsEnvironment("Testing"))
        {
            throw new InvalidOperationException("The scripted model adapter is refused outside Development and Testing.");
        }

        return services.AddSingleton(new ScriptedModelAdapter(answers));
    }
}
