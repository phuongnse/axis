using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Axis.Server.Tests;

/// <summary>
/// The server reads the engine's address and budgets, and a bad value stops its start, see <c>docs/reference/model-bindings.md#bindings</c>.
/// </summary>
public sealed class EngineSettingsStartTests
{
    // Port 1 on loopback refuses connections immediately, so the database is unreachable.
    private const string UnreachableDatabase = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis;Timeout=2";

    [Theory]
    [InlineData("Ai:EngineUrl", "ftp://secret-host")]
    [InlineData("Ai:EngineUrl", "not a url secret-host")]
    [InlineData("Ai:FixRounds", "minus-secret")]
    [InlineData("Ai:FixRounds", "-7")]
    [InlineData("Ai:RequestTokenBudget", "0")]
    [InlineData("Ai:RequestTimeout", "secret-never")]
    public async Task A_bad_engine_setting_stops_the_start_and_the_message_names_the_setting_never_the_value(string setting, string value)
    {
        await using var factory = CreateFactory((setting, value));

        var exception = Assert.Throws<InvalidOperationException>(() => factory.CreateClient());

        Assert.Contains(setting, exception.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(value, exception.Message, StringComparison.Ordinal);
    }

    private static WebApplicationFactory<Program> CreateFactory(params (string Key, string Value)[] settings) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseTestPlatform();
            builder.UseSetting("Tenants:default:Hosts:0", "default.example.test");
            builder.UseSetting("Tenants:default:ConnectionString", UnreachableDatabase);
            builder.UseSetting("Tenants:default:SchemaConnectionString", UnreachableDatabase);
            foreach (var (key, value) in settings)
            {
                builder.UseSetting(key, value);
            }

            builder.UseTestOidc("default");
        });
}
