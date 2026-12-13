using Axis.Server.Authentication;
using Axis.Server.Tenancy;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.Routing.Patterns;
using Microsoft.Extensions.DependencyInjection;

namespace Axis.Server.Tests;

/// <summary>
/// Every route of the server that can write is either checked against the tenant's storage quota or on the exempt list.
/// The routes come from the server's endpoint data source, so a route added later with neither fails here. See
/// <c>docs/reference/tenant-quotas.md#refusals</c>.
/// </summary>
public sealed class StorageQuotaRouteTests
{
    // Port 1 on loopback refuses connections immediately, so the database is unreachable.
    private const string UnreachableDatabase = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis;Timeout=2";

    private static readonly string[] _covered =
    [
        "POST /api/apps/{app}/endpoints/{name}",
        "POST /api/apps/{app}/entities/{entity}/fields/{collection}/{field}/files",
        "POST /api/apps/{app}/entities/{entity}/fields/{field}/files",
        "POST /api/apps/{app}/entities/{entity}/imports",
        "POST /api/apps/{app}/entities/{entity}/imports/{id}/commit",
        "POST /api/apps/{app}/entities/{entity}/records",
        "POST /api/apps/{app}/entities/{module}/{entity}/imports",
        "POST /api/apps/{app}/entities/{module}/{entity}/imports/{id}/commit",
        "POST /api/apps/{app}/entities/{module}/{entity}/records",
        "PATCH /api/apps/{app}/entities/{entity}/records/{id}",
        "PATCH /api/apps/{app}/entities/{module}/{entity}/records/{id}",
        "PATCH /api/studio/apps/{application}/resources/{id}",
        "POST /api/studio/apps",
        "POST /api/studio/apps/{application}/authoring-requests/{id}/accept",
        "POST /api/studio/apps/{application}/changes",
        "POST /api/studio/apps/{application}/modules/{module}/resources/{id}/reset",
        "POST /api/studio/apps/{application}/publish",
        "POST /api/studio/apps/{application}/resources",
        "POST /api/studio/apps/{application}/revisions/{revision}/undo",
        "PUT /api/studio/apps/{application}/modules/{module}/resources/{id}",
        "PUT /api/studio/apps/{application}/packages/{package}/files/{**path}",
        "PUT /api/studio/apps/{application}/packages/{package}/run-inputs",
        "PUT /api/studio/apps/{application}/texts/{key}",
    ];

    // Routes that can write and are not refused over the quota on purpose. Deletes, process starts and task work go on,
    // see docs/reference/tenant-quotas.md#refusals. A new route does not belong here unless the docs say it goes on.
    private static readonly HashSet<string> _exempt = new(StringComparer.Ordinal)
    {
        // The health probes answer every method and write nothing.
        "* /health/live",
        "* /health/ready",

        // Deletes are never refused over the quota.
        "DELETE /api/apps/{app}/entities/{entity}/records/{id}",
        "DELETE /api/apps/{app}/entities/{module}/{entity}/records/{id}",

        // A package file move adds no bytes, so it goes on over the quota, see docs/reference/tenant-quotas.md#refusals.
        "POST /api/studio/apps/{application}/packages/{package}/move",

        // Sessions, sign-out and form state hold no tenant data that the quota counts.
        "DELETE /api/me/sessions",
        "DELETE /api/me/sessions/{id}",
        "POST /api/auth/sign-out",
        "POST /api/cell/auth/sign-out",

        // A person's columns and saved views are never refused over the quota, see docs/reference/tenant-quotas.md#refusals.
        "DELETE /api/me/tables/{key}/columns",
        "DELETE /api/me/tables/{key}/views/{id}",
        "POST /api/me/tables/{key}/views",
        "PUT /api/me/tables/{key}/columns",
        "PUT /api/me/tables/{key}/views/{id}",

        // A person's secrets are small platform rows and one audit record each, never refused over the quota, see
        // docs/reference/tenant-quotas.md#refusals.
        "DELETE /api/me/secrets/{name}",
        "POST /api/me/secrets",
        "PUT /api/me/secrets/{name}",

        // A person's AI connections are small platform rows that hold no secret value, never refused over the quota, see
        // docs/reference/tenant-quotas.md#refusals.
        "DELETE /api/me/ai-connections/{id}",
        "POST /api/me/ai-connections",
        "PUT /api/me/ai-connections/{id}",

        // A person's notification preferences are one small row, never refused over the quota, see docs/reference/tenant-quotas.md#refusals.
        "PUT /api/me/notification-preferences",

        // An MCP session message writes nothing: the session id is a protected token, and no tenant data is stored.
        "POST /mcp",

        // The provisioning API writes platform rows and no tenant data, so the storage quota does not count it.
        "DELETE /api/cell/tenants/{id}",
        "POST /api/cell/jobs/{id:guid}/run-again",
        "POST /api/cell/tenants",
        "POST /api/cell/tenants/{id}/deletion/cancel",
        "POST /api/cell/tenants/{id}/exports",
        "POST /api/cell/tenants/{id}/hosts",
        "POST /api/cell/tenants/{id}/read-only",
        "POST /api/cell/tenants/{id}/resume",
        "POST /api/cell/tenants/{id}/suspend",
        "PUT /api/cell/tenants/{id}/operator-terms",
        "PUT /api/cell/tenants/{id}/quotas",
        "PUT /api/cell/tenants/{id}/subscription",

        // A tenant administrator's export writes only platform rows (a job and an audit record), and a tenant over its
        // quota must still be able to take its data.
        "POST /api/tenant/exports",

        // A tenant administrator's acceptance of the operator's new terms writes one platform row and no tenant data, see
        // docs/reference/tenant-quotas.md#refusals.
        "POST /api/me/operator-terms",

        // A tenant administrator's host request writes one platform row and no tenant data, see
        // docs/reference/tenant-quotas.md#refusals.
        "POST /api/tenant/hosts",

        // The tenant's model key is a platform row and no tenant data, so the storage quota does not count it.
        "DELETE /api/tenant/model-key",
        "PUT /api/tenant/model-key",

        // The tenant's outside clients setting is a platform row and no tenant data, so the storage quota does not count it.
        "PUT /api/tenant/outside-clients",

        // The tenant's application packages switch is a platform row and no tenant data, so the storage quota does not count it.
        "PUT /api/tenant/application-packages",

        // The tenant's AI authoring switch is a platform row and no tenant data, so the storage quota does not count it.
        "PUT /api/tenant/ai-authoring",

        // A consent revoke is a security action and is never refused over the quota, see docs/reference/tenant-quotas.md#refusals.
        "POST /api/tenant/connected-apps/{clientId}/revoke",

        // A package runner create writes one small row and a revoke is a security action, see docs/reference/tenant-quotas.md#refusals.
        "POST /api/tenant/package-runners",
        "POST /api/tenant/package-runners/{id}/revoke",

        // A runner's registration adds to the packages of its one row, and a billing limit must never stop a runner from starting, see
        // docs/reference/tenant-quotas.md#refusals.
        "POST /api/package-runner/packages",

        // A runner's take marks a call as a step's Mark does, and a billing limit must never stop running work, see
        // docs/reference/tenant-quotas.md#refusals.
        "POST /api/package-runner/calls/take",

        // A runner's result records a call as a step's Record does, and a billing limit must never stop running work, see
        // docs/reference/tenant-quotas.md#refusals.
        "POST /api/package-runner/leases/{leaseId}/result",

        "POST /api/apps/{app}/forms/{form}/state",
        "POST /api/apps/{app}/tasks/{id}/form-state",

        // A task save goes on like a completion, see docs/reference/tenant-quotas.md#refusals.
        "POST /api/apps/{app}/tasks/{id}/save",

        // Notifications.
        "POST /api/apps/{app}/notifications/read-all",
        "POST /api/apps/{app}/notifications/{id}/read",
        "POST /api/notifications/read-all",
        "POST /api/notifications/{id}/read",
        "POST /api/apps/{app}/notifications/clear-all",
        "POST /api/apps/{app}/notifications/{id}/clear",
        "POST /api/notifications/clear-all",
        "POST /api/notifications/{id}/clear",

        // A process start writes its instance, and task and instance work goes on over the quota.
        "POST /api/apps/{app}/processes/{module}/{process}/instances",
        "POST /api/apps/{app}/processes/{process}/instances",
        "POST /api/apps/{app}/tasks/{id}/claim",
        "POST /api/apps/{app}/tasks/{id}/complete",
        "POST /api/apps/{app}/tasks/{id}/reassign",
        "POST /api/apps/{app}/tasks/{id}/release",

        // The process operator's dead letters and instances, and the console.
        "POST /api/apps/{app}/processes/{process}/dead-letters/{id}/discard",
        "POST /api/apps/{app}/processes/{process}/dead-letters/{id}/redeliver",
        "POST /api/apps/{app}/processes/{process}/instances/{id}/calls/{callId}/resolve",
        "POST /api/apps/{app}/processes/{process}/instances/{id}/cancel",
        "POST /api/apps/{app}/processes/{process}/instances/{id}/retry",
        "POST /api/console/dead-letters/{id}/discard",
        "POST /api/console/dead-letters/{id}/redeliver",
        "POST /api/console/instances/{id}/calls/{callId}/resolve",
        "POST /api/console/instances/{id}/cancel",
        "POST /api/console/instances/{id}/retry",

        // User commands.
        "POST /api/users/invite",
        "POST /api/users/{id}/disable",
        "POST /api/users/{id}/enable",
        "POST /api/users/{id}/give-role",
        "POST /api/users/{id}/remove-role",
        "POST /api/users/{id}/resend-invitation",
        "POST /api/users/{id}/reset-authenticator",

        // Studio deletes are never refused.
        "DELETE /api/studio/apps/{application}/packages/{package}/files/{**path}",
        "DELETE /api/studio/apps/{application}/resources/{id}",

        // An application setting is one flag, and a publisher can still turn it off over the quota.
        "PUT /api/studio/apps/{application}/settings",

        // Validate, preview, test, build, run and activate store a request and go on over the quota.
        "POST /api/studio/apps/{application}/build",
        "POST /api/studio/apps/{application}/drafts/{draft}/preview",
        "POST /api/studio/apps/{application}/preview",
        "POST /api/studio/apps/{application}/releases/{id}/activate",
        "POST /api/studio/apps/{application}/run",
        "POST /api/studio/apps/{application}/test",
        "POST /api/studio/apps/{application}/validate",

        // Authoring requests are counted by their own quota, authoringRequests, and are not storage writes. Their accept is a storage write and is checked.
        "POST /api/studio/apps/{application}/authoring-requests",
        "POST /api/studio/apps/{application}/authoring-requests/{id}/approve",
        "POST /api/studio/apps/{application}/authoring-requests/{id}/change-plan",
        "POST /api/studio/apps/{application}/authoring-requests/{id}/request-changes",
        "POST /api/studio/apps/{application}/authoring-requests/{id}/answer",
        "POST /api/studio/apps/{application}/authoring-requests/{id}/retry",
        "POST /api/studio/apps/{application}/authoring-requests/{id}/drop",

        // The expression check, the expression scope and the page metadata compile in memory and write nothing.
        "POST /api/studio/apps/{application}/expressions/check",
        "POST /api/studio/apps/{application}/expressions/scope",
        "POST /api/studio/apps/{application}/modules/{module}/resources/{id}/page-metadata",
        "POST /api/studio/apps/{application}/resources/{id}/page-metadata",
    };

    [Fact]
    public async Task Every_route_that_can_write_is_checked_against_the_storage_quota_or_exempt()
    {
        await using var factory = CreateFactory();

        var uncovered = Uncovered(Routes(factory), _exempt);

        Assert.True(uncovered.Count == 0, $"These routes write and are neither checked against the storage quota nor exempt:{Environment.NewLine}{string.Join(Environment.NewLine, uncovered.Select(name => $"        \"{name}\","))}");
    }

    [Fact]
    public async Task The_checked_routes_are_exactly_the_documented_ones_and_no_exempt_route_is_checked()
    {
        await using var factory = CreateFactory();

        var routes = Names(Routes(factory)).ToList();
        var checkedRoutes = routes.Where(route => HasCheck(route.Endpoint)).Select(route => route.Name);

        Assert.Equal([.. _covered.Order(StringComparer.Ordinal)], [.. checkedRoutes.Order(StringComparer.Ordinal)]);
        Assert.DoesNotContain(routes, route => HasCheck(route.Endpoint) && _exempt.Contains(route.Name));
        Assert.All(_exempt, name => Assert.Contains(routes, route => route.Name == name));
    }

    [Fact]
    public void A_write_route_with_no_check_that_is_not_exempt_is_reported()
    {
        var unchecked_ = Endpoint("/api/x", ["POST"]);
        var checkedRoute = Endpoint("/api/y", ["POST"], new StorageQuotaMetadata());
        var exempt = Endpoint("/api/z", ["DELETE"]);
        var read = Endpoint("/api/r", ["GET", "HEAD"]);
        var fallback = Endpoint("{*path:nonfile}", []);

        var uncovered = Uncovered([unchecked_, checkedRoute, exempt, read, fallback], new HashSet<string>(StringComparer.Ordinal) { "DELETE /api/z" });

        Assert.Equal(["* {*path:nonfile}", "POST /api/x"], [.. uncovered.Order(StringComparer.Ordinal)]);
    }

    // The names of the routes that can write and have neither the check nor an entry in the exempt list.
    private static List<string> Uncovered(IEnumerable<RouteEndpoint> routes, HashSet<string> exempt) =>
        [.. Names(routes)
            .Where(route => !HttpMethods.IsGet(route.Method) && !HttpMethods.IsHead(route.Method))
            .Where(route => !HasCheck(route.Endpoint) && !exempt.Contains(route.Name))
            .Select(route => route.Name)
            .Distinct(StringComparer.Ordinal)
            .Order(StringComparer.Ordinal)];

    // A pattern can be mapped for several methods, so a route is named by its method and pattern. An endpoint with no
    // method metadata answers every method, which is the SPA fallback.
    private static IEnumerable<(string Name, string Method, RouteEndpoint Endpoint)> Names(IEnumerable<RouteEndpoint> routes) =>
        routes.SelectMany(endpoint =>
            (endpoint.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods is { Count: > 0 } declared ? declared : ["*"])
                .Select(method => (Name: $"{method} {endpoint.RoutePattern.RawText?.TrimEnd('/')}", Method: method, Endpoint: endpoint)));

    private static bool HasCheck(RouteEndpoint endpoint) => endpoint.Metadata.GetMetadata<StorageQuotaMetadata>() is not null;

    private static RouteEndpoint Endpoint(string pattern, string[] methods, params object[] metadata)
    {
        var all = new List<object>(metadata);
        if (methods.Length > 0)
        {
            all.Add(new HttpMethodMetadata(methods));
        }

        return new RouteEndpoint(_ => Task.CompletedTask, RoutePatternFactory.Parse(pattern), 0, new EndpointMetadataCollection(all), pattern);
    }

    private static IEnumerable<RouteEndpoint> Routes(WebApplicationFactory<Program> factory) =>
        factory.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>();

    private static WebApplicationFactory<Program> CreateFactory() =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseTestPlatform();
            builder.UseSetting("Tenants:default:Hosts:0", "localhost");
            builder.UseSetting("Tenants:default:ConnectionString", UnreachableDatabase);
            builder.UseSetting("Tenants:default:SchemaConnectionString", UnreachableDatabase);
            builder.UseTestOidc("default");
        });
}
