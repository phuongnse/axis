using System.Net;
using Axis.Agent.Models;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using static Axis.Agent.Tests.ModelTestData;

namespace Axis.Agent.Tests;

public sealed class TenantModelAdaptersTests : IDisposable
{
    private const string InstallationKey = "sk-installation-key-12345678901";
    private const string AuthorKeyValue = "sk-author-key-12345678901";

    private const string AnthropicAnswer = """{"content":[{"type":"text","text":"ok"}],"stop_reason":"end_turn","usage":{"input_tokens":3,"output_tokens":4}}""";
    private const string OpenAiAnswer = """{"choices":[{"message":{"content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":4}}""";

    private readonly string _folder = Directory.CreateTempSubdirectory("axis-agent-tenant-key-tests-").FullName;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public void Dispose() => Directory.Delete(_folder, recursive: true);

    [Theory]
    [InlineData(ModelBindingKind.Anthropic, "x-api-key", AuthorKeyValue, AnthropicAnswer)]
    [InlineData(ModelBindingKind.OpenAiCompatible, "Authorization", "Bearer " + AuthorKeyValue, OpenAiAnswer)]
    public async Task An_authors_key_goes_in_the_header_of_the_kind_and_the_installations_key_is_never_sent(ModelBindingKind kind, string header, string sent, string answer)
    {
        await using var provider = Provider(new RecordingHandler().Answer(HttpStatusCode.OK, answer), out var handler);

        var adapter = provider.GetRequiredService<TenantModelAdapters>().ForAuthor("a", "main", new AuthorKey(kind, "http://models.example", AuthorKeyValue));
        await adapter.CallAsync(Call(), CancellationToken);

        var request = Assert.Single(handler.Requests);
        Assert.Equal(sent, request.Headers[header]);
        Assert.DoesNotContain(InstallationKey, request.Headers.Values, StringComparer.Ordinal);
    }

    [Fact]
    public async Task An_authors_key_for_a_missing_binding_fails_and_the_message_holds_no_key()
    {
        await using var provider = Provider(new RecordingHandler(), out _);

        var exception = Assert.Throws<InvalidOperationException>(
            () => provider.GetRequiredService<TenantModelAdapters>().ForAuthor("a", "other", new AuthorKey(ModelBindingKind.Anthropic, "http://models.example", AuthorKeyValue)));

        Assert.Contains("Ai:Bindings", exception.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(AuthorKeyValue, exception.ToString(), StringComparison.Ordinal);
    }

    private ServiceProvider Provider(RecordingHandler recording, out RecordingHandler handler)
    {
        handler = recording;
        var keyFile = Path.Combine(_folder, "key");
        File.WriteAllText(keyFile, InstallationKey + "\n");
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddAxisAgent(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Ai:Bindings:main:Kind"] = "anthropic",
            ["Ai:Bindings:main:Endpoint"] = "http://models.example",
            ["Ai:Bindings:main:Model"] = "model-1",
            ["Ai:Bindings:main:KeyFile"] = keyFile,
            ["Ai:DefaultBinding"] = "main",
            ["Tenants:a:Hosts:0"] = "a.example.test",
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=unused",
        }).Build(), new TestEnvironment());
        services.AddHttpClient(ModelAdapters.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => recording);
        return services.BuildServiceProvider();
    }
}
