using Axis.Tenancy;
using Microsoft.Extensions.DependencyInjection;

namespace Axis.Integration.Tests;

/// <summary>
/// A tenant catalog that applies one change to every entry of the host's catalog. The configuration source has no tenant
/// switches, such as the application packages switch (<c>docs/reference/studio-packages.md#the-authoring-api</c>) or the AI authoring
/// switch (<c>docs/reference/user-administration.md#ai-authoring</c>), so a test host that exercises one sets it for every tenant
/// through <see cref="Change"/>.
/// </summary>
internal sealed class ChangedTenantCatalog(ITenantCatalog inner, Func<TenantEntry, TenantEntry> change) : ITenantCatalog
{
    public IReadOnlyList<TenantEntry> Tenants => [.. inner.Tenants.Select(change)];

    /// <summary>Replaces the host's registered catalog with one that applies <paramref name="change"/> to every tenant entry.</summary>
    public static void Change(IServiceCollection services, Func<TenantEntry, TenantEntry> change)
    {
        var registered = services.Last(descriptor => descriptor.ServiceType == typeof(ITenantCatalog));
        if (registered.ImplementationInstance is ITenantCatalog instance)
        {
            services.AddSingleton<ITenantCatalog>(new ChangedTenantCatalog(instance, change));
        }
        else
        {
            var factory = registered.ImplementationFactory ?? throw new InvalidOperationException("The tenant catalog has no instance or factory.");
            services.AddSingleton<ITenantCatalog>(provider => new ChangedTenantCatalog((ITenantCatalog)factory(provider), change));
        }
    }

    public TenantEntry? Find(string tenantId) => inner.Find(tenantId) is { } entry ? change(entry) : null;

    public TenantEntry? FindByHost(string host) => inner.FindByHost(host) is { } entry ? change(entry) : null;

    public bool IsUnavailableHost(string host) => inner.IsUnavailableHost(host);
}
