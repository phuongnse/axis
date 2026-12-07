using Axis.Admin;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Hosting;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;

namespace Axis.Integration.Tests;

/// <summary>An agent host built as <c>Axis.Agent</c> registers it, with its log lines collected.</summary>
internal static class AgentTestHost
{
    /// <summary>The settings under which the agent host serves one tenant of the <c>Tenants</c> section, with a realm whose agent client has <paramref name="agentSecret"/>.</summary>
    public static Dictionary<string, string?> TenantSettings(
        string tenant,
        string host,
        string runtimeConnectionString,
        Uri authority,
        string platformSecret,
        string agentSecret,
        string dataKey) =>
        new()
        {
            [$"Tenants:{tenant}:Hosts:0"] = host,
            [$"Tenants:{tenant}:ConnectionString"] = runtimeConnectionString,
            [$"Tenants:{tenant}:Oidc:Authority"] = authority.ToString(),
            [$"Tenants:{tenant}:Oidc:ClientId"] = TenantRealm.PlatformClientId,
            [$"Tenants:{tenant}:Oidc:ClientSecret"] = platformSecret,
            [$"Tenants:{tenant}:Oidc:AgentClientSecret"] = agentSecret,
            [$"Tenants:{tenant}:DataKeys:1"] = dataKey,
        };

    /// <summary>
    /// Takes <see cref="OpenRequestMove"/> out of the host, for the <c>services</c> argument of <see cref="Build"/>. Without it the engine turn moves no open request onto
    /// the engine, see <c>docs/reference/authoring-request-engine.md#moving-open-requests</c>. The tests of the old loop use it, because the loop claims only a request that has no
    /// state document, and a turn that moved their rows would hand them to the engine. Part of #5899 removes those tests and this method with them.
    /// </summary>
    public static void WithoutMove(IServiceCollection services) => services.RemoveAll<OpenRequestMove>();

    /// <summary>
    /// Registers <paramref name="steps"/> in place of the built-in planning step, and the lease and poll interval of <paramref name="options"/>, for
    /// the <c>services</c> argument of <see cref="Build"/>. It also leaves out the move of open requests, see <see cref="WithoutMove"/>, because the steps are the old loop's.
    /// </summary>
    public static Action<IServiceCollection> Steps(AuthoringLoopOptions options, params IAuthoringStep[] steps) =>
        services =>
        {
            WithoutMove(services);
            services.RemoveAll<IAuthoringStep>();
            services.AddSingleton(options);
            foreach (var step in steps)
            {
                services.AddSingleton(step);
            }
        };

    /// <summary>
    /// Builds the host without starting it. With <paramref name="aiOn"/>, it adds a binding <c>main</c> of kind <c>anthropic</c> and makes it the default,
    /// unless <paramref name="settings"/> sets them. <paramref name="services"/> runs after <c>AddAxisAgent</c>.
    /// </summary>
    public static WebApplication Build(bool aiOn, Dictionary<string, string?> settings, LogCollector logs, Action<IServiceCollection>? services = null)
    {
        ArgumentNullException.ThrowIfNull(settings);
        ArgumentNullException.ThrowIfNull(logs);

        var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        settings["Health:Urls"] = "http://127.0.0.1:0";
        if (aiOn)
        {
            settings.TryAdd("Ai:Bindings:main:Kind", "anthropic");
            settings.TryAdd("Ai:Bindings:main:Model", "model-1");
            settings.TryAdd("Ai:DefaultBinding", "main");
        }

        builder.Configuration.AddInMemoryCollection(settings);
        builder.Logging.ClearProviders();
        builder.Logging.AddProvider(logs);
        builder.Services.AddAxisAgent(builder.Configuration, builder.Environment);
        services?.Invoke(builder.Services);
        var app = builder.Build();
        app.MapHostHealth();
        return app;
    }
}
