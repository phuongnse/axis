using Axis.Data.Engine;
using Microsoft.Extensions.Configuration;

namespace Axis.Data.Tests;

/// <summary>The one parser of the engine's address and budgets that the agent host and the server share, see <c>docs/reference/model-bindings.md#bindings</c>.</summary>
public sealed class EngineSettingsTests
{
    [Fact]
    public void Without_settings_each_value_is_its_default()
    {
        var settings = EngineSettings.Load(Load());

        Assert.Equal(new Uri("http://engine:8080"), settings.EngineUrl);
        Assert.Equal(3, settings.FixRounds);
        Assert.Equal(2_000_000, settings.RequestTokenBudget);
        Assert.Equal(TimeSpan.FromMinutes(30), settings.RequestTimeout);
    }

    [Fact]
    public void Each_setting_is_read_back()
    {
        var settings = EngineSettings.Load(Load(
            ("Ai:EngineUrl", " http://127.0.0.1:8080 "),
            ("Ai:FixRounds", "0"),
            ("Ai:RequestTokenBudget", "123456"),
            ("Ai:RequestTimeout", "00:45:00")));

        Assert.Equal(new Uri("http://127.0.0.1:8080"), settings.EngineUrl);
        Assert.Equal(0, settings.FixRounds);
        Assert.Equal(123_456, settings.RequestTokenBudget);
        Assert.Equal(TimeSpan.FromMinutes(45), settings.RequestTimeout);
    }

    [Theory]
    [InlineData("Ai:EngineUrl", "ftp://secret-host")]
    [InlineData("Ai:EngineUrl", "secret-host")]
    [InlineData("Ai:FixRounds", "-1")]
    [InlineData("Ai:FixRounds", "many-secret")]
    [InlineData("Ai:RequestTokenBudget", "0")]
    [InlineData("Ai:RequestTimeout", "00:00:00")]
    [InlineData("Ai:RequestTimeout", "secret-never")]
    public void A_bad_value_stops_the_load_naming_the_setting_and_never_the_value(string setting, string value)
    {
        var exception = Assert.Throws<InvalidOperationException>(() => EngineSettings.Load(Load((setting, value))));

        Assert.Contains(setting, exception.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(value, exception.Message, StringComparison.Ordinal);
    }

    private static IConfiguration Load(params (string Key, string Value)[] settings) =>
        new ConfigurationBuilder().AddInMemoryCollection(settings.Select(setting => new KeyValuePair<string, string?>(setting.Key, setting.Value))).Build();
}
