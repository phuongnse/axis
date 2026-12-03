using Axis.ControlPlane.Jobs;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Axis.ControlPlane.Integration.Tests;

/// <summary>
/// The one builder of the control plane's test hosts, see <c>docs/testing.md#shared-test-services</c>. It registers no recurring
/// job unless a test passes one in, because a recurring job queued a job in the middle of a test and raced the test's own data.
/// A test that needs a recurring job passes it, and a test that runs a job handler runs it itself.
/// </summary>
internal static class ControlPlaneHost
{
    public static WebApplicationFactory<Program> Create(Action<IWebHostBuilder> configure, params RecurringJob[] recurringJobs) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            configure(builder);
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<RecurringJob>();
                foreach (var job in recurringJobs)
                {
                    services.AddSingleton(job);
                }
            });
        });
}
