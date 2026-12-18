using System.Net;
using System.Security.Cryptography;
using System.Text;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Data.Records;
using Axis.Data.Storage;
using Axis.Tenancy;
using Axis.Tenancy.Keys;
using Axis.Tenancy.Platform;
using Axis.Tenancy.Realms;
using Microsoft.AspNetCore.Builder;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Axis.Integration.Tests;

/// <summary>
/// The agent host runs a request on its author's own key, see <c>docs/reference/model-bindings.md#a-persons-own-key</c>. The tests store a secret as the server
/// stores it: sealed in the way of the browser to the agent host's public key, then wrapped under a data key of its own, see
/// <c>docs/reference/user-administration.md#a-persons-secrets-and-ai-connections</c>. They run NexKit's engine turn on a binding that has a <c>KeyFile</c> and find the
/// key sent only to the host of the author's connection, and in no MCP call and no log (threat I33). A request whose author lost the secret ends the step
/// <c>noKey</c> and the request <c>failed</c>. A provider that refuses the key ends the step <c>keyRefused</c> and the request <c>failed</c>, and the request keeps its draft, see
/// <c>docs/reference/authoring-requests.md#states</c>. A request that reads the connection records <c>last_used_at</c> on it and on its secret, over the platform role,
/// see <c>docs/reference/platform-pages.md</c>.
/// </summary>
public sealed class AgentOwnKeyTests(PostgreSqlFixture database, NexKitEngineFixture engine) : IClassFixture<PostgreSqlFixture>, IDisposable
{
    private const string Tenant = "acme";
    private const string UserId = "author-1";
    private const string AuthorsKey = "sk-author-own-key-1234567890";
    private const string InstallationKey = "sk-installation-9901234567890";
    private const string ConnectionHost = "author-models.example";

    private readonly string _folder = Directory.CreateTempSubdirectory("axis-agent-own-key-tests-").FullName;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public void Dispose() => Directory.Delete(_folder, recursive: true);

    [Fact]
    public async Task A_plan_session_runs_on_the_authors_sealed_key_sent_only_to_the_connections_host_and_the_next_request_after_the_secret_was_removed_ends_noKey()
    {
        var platform = await CellTestPlatform.CreateAsync(database, new Uri("https://127.0.0.1:1/realms/axis"), CancellationToken);
        var tenantDatabase = await CellTestPlatform.AddRealmTenantAsync(
            database, platform, Tenant, "active", new Uri("https://127.0.0.1:1/"), "users-secret-1", CancellationToken, host: "acme.example.test");
        await AgentTokenUsageTests.AddAgentAccessAsync(platform, Tenant);
        var hostKey = NewHostKey(_folder);
        await StoreConnectionAsync(platform, Tenant, UserId, hostKey.Public, AuthorsKey, $"http://{ConnectionHost}");
        var logs = new LogCollector();
        var model = new AgentTokenUsageTests.KeyRecordingHandler();
        var mcp = new AgentTokenUsageTests.ApplicationsMcp();
        var engineAddress = await engine.BaseAddressAsync();
        await using var host = Build(platform, hostKey.File, engineAddress, logs, model, mcp);
        await host.Services.GetRequiredService<BackgroundTenantCatalog>().LoadAsync(CancellationToken);
        using var http = new HttpClient();
        var first = await AddRequestAsync(tenantDatabase);
        var refreshToken = await StartPlanAsync(host, http, engineAddress, Tenant, tenantDatabase, first, CancellationToken);
        var turn = host.Services.GetRequiredService<EngineTurn>();
        Assert.True(await LastUsedIsNullAsync(platform, "person_secrets"));
        Assert.True(await LastUsedIsNullAsync(platform, "person_ai_connections"));

        await AgentPlanningTests.RunTurnsAsync(turn, tenant: Tenant);

        // The read for the request recorded the use on the connection and on its secret, over the platform role that may update that column alone.
        Assert.False(await LastUsedIsNullAsync(platform, "person_secrets"));
        Assert.False(await LastUsedIsNullAsync(platform, "person_ai_connections"));

        // The key reached only the host of the author's connection, and neither the binding's endpoint nor its key file was used.
        Assert.Equal("awaitingApproval", await StateAsync(tenantDatabase, first));
        Assert.NotEmpty(model.Keys);
        Assert.All(model.Keys, key => Assert.Equal(AuthorsKey, key));
        Assert.All(model.Uris, uri => Assert.Equal(ConnectionHost, uri.Host));
        Assert.NotEmpty(mcp.Seen);
        Assert.All(mcp.Seen, seen => Assert.DoesNotContain(AuthorsKey, seen, StringComparison.Ordinal));
        AssertHeldNowhere(logs, AuthorsKey, InstallationKey, refreshToken);
        var calls = model.Keys.Count;

        // The author removes the secret, which is how the server removes it: the secret and then its data key.
        await PostgreSqlServer.AdminScalarAsync(
            platform,
            $"WITH removed AS (DELETE FROM platform.person_secrets WHERE tenant_id = '{Tenant}' AND user_id = '{UserId}' RETURNING data_key_id) DELETE FROM platform.person_secret_keys WHERE id IN (SELECT data_key_id FROM removed) RETURNING 1",
            CancellationToken);
        var second = await AddRequestAsync(tenantDatabase);
        await StartPlanAsync(host, http, engineAddress, Tenant, tenantDatabase, second, CancellationToken);

        await AgentPlanningTests.RunTurnsAsync(turn, tenant: Tenant);

        Assert.Equal("failed", await StateAsync(tenantDatabase, second));
        Assert.Equal(
            "noKey",
            Convert.ToString(await PostgreSqlServer.AdminScalarAsync(
                tenantDatabase,
                $"SELECT outcome FROM axis.authoring_request_steps WHERE request_id = '{second}' ORDER BY ordinal DESC LIMIT 1",
                CancellationToken)));
        // The request made no model call, so no other key paid for it.
        Assert.Equal(calls, model.Keys.Count);
        AssertHeldNowhere(logs, AuthorsKey, InstallationKey, refreshToken);
    }

    [Fact]
    public async Task A_provider_that_refuses_the_authors_key_ends_the_step_keyRefused_the_request_failed_and_keeps_its_draft()
    {
        var platform = await CellTestPlatform.CreateAsync(database, new Uri("https://127.0.0.1:1/realms/axis"), CancellationToken);
        var tenantDatabase = await CellTestPlatform.AddRealmTenantAsync(
            database, platform, Tenant, "active", new Uri("https://127.0.0.1:1/"), "users-secret-1", CancellationToken, host: "acme.example.test");
        await AgentTokenUsageTests.AddAgentAccessAsync(platform, Tenant);
        var hostKey = NewHostKey(_folder);
        await StoreConnectionAsync(platform, Tenant, UserId, hostKey.Public, AuthorsKey, $"http://{ConnectionHost}");
        var logs = new LogCollector();
        var model = new AgentTokenUsageTests.KeyRecordingHandler { Refuse = HttpStatusCode.Unauthorized };
        var mcp = new AgentTokenUsageTests.ApplicationsMcp();
        var engineAddress = await engine.BaseAddressAsync();
        await using var host = Build(platform, hostKey.File, engineAddress, logs, model, mcp);
        await host.Services.GetRequiredService<BackgroundTenantCatalog>().LoadAsync(CancellationToken);
        using var http = new HttpClient();
        var request = await AddRequestAsync(tenantDatabase);
        var draft = Guid.CreateVersion7();
        await PostgreSqlServer.AdminScalarAsync(tenantDatabase, $"UPDATE axis.authoring_requests SET draft_id = '{draft}' WHERE id = '{request}' RETURNING 1", CancellationToken);
        var refreshToken = await StartPlanAsync(host, http, engineAddress, Tenant, tenantDatabase, request, CancellationToken);

        await AgentPlanningTests.RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>(), tenant: Tenant);

        Assert.Equal("failed", await StateAsync(tenantDatabase, request));
        Assert.Equal(
            "keyRefused",
            Convert.ToString(await PostgreSqlServer.AdminScalarAsync(
                tenantDatabase,
                $"SELECT outcome FROM axis.authoring_request_steps WHERE request_id = '{request}' ORDER BY ordinal DESC LIMIT 1",
                CancellationToken)));
        Assert.Equal(
            draft.ToString(),
            Convert.ToString(await PostgreSqlServer.AdminScalarAsync(tenantDatabase, $"SELECT draft_id FROM axis.authoring_requests WHERE id = '{request}'", CancellationToken)));
        // One call, with the author's key to the author's host: the refusal is not tried again and no other key is tried.
        Assert.Equal(AuthorsKey, Assert.Single(model.Keys));
        Assert.Equal(ConnectionHost, Assert.Single(model.Uris).Host);
        AssertHeldNowhere(logs, AuthorsKey, InstallationKey, refreshToken);
    }

    /// <summary>A key pair for the agent host, written as the PEM file that <c>Ai:HostKeyFile</c> names. <c>Public</c> is the half that a browser seals to.</summary>
    internal static (string File, ECParameters Public) NewHostKey(string folder)
    {
        var file = Path.Combine(folder, "agent-host-key.pem");
        using var key = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        File.WriteAllText(file, key.ExportPkcs8PrivateKeyPem());
        return (file, key.ExportParameters(includePrivateParameters: false));
    }

    // The cipher of the platform's secret key, which seals the secrets of a tenant row.
    internal static TenantSecretCipher Cipher() =>
        TenantSecretCipher.Load(
            new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { [TenantSecretCipher.KeySetting] = TestPlatform.SecretKey }).Build());

    /// <summary>
    /// Gives the person an AI connection and the sealed secret that it names, stored as the server stores them: <paramref name="key"/> sealed with HPKE to the agent host's
    /// public key, with the info <c>axis person secret v1</c> and the associated data <c>&lt;user id&gt;\0&lt;NAME&gt;</c>, wrapped under a data key of its own that the
    /// installation key encrypts, see <c>OwnSecretEndpoints</c>.
    /// </summary>
    internal static async Task StoreConnectionAsync(string platform, string tenantId, string userId, ECParameters hostPublic, string key, string endpoint)
    {
        const string name = "ANTHROPIC_KEY";
        var cipher = Cipher();
        var sealedValue = Hpke.Seal(hostPublic, "axis person secret v1"u8, Encoding.UTF8.GetBytes($"{userId}\0{name}"), Encoding.UTF8.GetBytes(key));
        var keyId = Guid.CreateVersion7();
        var raw = RandomNumberGenerator.GetBytes(TenantSecretCipher.KeySize);
        await using var context = new PlatformDbContext(new DbContextOptionsBuilder<PlatformDbContext>().UseNpgsql(platform).Options);
        context.PersonSecretKeys.Add(new PersonSecretKeyRow
        {
            Id = keyId,
            Key = cipher.Encrypt(tenantId, TenantSecretFields.PersonSecretKey(keyId), Convert.ToBase64String(raw)),
        });
        await context.SaveChangesAsync(CancellationToken);
        context.PersonSecrets.Add(new PersonSecretRow
        {
            TenantId = tenantId,
            UserId = userId,
            Name = name,
            SealedValue = TenantSecretCipher.FromKey(raw).EncryptBytes(tenantId, TenantSecretFields.PersonSecretValue(userId, name), sealedValue),
            DataKeyId = keyId,
            UpdatedAt = DateTimeOffset.UtcNow,
        });
        context.PersonAiConnections.Add(new PersonAiConnectionRow
        {
            Id = Guid.CreateVersion7(),
            TenantId = tenantId,
            UserId = userId,
            Name = "Anthropic",
            Provider = AiProviders.Anthropic,
            Endpoint = endpoint,
            SecretName = name,
            UpdatedAt = DateTimeOffset.UtcNow,
        });
        await context.SaveChangesAsync(CancellationToken);
    }

    /// <summary>Gives the request its author's refresh token and the engine's state document of a request that plans, so the first turn runs the plan session. It answers the refresh token.</summary>
    internal static async Task<string> StartPlanAsync(
        WebApplication host, HttpClient http, Uri engineAddress, string tenantId, string tenantDatabase, Guid requestId, CancellationToken cancellationToken)
    {
        var refreshToken = $"refresh-token-{tenantId}-{requestId:N}";
        var values = host.Services.GetRequiredService<SensitiveValues>();
        var stored = await values.EncryptTextAsync(AuthoringRequestTokens.Scope(tenantId, requestId), AuthoringRequestTokens.FieldName, refreshToken, cancellationToken);
        await PostgreSqlServer.AdminScalarAsync(
            tenantDatabase,
            $"UPDATE axis.authoring_requests SET refresh_token = '\\x{Convert.ToHexString(stored)}'::bytea WHERE id = '{requestId}' RETURNING 1",
            cancellationToken);
        var client = EngineTestDocuments.Client(http, engineAddress);
        var now = DateTimeOffset.UtcNow;
        var created = await EngineTestDocuments.CreatedAsync(client, requestId, now, cancellationToken);
        var started = await EngineTestDocuments.StartedForPlanAsync(client, created, requestId, now, cancellationToken);
        Assert.True(await host.Services.GetRequiredService<AuthoringRequestStore>().WriteEngineStateAsync(tenantId, requestId, 0, started.ToJsonString(), cancellationToken));
        return refreshToken;
    }

    private static void AssertHeldNowhere(LogCollector logs, params string[] values)
    {
        foreach (var value in values)
        {
            Assert.DoesNotContain(logs.Entries, entry => entry.Contains(value, StringComparison.Ordinal));
        }
    }

    private static async Task<bool> LastUsedIsNullAsync(string platform, string table) =>
        Convert.ToBoolean(await PostgreSqlServer.AdminScalarAsync(
            platform, $"SELECT last_used_at IS NULL FROM platform.{table} WHERE tenant_id = '{Tenant}' AND user_id = '{UserId}'", CancellationToken));

    private static async Task<Guid> AddRequestAsync(string tenantDatabase)
    {
        var id = Guid.CreateVersion7();
        await PostgreSqlServer.AdminScalarAsync(
            tenantDatabase,
            $"INSERT INTO axis.authoring_requests (id, application_id, author, text, state) VALUES ('{id}', '{AgentTokenUsageTests.ApplicationId}', '{UserId}', 'Add a cost centre.', 'planning') RETURNING 1",
            CancellationToken);
        return id;
    }

    private static async Task<string> StateAsync(string tenantDatabase, Guid id) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(tenantDatabase, $"SELECT state FROM axis.authoring_requests WHERE id = '{id}'", CancellationToken)) ?? "";

    // A directory agent host whose binding has a KeyFile, so every session runs on its author's connection. The host is not started, so only the turns of the test run.
    private WebApplication Build(
        string platform, string hostKeyFile, Uri engineAddress, LogCollector logs, AgentTokenUsageTests.KeyRecordingHandler model, AgentTokenUsageTests.ApplicationsMcp mcp)
    {
        var keyFile = Path.Combine(_folder, "key");
        File.WriteAllText(keyFile, InstallationKey + "\n");
        return AgentTestHost.Build(
            aiOn: true,
            new Dictionary<string, string?>
            {
                ["Tenancy:Source"] = "directory",
                ["ConnectionStrings:Platform"] = PostgreSqlServer.RuntimeConnectionString(platform),
                ["Platform:SecretKey"] = TestPlatform.SecretKey,
                ["Ai:Bindings:main:Kind"] = "anthropic",
                ["Ai:Bindings:main:Endpoint"] = "http://models.example",
                ["Ai:Bindings:main:Model"] = "model-1",
                ["Ai:Bindings:main:KeyFile"] = keyFile,
                ["Ai:HostKeyFile"] = hostKeyFile,
                ["Ai:EngineUrl"] = engineAddress.ToString(),
            },
            logs,
            services =>
            {
                services.AddHttpClient(ModelAdapters.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => model);
                services.AddHttpClient(AgentTokenUsageTests.RealmClientName).ConfigurePrimaryHttpMessageHandler(() => new StubIdentityProvider());
                services.AddHttpClient(AuthorMcpClient.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => mcp);
            });
    }
}
