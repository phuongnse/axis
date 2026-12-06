using Microsoft.Extensions.DependencyInjection;

namespace Axis.Integration.Tests;

/// <summary>
/// Turns the tenant's application packages switch on for every tenant of a test host, see
/// <c>docs/reference/studio-packages.md#the-authoring-api</c>, through <see cref="ChangedTenantCatalog"/>.
/// </summary>
internal static class PackagesOnCatalog
{
    /// <summary>Replaces the host's registered catalog with one that has the switch on for every tenant.</summary>
    public static void Switch(IServiceCollection services) =>
        ChangedTenantCatalog.Change(services, entry => entry with { ApplicationPackages = true });
}
