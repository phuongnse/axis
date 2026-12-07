using Axis.Agent.Engine;
using Axis.Data.Storage;
using Axis.Hosting;
using Axis.Tenancy;
using Axis.Tenancy.Platform;
using Npgsql;

namespace Axis.Agent;

/// <summary>
/// The agent host's background service. With AI authoring off it only says so. With it on, it reads
/// its tenants as the worker does, see <c>docs/reference/host-settings.md#ai-settings</c>: under the <c>directory</c> source it retries the
/// first read of the tenant directory every <c>Tenancy:RefreshInterval</c> until it works, and then reads the directory again every
/// interval. A tenant whose runtime database role fails the <see cref="RuntimeRoleCheck"/> is left out until it passes. Beside the refresh it
/// runs the work loop: it takes the tenants in turn through <see cref="TenantRounds"/> and runs one turn per tenant. A turn first tries the
/// <see cref="EngineTurn"/>, which carries out one action of a request that has an engine state document, and only when that claimed nothing the
/// <see cref="AuthoringRequestRunner"/>, which runs one step of a request that has none, in a state that has a registered step, see
/// <c>docs/reference/authoring-requests.md#durable-requests</c>. Under the directory source, with a host key, it also publishes the public half of
/// the key in <c>platform.host_keys</c>, see <see cref="PublishHostKeyAsync"/>.
/// </summary>
internal sealed partial class AgentService(
    AiSettings settings,
    TimeProvider time,
    ILogger<AgentService> logger,
    BackgroundTenantCatalog? tenants = null,
    TenantConnectionFactory? pools = null,
    AuthoringRequestStore? store = null,
    AuthoringRequestRunner? runner = null,
    AuthoringLoopOptions? loop = null,
    AgentHostKey? hostKey = null,
    HostKeyStore? hostKeys = null,
    EngineTurn? engineTurn = null) : BackgroundService
{
    // Every tenant gets one step per turn, with the same share, see AgentFairShare.
    private readonly TenantRounds _rounds = new(AgentFairShare.StepsPerTurn, _ => AgentFairShare.TenantWeight);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (settings.DefaultBinding is null || tenants is null)
        {
            LogAuthoringOff();
            return;
        }

        await LoadTenantsAsync(tenants, stoppingToken);
        await Task.WhenAll(KeepTenantsFreshAsync(tenants, stoppingToken), WorkAsync(tenants, stoppingToken), PublishHostKeyAsync(tenants, stoppingToken));
    }

    private async Task KeepTenantsFreshAsync(BackgroundTenantCatalog catalog, CancellationToken stoppingToken)
    {
        if (!catalog.FromDirectorySource)
        {
            return;
        }

        while (true)
        {
            await Task.Delay(catalog.RefreshInterval, time, stoppingToken);
            await RefreshAsync(catalog, stoppingToken);
        }
    }

    // Publishes the public half of the host key once, and retries every refresh interval until it works. Request work does not wait for it,
    // because no request needs the key yet. Only the first failure is logged, and only its type: a connection message may name the database host.
    private async Task PublishHostKeyAsync(BackgroundTenantCatalog catalog, CancellationToken stoppingToken)
    {
        if (hostKey is null || hostKeys is null || !catalog.FromDirectorySource)
        {
            return;
        }

        var failureLogged = false;
        while (true)
        {
            try
            {
                await hostKeys.PublishAsync(HostKeyStore.AgentHost, hostKey.KeyId, hostKey.PublicKey, time.GetUtcNow(), stoppingToken);
                LogHostKeyPublished(hostKey.KeyId);
                return;
            }
            catch (Exception exception) when (exception is NpgsqlException or InvalidOperationException)
            {
                if (!failureLogged)
                {
                    failureLogged = true;
                    LogHostKeyFailed(exception.GetType().Name, catalog.RefreshInterval);
                }

                await Task.Delay(catalog.RefreshInterval, time, stoppingToken);
            }
        }
    }

    // The loop runs even when no old step is registered, because the engine turn needs none. Each poll interval adds the served tenants to the turns, and a tenant
    // whose claims find nothing leaves them until a later poll.
    private async Task WorkAsync(BackgroundTenantCatalog catalog, CancellationToken stoppingToken)
    {
        if (runner is null || loop is null || engineTurn is null)
        {
            return;
        }

        var joinedAt = time.GetUtcNow();
        _rounds.Join(catalog.Tenants.Select(tenant => tenant.Id));
        while (true)
        {
            var now = time.GetUtcNow();
            if (now - joinedAt >= loop.PollInterval)
            {
                joinedAt = now;
                _rounds.Join(catalog.Tenants.Select(tenant => tenant.Id));
            }

            if (!_rounds.TryTake(out var tenantId, out var ticket))
            {
                await Task.Delay(TimeSpan.FromTicks(Math.Max(0, (joinedAt + loop.PollInterval - now).Ticks)), time, stoppingToken);
                continue;
            }

            var claimed = false;
            try
            {
                claimed = await engineTurn.RunTurnAsync(tenantId, stoppingToken) || await runner.RunTurnAsync(tenantId, stoppingToken);
            }
            finally
            {
                _rounds.Done(tenantId, ticket, claimed);
            }
        }
    }

    // Only the first failure is logged. The directory source keeps no tenant until a read works.
    private async Task LoadTenantsAsync(BackgroundTenantCatalog catalog, CancellationToken stoppingToken)
    {
        if (catalog.TenantsSectionIgnored)
        {
            LogTenantsSectionIgnored();
        }

        var failureLogged = false;
        while (!catalog.IsLoaded)
        {
            try
            {
                await catalog.LoadAsync(stoppingToken);
            }
            catch (InvalidOperationException exception)
            {
                if (!failureLogged)
                {
                    failureLogged = true;
                    LogLoadFailed(exception, catalog.RefreshInterval);
                }

                await Task.Delay(catalog.RefreshInterval, time, stoppingToken);
            }
        }

        if (catalog.FromDirectorySource)
        {
            LogLoaded(catalog.Tenants.Count);
        }
    }

    // A tenant that changed or left loses its connection pool and its passed role check. A failed read keeps the last good one.
    private async Task RefreshAsync(BackgroundTenantCatalog catalog, CancellationToken stoppingToken)
    {
        try
        {
            var result = await catalog.RefreshAsync(PassesRoleCheckAsync, stoppingToken);
            foreach (var tenantId in result.Retired)
            {
                if (pools is not null)
                {
                    await pools.RetireAsync(tenantId);
                }

                store?.Forget(tenantId);
                _rounds.Leave(tenantId);
            }

            LogRefreshed(result.TenantCount, result.CheckedCount, result.WithheldCount);
        }
        catch (InvalidOperationException exception)
        {
            LogRefreshFailed(exception.InnerException?.GetType().Name ?? exception.GetType().Name);
        }
    }

    private async Task<bool> PassesRoleCheckAsync(TenantEntry entry, CancellationToken cancellationToken)
    {
        // The refusal names the tenant and the role. A connection failure may name the database host, so it is not logged.
        var refusal = await RuntimeRoleCheck.RefusalAsync(entry, cancellationToken);
        if (refusal is null)
        {
            return true;
        }

        LogTenantNotServed(entry.Id, refusal);
        return false;
    }

    [LoggerMessage(LogLevel.Information, "AI authoring is off, because Ai:DefaultBinding has no value.")]
    private partial void LogAuthoringOff();

    [LoggerMessage(LogLevel.Warning, "The Tenants section is ignored because Tenancy:Source is 'directory'.")]
    private partial void LogTenantsSectionIgnored();

    [LoggerMessage(LogLevel.Error, "Loading the tenant directory failed. The agent host retries every {RefreshInterval}.")]
    private partial void LogLoadFailed(Exception exception, TimeSpan refreshInterval);

    [LoggerMessage(LogLevel.Information, "Published the agent host key {KeyId}.")]
    private partial void LogHostKeyPublished(string keyId);

    [LoggerMessage(LogLevel.Error, "Publishing the agent host key over ConnectionStrings:Platform failed ({Cause}). The agent host retries every {RefreshInterval}.")]
    private partial void LogHostKeyFailed(string cause, TimeSpan refreshInterval);

    [LoggerMessage(LogLevel.Information, "Loaded {TenantCount} active tenant(s) from the tenant directory.")]
    private partial void LogLoaded(int tenantCount);

    [LoggerMessage(LogLevel.Error, "The tenant directory could not be read again over ConnectionStrings:Platform ({Cause}). The agent host keeps the last good read.")]
    private partial void LogRefreshFailed(string cause);

    [LoggerMessage(LogLevel.Error, "Tenant {TenantId} is left out until its runtime database role passes the check. {Reason}")]
    private partial void LogTenantNotServed(string tenantId, string reason);

    [LoggerMessage(LogLevel.Information, "Read the tenant directory again. {TenantCount} tenant(s) active, {CheckedCount} checked, {WithheldCount} withheld.")]
    private partial void LogRefreshed(int tenantCount, int checkedCount, int withheldCount);
}
