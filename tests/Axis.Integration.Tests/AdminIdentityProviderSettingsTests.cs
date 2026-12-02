using Axis.Admin;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;

namespace Axis.Integration.Tests;

/// <summary>
/// The identity provider settings of <c>tenant create</c> and <c>tenant restore</c> say whether the realm is set up in Development, which is
/// the only case where its metadata document policy fetches documents over <c>http</c> from loopback
/// (<c>docs/reference/mcp-server.md#client-registration</c>). Every other environment says no.
/// </summary>
public sealed class AdminIdentityProviderSettingsTests
{
    [Theory]
    [InlineData("Development", true)]
    [InlineData("Testing", false)]
    [InlineData("Production", false)]
    [InlineData("Staging", false)]
    public void Only_the_Development_environment_sets_the_development_flag(string environment, bool development)
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            [AdminCommands.IdentityProviderUrlSetting] = "https://identity.example.test/",
            [AdminCommands.IdentityProviderAdminClientIdSetting] = "admin",
            [AdminCommands.IdentityProviderAdminClientSecretSetting] = "secret",
        }).Build();

        var admin = AdminCommands.ReadIdentityProvider(configuration, new Environment(environment), out var problem);

        Assert.Equal("", problem);
        Assert.Equal(development, admin!.Development);
    }

    private sealed class Environment(string name) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = name;

        public string ApplicationName { get; set; } = "Axis.Admin";

        public string ContentRootPath { get; set; } = "/";

        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
