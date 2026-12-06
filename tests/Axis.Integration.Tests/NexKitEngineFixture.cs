using DotNet.Testcontainers.Builders;
using DotNet.Testcontainers.Containers;

[assembly: AssemblyFixture(typeof(Axis.Integration.Tests.NexKitEngineFixture))]

namespace Axis.Integration.Tests;

/// <summary>
/// One real container of NexKit's engine, <c>nexkit-engine serve</c>, shared by the whole run. It starts the first time a test needs it,
/// so a run that needs no engine never starts one. The fixture removes the container when the run ends. The engine holds no state,
/// so tests share it. See <c>docs/reference/authoring-request-engine.md#the-calls</c>.
/// </summary>
public sealed class NexKitEngineFixture : IAsyncDisposable
{
    /// <summary>The pinned image. Keep it equal to the entry of <c>scripts/docker-images.json</c>, which a test of the scripts checks.</summary>
    public const string Image = "ghcr.io/phuongnse/nexkit-engine:7.1.1";

    /// <summary>The port the engine listens on in its container.</summary>
    private const int ContainerPort = 8080;

    // The start takes no test's cancellation token, so cancelling one test does not fail the other.
    private readonly Lazy<Task<IContainer>> _container = new(StartContainerAsync);

    /// <summary>Starts the container if no test has yet, and returns the address of <c>nexkit-engine serve</c> on the host.</summary>
    public async Task<Uri> BaseAddressAsync()
    {
        var container = await _container.Value;
        return new Uri($"http://{container.Hostname}:{container.GetMappedPublicPort(ContainerPort)}");
    }

    /// <summary>Starts the container if no test has yet, and returns its id, for <c>docker exec</c> of <c>nexkit-engine &lt;call&gt;</c> into it.</summary>
    public async Task<string> ContainerIdAsync() => (await _container.Value).Id;

    public async ValueTask DisposeAsync()
    {
        // A failed start already removed its container.
        if (_container.IsValueCreated && _container.Value.IsCompletedSuccessfully)
        {
            await _container.Value.Result.DisposeAsync();
        }
    }

    private static async Task<IContainer> StartContainerAsync()
    {
        // The image has no curl, so the wait reads the line that serve prints once it listens.
        var container = new ContainerBuilder(Image)
            .WithPortBinding(ContainerPort, assignRandomHostPort: true)
            .WithWaitStrategy(Wait.ForUnixContainer().UntilMessageIsLogged("nexkit-engine serves http://"))
            .Build();
        try
        {
            await container.StartAsync();
            return container;
        }
        catch
        {
            await container.DisposeAsync();
            throw;
        }
    }
}
