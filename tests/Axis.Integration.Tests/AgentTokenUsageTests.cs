using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Data.Records;
using Axis.Data.Storage;
using Axis.Tenancy;
using Axis.Tenancy.Platform;
using Axis.Tenancy.Realms;
using Microsoft.AspNetCore.Builder;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// The agent host adds the tokens of every model call of a tenant to the tenant's usage of the UTC day, by binding and model, and counts the tokens
/// of the tenant's own key apart. A usage write that fails never fails the call, see <c>docs/reference/tenant-quotas.md#usage</c>. The tests that call
/// <see cref="TenantModelAdapters"/> directly show the rule's cases, and one test runs a plan session of two directory tenants on NexKit's engine turn, where each author's own key is sent on that author's
/// calls only and a stored tenant key is never sent, see <c>docs/reference/model-bindings.md#a-persons-own-key</c>.
/// </summary>
public sealed class AgentTokenUsageTests(PostgreSqlFixture database, NexKitEngineFixture engine) : IClassFixture<PostgreSqlFixture>, IDisposable
{
    private const string TenantKey = "sk-tenant-a-6601234567890";
    private const string InstallationKey = "sk-installation-9901234567890";
    internal const string Application = "PurchaseRequests";

    // The application of every request of the engine test, which the MCP stand-in lists.
    private static readonly Guid _applicationId = Guid.Parse("0f4c3b52-7a1e-4d8e-9b36-5a2c7d1e8f40");

    // The name of the HTTP client that refreshes an author's token at a tenant's realm, which AuthoringRequestTokenRefresher.HttpClientName gives. The type is internal to the
    // agent host. A name that drifted would send the refresh to 127.0.0.1:1, and the test would fail.
    internal const string RealmClientName = "AgentRealm";

    private const string Answer = """{"content":[{"type":"text","text":"ok"}],"stop_reason":"end_turn","usage":{"input_tokens":3,"output_tokens":4}}""";

    private readonly string _folder = Directory.CreateTempSubdirectory("axis-agent-token-usage-tests-").FullName;

    /// <summary>The application that the stand-in MCP server lists.</summary>
    internal static Guid ApplicationId => _applicationId;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public void Dispose() => Directory.Delete(_folder, recursive: true);

    [Fact]
    public async Task The_tokens_of_each_tenants_calls_are_added_to_its_usage_of_the_day_by_binding_and_model()
    {
        var platform = await CellTestPlatform.CreateAsync(database, new Uri("https://127.0.0.1:1/realms/axis"), CancellationToken);
        await using var app = Build(platform, allowTenantKeys: "false", new LogCollector());
        var adapters = app.Services.GetRequiredService<TenantModelAdapters>();

        await Call(adapters, "a");
        await Call(adapters, "a");
        await Call(adapters, "b");

        Assert.Equal(
            ["a|main|model-1|False|6|8", "b|main|model-1|False|3|4"],
            await RowsAsync(platform));
        Assert.Equal(2L, await PostgreSqlServer.AdminScalarAsync(platform, "SELECT count(*) FROM platform.tenant_token_usage WHERE day = (now() AT TIME ZONE 'UTC')::date", CancellationToken));
    }

    [Fact]
    public async Task The_tokens_of_a_tenants_own_key_are_counted_apart_from_the_tokens_of_the_installations_key()
    {
        var platform = await CellTestPlatform.CreateAsync(database, new Uri("https://127.0.0.1:1/realms/axis"), CancellationToken);
        await AgentTenantModelKeyTests.StoreKeyAsync(platform, "a", TenantKey);
        await using var app = Build(platform, allowTenantKeys: "true", new LogCollector());
        var adapters = app.Services.GetRequiredService<TenantModelAdapters>();

        await Call(adapters, "a");
        await PostgreSqlServer.AdminScalarAsync(platform, "UPDATE platform.tenants SET model_key = NULL WHERE id = 'a'", CancellationToken);
        await Call(adapters, "a");

        Assert.Equal(
            ["a|main|model-1|False|3|4", "a|main|model-1|True|3|4"],
            await RowsAsync(platform));
    }

    [Fact]
    public async Task A_plan_session_on_the_engine_turn_runs_on_each_authors_own_key_and_never_sends_a_stored_tenant_key_or_the_installations_key()
    {
        const string First = "acme";
        const string Second = "beta";
        var platform = await CellTestPlatform.CreateAsync(database, new Uri("https://127.0.0.1:1/realms/axis"), CancellationToken);
        var hostKey = AgentOwnKeyTests.NewHostKey(_folder);
        var authorKeys = new Dictionary<string, string> { [First] = "sk-author-acme-1234567890", [Second] = "sk-author-beta-1234567890" };
        var requests = new Dictionary<string, Guid>();
        var tenantDatabases = new Dictionary<string, string>();
        foreach (var id in new[] { First, Second })
        {
            tenantDatabases[id] = await CellTestPlatform.AddRealmTenantAsync(
                database, platform, id, "active", new Uri("https://127.0.0.1:1/"), "users-secret-1", CancellationToken, host: $"{id}.example.test");
            await AddAgentAccessAsync(platform, id);
            await AgentOwnKeyTests.StoreConnectionAsync(platform, id, "author-1", hostKey.Public, authorKeys[id], "http://models.example");
            requests[id] = Guid.CreateVersion7();
            await PostgreSqlServer.AdminScalarAsync(
                tenantDatabases[id],
                $"INSERT INTO axis.authoring_requests (id, application_id, author, text, state) VALUES ('{requests[id]}', '{_applicationId}', 'author-1', 'Add a cost centre.', 'planning') RETURNING 1",
                CancellationToken);
        }

        // The tenant's own key stays stored and its setting stays on, and still pays for nothing.
        await AgentTenantModelKeyTests.StoreKeyAsync(platform, First, TenantKey);
        var logs = new LogCollector();
        var model = new KeyRecordingHandler();
        var engineAddress = await engine.BaseAddressAsync();
        await using var host = Build(
            platform,
            allowTenantKeys: "true",
            logs,
            model,
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = engineAddress.ToString(), ["Ai:HostKeyFile"] = hostKey.File },
            services =>
            {
                services.AddHttpClient(RealmClientName).ConfigurePrimaryHttpMessageHandler(() => new StubIdentityProvider());
                services.AddHttpClient(AuthorMcpClient.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => new ApplicationsMcp());
            });

        // The host is not started, so only the turns of this test run, and each model call belongs to a known tenant.
        await host.Services.GetRequiredService<BackgroundTenantCatalog>().LoadAsync(CancellationToken);
        var refreshTokens = new Dictionary<string, string>();
        using var http = new HttpClient();
        foreach (var (id, requestId) in requests)
        {
            refreshTokens[id] = await AgentOwnKeyTests.StartPlanAsync(host, http, engineAddress, id, tenantDatabases[id], requestId, CancellationToken);
        }

        var turn = host.Services.GetRequiredService<EngineTurn>();
        await AgentPlanningTests.RunTurnsAsync(turn, tenant: First);
        var firstKeys = model.Keys;
        await AgentPlanningTests.RunTurnsAsync(turn, tenant: Second);
        var secondKeys = model.Keys.Skip(firstKeys.Count).ToList();

        Assert.NotEmpty(firstKeys);
        Assert.NotEmpty(secondKeys);
        Assert.All(firstKeys, key => Assert.Equal(authorKeys[First], key));
        Assert.All(secondKeys, key => Assert.Equal(authorKeys[Second], key));
        Assert.DoesNotContain(model.Keys, key => key is TenantKey or InstallationKey);
        foreach (var id in new[] { First, Second })
        {
            Assert.Equal("awaitingApproval", Convert.ToString(await PostgreSqlServer.AdminScalarAsync(tenantDatabases[id], $"SELECT state FROM axis.authoring_requests WHERE id = '{requests[id]}'", CancellationToken)));
        }

        // The tokens of each tenant are still counted by binding and model, and no call is the tenant's own key.
        Assert.Equal(
            [$"{First}|main|model-1|False|{3 * firstKeys.Count}|{4 * firstKeys.Count}", $"{Second}|main|model-1|False|{3 * secondKeys.Count}|{4 * secondKeys.Count}"],
            await RowsAsync(platform));
        Assert.Equal(2L, await PostgreSqlServer.AdminScalarAsync(platform, "SELECT count(*) FROM platform.tenant_token_usage WHERE day = (now() AT TIME ZONE 'UTC')::date", CancellationToken));
        foreach (var secret in authorKeys.Values.Append(TenantKey))
        {
            Assert.DoesNotContain(logs.Entries, entry => entry.Contains(secret, StringComparison.Ordinal));
        }

        Assert.DoesNotContain(logs.Entries, entry => refreshTokens.Values.Any(token => entry.Contains(token, StringComparison.Ordinal)));
    }

    [Fact]
    public async Task A_usage_write_that_fails_logs_a_warning_that_names_the_tenant_and_the_call_still_answers()
    {
        var platform = await CellTestPlatform.CreateAsync(database, new Uri("https://127.0.0.1:1/realms/axis"), CancellationToken);
        var readerRole = new NpgsqlConnectionStringBuilder(PostgreSqlServer.RuntimeConnectionString(platform)).Username;
        await PostgreSqlServer.AdminScalarAsync(platform, $"REVOKE INSERT, UPDATE ON platform.tenant_token_usage FROM \"{readerRole}\"", CancellationToken);
        var logs = new LogCollector();
        await using var app = Build(platform, allowTenantKeys: "false", logs);

        var answer = await Call(app.Services.GetRequiredService<TenantModelAdapters>(), "a");

        Assert.Equal(new ModelTokens(3, 4), answer.Tokens);
        Assert.Contains(logs.Entries, entry => entry.StartsWith("Warning:", StringComparison.Ordinal) && entry.Contains("tenant a ", StringComparison.Ordinal));
        Assert.Empty(await RowsAsync(platform));
    }

    private static async Task<ModelAnswer> Call(TenantModelAdapters adapters, string tenantId)
    {
        var adapter = await adapters.ForAsync(tenantId, "main", CancellationToken);
        return await adapter.CallAsync(new ModelCall("You build applications.", [new ModelMessage(ModelRole.User, [new ModelText("Add a field.")])], []), CancellationToken);
    }

    // Each row as tenant|binding|model|own key|input tokens|output tokens, in key order.
    private static async Task<List<string>> RowsAsync(string platform)
    {
        await using var connection = new NpgsqlConnection(platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand(
            "SELECT tenant_id, binding, model, own_key, input_tokens, output_tokens FROM platform.tenant_token_usage ORDER BY tenant_id, own_key",
            connection);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var rows = new List<string>();
        while (await reader.ReadAsync(CancellationToken))
        {
            rows.Add($"{reader.GetString(0)}|{reader.GetString(1)}|{reader.GetString(2)}|{reader.GetBoolean(3)}|{reader.GetInt64(4)}|{reader.GetInt64(5)}");
        }

        return rows;
    }

    private WebApplication Build(
        string platform,
        string allowTenantKeys,
        LogCollector logs,
        HttpMessageHandler? model = null,
        Dictionary<string, string?>? settings = null,
        Action<IServiceCollection>? configure = null)
    {
        var keyFile = Path.Combine(_folder, "key");
        File.WriteAllText(keyFile, InstallationKey + "\n");
        var values = new Dictionary<string, string?>
        {
            ["Tenancy:Source"] = "directory",
            ["ConnectionStrings:Platform"] = PostgreSqlServer.RuntimeConnectionString(platform),
            ["Platform:SecretKey"] = TestPlatform.SecretKey,
            ["Ai:Bindings:main:Kind"] = "anthropic",
            ["Ai:Bindings:main:Endpoint"] = "http://models.example",
            ["Ai:Bindings:main:Model"] = "model-1",
            ["Ai:Bindings:main:KeyFile"] = keyFile,
            ["Ai:AllowTenantKeys"] = allowTenantKeys,
        };
        foreach (var (name, value) in settings ?? [])
        {
            values[name] = value;
        }

        return AgentTestHost.Build(
            aiOn: true,
            values,
            logs,
            services =>
            {
                services.AddHttpClient(ModelAdapters.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => model ?? new AnswerHandler());
                configure?.Invoke(services);
            });
    }

    // The agent client's secret and a data key of the tenant, sealed as the platform seals them, so the host reads a tenant's token at its realm and its sensitive values.
    internal static async Task AddAgentAccessAsync(string platform, string tenantId)
    {
        var cipher = AgentTenantModelKeyTests.Cipher();
        await using var context = new PlatformDbContext(new DbContextOptionsBuilder<PlatformDbContext>().UseNpgsql(platform).Options);
        var row = await context.Tenants.SingleAsync(tenant => tenant.Id == tenantId, CancellationToken);
        row.RealmAgentClientSecret = cipher.Encrypt(tenantId, TenantSecretFields.RealmAgentClientSecret, "agent-secret-1");
        context.Add(new TenantDataKeyRow
        {
            TenantId = tenantId,
            Kind = TenantKeyKinds.Data,
            Number = 1,
            Key = cipher.Encrypt(tenantId, TenantSecretFields.DataKey(1), Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))),
        });
        await context.SaveChangesAsync(CancellationToken);
    }

    // Answers like the Anthropic Messages API, with 3 input tokens and 4 output tokens.
    private sealed class AnswerHandler : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(Answer, Encoding.UTF8, "application/json") });
    }

    // Records the key of each call, and answers a valid plan with 3 input tokens and 4 output tokens.
    internal sealed class KeyRecordingHandler : HttpMessageHandler
    {
        private readonly ConcurrentQueue<string?> _keys = new();
        private readonly ConcurrentQueue<Uri> _uris = new();

        public IReadOnlyList<string?> Keys => [.. _keys];

        /// <summary>The address of each call.</summary>
        public IReadOnlyList<Uri> Uris => [.. _uris];

        /// <summary>When set, the status that every call answers with an empty body, after the call is recorded, as a provider that refuses the key does.</summary>
        public HttpStatusCode? Refuse { get; set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            _uris.Enqueue(request.RequestUri!);
            _keys.Enqueue(request.Headers.TryGetValues("x-api-key", out var values) ? string.Join(",", values) : null);
            if (Refuse is { } refused)
            {
                return Task.FromResult(new HttpResponseMessage(refused) { Content = new StringContent("{}", Encoding.UTF8, "application/json") });
            }

            var answer = new JsonObject
            {
                ["content"] = new JsonArray(new JsonObject
                {
                    ["type"] = "tool_use",
                    ["id"] = "plan-1",
                    ["name"] = "propose_plan",
                    ["input"] = AgentPlanningTests.PlanInput("Add a cost centre", "Add a cost centre"),
                }),
                ["stop_reason"] = "tool_use",
                ["usage"] = new JsonObject { ["input_tokens"] = 3, ["output_tokens"] = 4 },
            };
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(answer.ToJsonString(), Encoding.UTF8, "application/json") });
        }
    }

    // A stand-in MCP server that lists one application, which the plan session reads before it calls the model, and one read tool.
    internal sealed class ApplicationsMcp : HttpMessageHandler
    {
        private readonly ConcurrentQueue<string> _seen = new();

        /// <summary>The headers and the body of every request, as text.</summary>
        public IReadOnlyList<string> Seen => [.. _seen];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var text = await request.Content!.ReadAsStringAsync(cancellationToken);
            _seen.Enqueue(request.Headers.ToString() + text);
            var message = JsonNode.Parse(text)!;
            var method = message["method"]!.GetValue<string>();
            if (method == "notifications/initialized")
            {
                return new HttpResponseMessage(HttpStatusCode.Accepted);
            }

            JsonNode result = method switch
            {
                "initialize" => new JsonObject { ["protocolVersion"] = McpProtocol.Version, ["capabilities"] = new JsonObject { ["tools"] = new JsonObject() } },
                "tools/list" => new JsonObject
                {
                    ["tools"] = new JsonArray(new JsonObject { ["name"] = "list_resources", ["description"] = "list_resources", ["inputSchema"] = new JsonObject() }),
                },
                _ => new JsonObject
                {
                    ["content"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = "answer" }),
                    ["structuredContent"] = message["params"]!["name"]!.GetValue<string>() == "list_applications"
                        ? new JsonObject { ["items"] = new JsonArray(new JsonObject { ["id"] = _applicationId.ToString(), ["name"] = Application }) }
                        : new JsonObject(),
                    ["isError"] = false,
                },
            };
            var response = new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(
                    new JsonObject { ["jsonrpc"] = "2.0", ["id"] = message["id"]!.DeepClone(), ["result"] = result }.ToJsonString(),
                    Encoding.UTF8,
                    MediaTypeHeaderValue.Parse("application/json")),
            };
            if (method == "initialize")
            {
                response.Headers.Add("Mcp-Session-Id", "session-1");
            }

            return response;
        }
    }
}
