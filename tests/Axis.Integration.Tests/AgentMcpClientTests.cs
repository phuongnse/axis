using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Processes.Storage;
using Microsoft.AspNetCore.Builder;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using static Axis.Integration.Tests.AgentPlanningTests;

namespace Axis.Integration.Tests;

/// <summary>
/// A plan session of the engine turn calls the tenant's MCP server as the author through <see cref="AuthorMcpClient"/>, see
/// <c>docs/reference/authoring-requests.md#acting-for-the-author</c> and <c>docs/reference/model-bindings.md#the-runner</c>. The realm, the author and the server come from
/// <see cref="AuthoringRealm"/>, and the client reaches the server through its in-memory handler. The request is sent through the send route, so it has the engine's document, and the
/// test runs the turns of the real engine. The session lists the tools of the server and offers them to the model, and the model reads the resources of the application with the
/// token of the send. When the author has lost the role, the server answers 403, and the request ends <c>failed</c> with the outcome <c>tokenEnded</c>, no token and no model call.
/// </summary>
public sealed class AgentMcpClientTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    private readonly AuthoringRealm _realm = new(keycloak, database, engine);

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_plan_session_lists_and_reads_the_resources_of_the_application_as_the_author()
    {
        using var client = await _realm.SignInAsync();
        var id = await SendAsync(client);
        var script = new ScriptedModelAdapter(
        [
            ToolUse("list-1", "list_resources", """{"application":"PurchaseRequests"}""", 10, 5),
            Plan("Purchases get a cost centre.", 100, 20),
        ]);
        var recording = new RecordingHandler(_realm.Factory.Server.CreateHandler());
        await using var host = await BuildAgentAsync(script, recording, new LogCollector());

        await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>());

        Assert.Equal("awaitingApproval", await StateAsync(id));
        // The session lists the tools of the server as the author, and the model is offered them.
        Assert.Contains("list_resources", recording.ToolCalls);
        Assert.Contains(script.Calls[0].Tools, tool => tool.Name == "list_resources");
        var result = Assert.Single(script.Calls[1].Messages.SelectMany(message => message.Content).OfType<ModelToolResult>());
        Assert.False(result.IsError);
        Assert.Contains("application.json", result.Content, StringComparison.Ordinal);
        Assert.Equal("1:plan:-:135:true", await StepsAsync(id));
    }

    [Fact]
    public async Task A_plan_session_of_an_author_who_lost_the_role_ends_the_request_failed_with_the_outcome_tokenEnded_no_token_and_no_model_call()
    {
        using var client = await _realm.SignInAsync();
        var id = await SendAsync(client);
        await _realm.RemoveAuthorRoleAsync();
        var script = new ScriptedModelAdapter([]);
        var logs = new LogCollector();
        await using var host = await BuildAgentAsync(script, new RecordingHandler(_realm.Factory.Server.CreateHandler()), logs);

        await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>());

        Assert.Equal("failed", await StateAsync(id));
        Assert.Equal("1:plan:tokenEnded:0:true", await StepsAsync(id));
        Assert.Equal("true", await ScalarAsync($"SELECT (refresh_token IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Empty(script.Calls);
        // The realm still refreshed the token, so it was the MCP server that refused the author.
        Assert.DoesNotContain(logs.Entries, entry => entry.Contains("refused the token of authoring request", StringComparison.Ordinal));
        Assert.Contains(logs.Entries, entry => entry.Contains("has ended, so the request stops as failed", StringComparison.Ordinal));
    }

    public async ValueTask InitializeAsync()
    {
        await _realm.InitializeAsync();

        // A move of the request stores its author's notice in axis.notifications, so the tenant's database holds the processes module's tables and the runtime role may write them.
        await using (var processes = new ProcessesDbContext(new DbContextOptionsBuilder<ProcessesDbContext>().UseNpgsql(_realm.SchemaConnection).Options))
        {
            await processes.Database.MigrateAsync(CancellationToken);
        }

        await PostgreSqlServer.GrantRuntimeRoleAsync(_realm.SchemaConnection, CancellationToken);
    }

    public async ValueTask DisposeAsync() => await _realm.DisposeAsync();

    // The host is built and not started, so only the test's turns run. The client reaches the server of the factory through its in-memory handler, as a host would reach it over the network.
    private async Task<WebApplication> BuildAgentAsync(ScriptedModelAdapter script, RecordingHandler recording, LogCollector logs)
    {
        var settings = _realm.AgentSettings();
        settings["Ai:EngineUrl"] = (await engine.BaseAddressAsync()).ToString();
        return AgentTestHost.Build(
            aiOn: true,
            settings,
            logs,
            services =>
            {
                services.AddSingleton(script);
                services.AddHttpClient(AuthorMcpClient.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => recording);
            });
    }

    private async Task<string> ScalarAsync(string sql) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(_realm.SchemaConnection, sql, CancellationToken), System.Globalization.CultureInfo.InvariantCulture) ?? "";

    private Task<string> StateAsync(Guid id) => ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'");

    private Task<string> StepsAsync(Guid id) =>
        ScalarAsync($"SELECT string_agg(ordinal || ':' || kind || ':' || coalesce(outcome, '-') || ':' || tokens || ':' || (finished_at IS NOT NULL), ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}'");
}
