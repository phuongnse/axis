using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Data.Engine;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace Axis.Integration.Tests;

/// <summary>
/// The server reaches NexKit's engine through the client it registers at <c>Ai:EngineUrl</c>, on the pinned engine, see
/// <c>docs/reference/authoring-request-engine.md#the-calls</c>.
/// </summary>
public sealed class ServerEngineClientTests(PostgreSqlFixture database, NexKitEngineFixture engine) : IClassFixture<PostgreSqlFixture>
{
    private const string Plan =
        """{"summary":"Add a field.","questions":[],"changes":["Add the field."],"decisions":[],"risks":[],"checks":["The form shows it."],"checklist":[],"details":[]}""";

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_servers_registered_engine_client_gets_a_step_answer_for_a_moved_state_document_from_the_real_engine()
    {
        using var folder = StudioPublishTests.NewFolder();
        var connectionString = await database.CreateDatabaseAsync("server_engine_client", CancellationToken);
        var address = await engine.BaseAddressAsync();
        await using var factory = StudioPublishTests.NewFactory(folder.Path, [("a", "a.example.test", connectionString)])
            .WithWebHostBuilder(builder =>
            {
                builder.UseSetting("Ai:EngineUrl", address.ToString());
                builder.UseSetting("Ai:FixRounds", "4");
            });
        var client = factory.Services.GetRequiredService<EngineClient>();
        var settings = factory.Services.GetRequiredService<EngineSettings>();
        var id = Guid.NewGuid();
        var document = EngineStateDocument.FromRequest(new AuthoringRequestToMove(id, "working", Guid.NewGuid(), Plan, 0, 0, false, 0));

        var answer = await client.StepAsync(
            new JsonObject
            {
                ["state"] = JsonNode.Parse(document.ToJsonString()),
                ["event"] = new JsonObject { ["protocol"] = 1, ["kind"] = "tick", ["id"] = "tick-1", ["item"] = id.ToString("D"), ["at"] = "2026-12-06T10:00:00Z", ["wait"] = "w0" },
                ["policies"] = EnginePolicies.Step(settings, false, false),
            },
            CancellationToken);

        Assert.Equal(address, settings.EngineUrl);
        Assert.Equal(4, settings.FixRounds);
        Assert.Equal(1, answer["protocol"]!.GetValue<int>());
        Assert.Equal("working", answer["state"]!["state"]!.GetValue<string>());
        // The registration is the server's own: the client calls the engine over HTTP, not through a double.
        Assert.IsType<EngineHttpTransport>(factory.Services.GetRequiredService<IEngineTransport>());
    }
}
