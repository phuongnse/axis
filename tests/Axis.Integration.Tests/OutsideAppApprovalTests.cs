using System.Net;
using System.Text.Json;
using Axis.Configuration.Storage;
using Axis.Data.Audit;
using Axis.Data.Engine;
using Axis.Data.Storage;
using Axis.Hosting.Problems;
using Axis.Hosting.Tests;
using Axis.Processes.Storage;
using Axis.Server.Studio;
using Axis.Studio;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Npgsql;
using static Axis.Integration.Tests.AuthoringRealm;

namespace Axis.Integration.Tests;

/// <summary>
/// The approve route on a request that an outside app proposed, see <c>docs/reference/authoring-requests.md#routes</c>. The request is stored as <c>propose_plan</c> stores it:
/// <c>awaitingApproval</c> with the app's client id and an engine document in <c>new</c> at revision 1 that keeps no refresh token. The approval then gets the agent host's
/// token for the author in a real Keycloak, as a send does, sends <c>requested</c> <c>go</c> and stores the token in the commit that moves the request to <c>working</c>. A refused
/// exchange answers as the send's refusal, and a person who is not the author answers 403. Neither changes anything.
/// </summary>
public sealed class OutsideAppApprovalTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    private const string OutsideClient = "outside-app";

    private readonly AuthoringRealm _realm = new(keycloak, database, engine);

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Approving_an_outside_apps_plan_moves_it_to_working_with_the_go_event_and_the_authors_token()
    {
        using var client = await _realm.SignInAsync();
        var id = await ProposeAsync(_realm.UserId);

        using var response = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", Host);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = await StudioPublishTests.ReadAsync(response);
        Assert.Equal("working", body.RootElement.GetProperty("state").GetString());
        Assert.Equal(
            "working|working|2",
            await ScalarAsync($"SELECT state || '|' || (engine_state->>'state') || '|' || engine_revision FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(
            "runAgent", await ScalarAsync($"SELECT engine_state->'pending'->0->>'kind' FROM axis.authoring_requests WHERE id = '{id}'"));
        // The document holds the ids of created and of go, and only go moves a document in new to working.
        Assert.Equal(2, await ScalarAsync($"SELECT jsonb_array_length(engine_state->'recentEvents') FROM axis.authoring_requests WHERE id = '{id}'"));

        var stored = (byte[]?)await ScalarAsync($"SELECT refresh_token FROM axis.authoring_requests WHERE id = '{id}'");
        Assert.NotNull(stored);
        var refreshToken = await AuthoringRequestTokens.DecryptAsync(_realm.Values(), Tenant, id, stored, CancellationToken);
        Assert.False(string.IsNullOrEmpty(refreshToken));
        Assert.Equal(true, await ScalarAsync($"SELECT approved_at IS NOT NULL FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(1L, await CountAuditAsync(AuditActions.AuthoringRequestApproved));
    }

    [Fact]
    public async Task An_approval_whose_token_exchange_the_realm_refuses_answers_401_and_changes_nothing()
    {
        using var client = await _realm.SignInAsync();
        var id = await ProposeAsync(_realm.UserId);
        await _realm.LogOutAuthorAsync();

        using var refused = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", Host);

        Assert.Equal(HttpStatusCode.Unauthorized, refused.StatusCode);
        await AssertUnchangedAsync(id);
    }

    [Fact]
    public async Task Another_persons_approval_of_an_outside_apps_plan_answers_403_and_changes_nothing()
    {
        using var client = await _realm.SignInAsync();
        var id = await ProposeAsync("someone-else");

        using var refused = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", Host);

        using var problem = await ProblemAssert.HasTypeAsync(refused, ProblemTypes.NoGrant, CancellationToken);
        await AssertUnchangedAsync(id);
    }

    public async ValueTask InitializeAsync()
    {
        await _realm.InitializeAsync();

        // The Plan ready notice that the proposal stores needs the notifications table, which the processes migrations make.
        await using (var processes = new ProcessesDbContext(new DbContextOptionsBuilder<ProcessesDbContext>().UseNpgsql(_realm.SchemaConnection).Options))
        {
            await processes.Database.MigrateAsync(CancellationToken);
        }

        await PostgreSqlServer.GrantRuntimeRoleAsync(_realm.SchemaConnection, CancellationToken);
    }

    public async ValueTask DisposeAsync() => await _realm.DisposeAsync();

    // Stores the request as propose_plan does: the engine's created document in new, and the row in awaitingApproval for the outside app's client.
    private async Task<Guid> ProposeAsync(string author)
    {
        var services = _realm.Factory.Services;
        var id = Guid.CreateVersion7();
        var applicationId = StudioFolder.ReadManifest(_realm.FolderPath)!.Id!.Value;
        var plan = McpAuthoringRequestToolTests.ValidPlan();
        var document = await StudioAuthoringRequestEngine.CreateAsync(
            services.GetRequiredService<EngineClient>(),
            services.GetRequiredService<EngineSettings>(),
            services.GetRequiredService<TimeProvider>(),
            id,
            "Add a budget field",
            applicationAllowsAutoAccept: false,
            requestAsksAutoAccept: false,
            CancellationToken);

        await using var connection = new NpgsqlConnection(PostgreSqlServer.RuntimeConnectionString(_realm.SchemaConnection));
        await connection.OpenAsync(CancellationToken);
        var outcome = await StudioAuthoringRequestEndpoints.StoreNewAsync(
            connection,
            null,
            new NewRequest(
                id, applicationId, "PurchaseRequests", author, "Add a budget field", false, StudioAuthoringRequestEndpoints.AwaitingApprovalState,
                OutsideClient, "Outside app", plan.ToJsonString(), "Add a budget field"),
            document,
            null,
            services.GetRequiredService<ILoggerFactory>(),
            Tenant,
            CancellationToken);
        Assert.Equal(StoreResult.Stored, outcome.Result);
        return id;
    }

    private async Task AssertUnchangedAsync(Guid id)
    {
        Assert.Equal(
            "awaitingApproval|new|1|true|true",
            await ScalarAsync(
                $"SELECT state || '|' || (engine_state->>'state') || '|' || engine_revision || '|' || (refresh_token IS NULL) || '|' || (approved_at IS NULL) FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(0L, await CountAuditAsync(AuditActions.AuthoringRequestApproved));
    }

    private async Task<long> CountAuditAsync(string action) =>
        (long)(await ScalarAsync($"SELECT count(*) FROM axis.audit_records WHERE action = '{action}'"))!;

    private async Task<object?> ScalarAsync(string sql) => await PostgreSqlServer.AdminScalarAsync(_realm.SchemaConnection, sql, CancellationToken);
}
