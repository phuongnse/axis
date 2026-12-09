using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using Axis.Admin;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Data.Records;
using Axis.Data.Storage;
using Axis.Tenancy.Keys;
using Axis.Tenancy.Realms;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Axis.Integration.Tests;

/// <summary>
/// A request whose token for the agent host has ended stops as <c>failed</c> and loses its token, see <c>docs/reference/authoring-requests.md#acting-for-the-author</c>.
/// The realm is made by <see cref="TenantRealm"/> in a real Keycloak. A plan session on the engine turn, on NexKit's real engine, asks for the access token first. A stored token
/// that the realm refuses with <c>invalid_grant</c> ends the request <c>failed</c> with a <c>plan:tokenEnded</c> step and no token, the model is never called, and the token text
/// reaches no log. That the engine's commit erases the token when a request ends, and that an ended token stops a request, are proved by <c>AuthoringRequestEngineStateTests</c> and
/// <c>EngineTurnRunAgentTests</c>.
/// </summary>
public sealed class AgentRequestTokenTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    private const string PlatformSecret = "platform-secret-1";
    private const string AgentSecret = "agent-secret-1";
    private const string ActivationSecret = "activation-secret-1";
    private const string Tenant = "a";

    private readonly string _realm = $"t{Guid.NewGuid():N}"[..16];
    private readonly string _dataKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
    private readonly HttpClient _http = new(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });
    private Uri _baseAddress = null!;
    private string _adminToken = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    private Uri Authority => new(_baseAddress, $"realms/{_realm}");

    [Fact]
    public async Task A_plan_session_whose_stored_token_the_realm_refuses_ends_failed_with_no_token_the_step_outcome_tokenEnded_and_no_model_call()
    {
        var (connectionString, requestId) = await CreateRequestAsync("planning", "not-a-refresh-token-4815162342");
        var logs = new LogCollector();
        var script = new ScriptedModelAdapter([]);
        await using var host = await BuildAgentAsync(connectionString, logs, script);
        using var http = new HttpClient();
        var client = EngineTestDocuments.Client(http, await engine.BaseAddressAsync());
        var now = DateTimeOffset.UtcNow;
        var created = await EngineTestDocuments.CreatedAsync(client, requestId, now, CancellationToken);
        var document = await EngineTestDocuments.StartedForPlanAsync(client, created, requestId, now, CancellationToken);
        Assert.True(await host.Services.GetRequiredService<AuthoringRequestStore>().WriteEngineStateAsync(Tenant, requestId, 0, document.ToJsonString(), CancellationToken));

        Assert.Equal([true], await AgentPlanningTests.RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>()));

        Assert.Equal("failed", await StateAsync(connectionString, requestId));
        Assert.Equal("true|true|true", await ScalarAsync(connectionString, $"SELECT (refresh_token IS NULL) || '|' || (finished_at IS NOT NULL) || '|' || (claimed_by IS NULL) FROM axis.authoring_requests WHERE id = '{requestId}'"));
        Assert.Equal("1:plan:tokenEnded:0:true", await StepsAsync(connectionString, requestId));
        Assert.Empty(script.Calls);
        Assert.Contains(logs.Entries, entry => entry.Contains("refused the token of authoring request", StringComparison.Ordinal));
        Assert.Contains(logs.Entries, entry => entry.Contains("has ended, so the request stops as failed", StringComparison.Ordinal));
        Assert.DoesNotContain(logs.Entries, entry => entry.Contains("4815162342", StringComparison.Ordinal));
    }

    public async ValueTask InitializeAsync()
    {
        _baseAddress = await keycloak.BaseAddressAsync();
        _adminToken = await MasterTokenAsync();
        await new TenantRealm(_http, new IdentityProviderAdmin(_baseAddress, KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret))
            .EnsureAsync(_realm, "Acme", new TenantRealmSecrets(PlatformSecret, ActivationSecret, "users-secret-1", AgentSecret), new Dictionary<string, string>(), CancellationToken);
    }

    public async ValueTask DisposeAsync()
    {
        using var request = new HttpRequestMessage(HttpMethod.Delete, new Uri(_baseAddress, $"admin/realms/{_realm}"));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _adminToken);
        using var response = await _http.SendAsync(request, CancellationToken);
        Assert.True(response.IsSuccessStatusCode || response.StatusCode == HttpStatusCode.NotFound,
            $"{response.RequestMessage?.Method} {response.RequestMessage?.RequestUri} returned {(int)response.StatusCode} {response.StatusCode}.");
        _http.Dispose();
    }

    // The token is encrypted with the tenant's data key for the request, as the server stores it, and written as the superuser of the container.
    private async Task<(string ConnectionString, Guid RequestId)> CreateRequestAsync(string state, string? refreshToken)
    {
        var connectionString = await database.CreateDatabaseAsync("agent_token", CancellationToken);
        await DataDatabaseFixture.MigrateTenantAsync(connectionString, CancellationToken);
        var requestId = Guid.CreateVersion7();
        await ScalarAsync(
            connectionString,
            $"INSERT INTO axis.authoring_requests (id, application_id, author, text, state) VALUES ('{requestId}', '{Guid.NewGuid()}', 'author-1', 'Add a field.', '{state}') RETURNING 1");
        if (refreshToken is not null)
        {
            var values = new SensitiveValues(new TenantKeys(new ConfigurationTenantKeySource(new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?> { [$"Tenants:{Tenant}:DataKeys:1"] = _dataKey })
                .Build())));
            var stored = await values.EncryptTextAsync(AuthoringRequestTokens.Scope(Tenant, requestId), AuthoringRequestTokens.FieldName, refreshToken, CancellationToken);
            await ScalarAsync(connectionString, $"UPDATE axis.authoring_requests SET refresh_token = '\\x{Convert.ToHexString(stored)}'::bytea WHERE id = '{requestId}' RETURNING 1");
        }

        return (connectionString, requestId);
    }

    // The host is built and not started, so only the test's turn runs. The scripted adapter stands in the model, so no real model can be called.
    private async Task<WebApplication> BuildAgentAsync(string connectionString, LogCollector logs, ScriptedModelAdapter script)
    {
        var settings = AgentTestHost.TenantSettings(Tenant, $"{Tenant}.example.test", PostgreSqlServer.RuntimeConnectionString(connectionString), Authority, PlatformSecret, AgentSecret, _dataKey);
        settings["Ai:EngineUrl"] = (await engine.BaseAddressAsync()).ToString();
        return AgentTestHost.Build(aiOn: true, settings, logs, services => services.AddSingleton(script));
    }

    private static async Task<string> ScalarAsync(string connectionString, string sql) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(connectionString, sql, CancellationToken), System.Globalization.CultureInfo.InvariantCulture) ?? "";

    private static Task<string> StateAsync(string connectionString, Guid requestId) =>
        ScalarAsync(connectionString, $"SELECT state FROM axis.authoring_requests WHERE id = '{requestId}'");

    private static Task<string> StepsAsync(string connectionString, Guid requestId) =>
        ScalarAsync(
            connectionString,
            $"SELECT string_agg(ordinal || ':' || kind || ':' || coalesce(outcome, '-') || ':' || tokens || ':' || (finished_at IS NOT NULL), ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{requestId}'");

    private async Task<string> MasterTokenAsync()
    {
        using var content = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials",
            ["client_id"] = KeycloakFixture.AdminClientId,
            ["client_secret"] = KeycloakFixture.AdminClientSecret,
        });
        using var response = await _http.PostAsync(new Uri(_baseAddress, "realms/master/protocol/openid-connect/token"), content, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(CancellationToken);
        return body.GetProperty("access_token").GetString()!;
    }
}
