using Axis.Data.Storage;
using Axis.Processes.Storage;
using Axis.Tenancy;
using Axis.Tenancy.Platform;
using Axis.Tenancy.Realms;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Axis.Admin;

/// <summary>
/// <c>tenant create</c>: writes the directory entry as <c>provisioning</c> with the tenant's data key 1 and lookup key 1 (and, in a cell, its
/// backup key, wrapped by the cell's key) and, when the request has quotas, the tenant's quota rows in the same transaction, creates
/// the tenant's realm in the identity provider (a main tenant only), creates the database roles and the database, grants and migrates it as the schema role, checks the
/// runtime role and sets the entry <c>active</c>. With an administrator email, the <c>version</c> step records the schema version
/// only. An <c>administrator</c> step follows: it creates the invited account in the realm, gives it the administrator platform
/// role with the audit records, has the realm email the invitation, and then sets the entry <c>active</c>. A rerun finds the
/// account by its email. The realm step saves the three generated client secrets, encrypted, and the
/// tenant's <c>Oidc</c> block before it calls the identity provider. A rerun on a <c>provisioning</c> entry skips what is done
/// and reuses the secrets and the keys, and replaces the quota rows when the request has quotas. Each step writes one line that names the tenant and never a password,
/// a host or a connection string.
/// </summary>
internal sealed class TenantCreate : IAsyncDisposable
{
    private const string Provisioning = "provisioning";

    private readonly CreateSettings _settings;
    private readonly TenantCreateRequest _request;
    private readonly TenantRealm? _realm;
    private readonly HttpClient _http;
    private readonly TenantAudit? _audit;
    private readonly string _command;
    private readonly TextWriter _output;
    private readonly CancellationToken _cancellationToken;
    private readonly string _id;
    private readonly string _database;
    private readonly string _schemaRole;
    private readonly string _runtimeRole;
    private readonly PlatformDbContext _platform;
    private readonly NpgsqlConnectionStringBuilder _admin;

    private TenantRow? _row;
    private TenantProvisioning? _provisioning;
    private TenantDatabaseSteps? _steps;

    public TenantCreate(CreateSettings settings, TenantCreateRequest request, TenantRealm? realm, HttpClient http, TenantAudit? audit, string command, TextWriter output, CancellationToken cancellationToken)
    {
        _settings = settings;
        _request = request;
        _realm = realm;
        _http = http;
        _audit = audit;
        _command = command;
        _output = output;
        _cancellationToken = cancellationToken;
        _id = request.Id;
        _database = $"axis_{_id}";
        _schemaRole = $"axis_{_id}_schema";
        _runtimeRole = $"axis_{_id}_runtime";
        _admin = settings.Admin;
        _platform = new PlatformDbContext(new DbContextOptionsBuilder<PlatformDbContext>().UseNpgsql(settings.PlatformConnectionString).Options);
    }

    /// <summary>The reason of the refusal that ended the command before any tenant work, or null. A refusal is no transient error.</summary>
    public string? Refusal { get; private set; }

    /// <summary>The message of the step that failed, or null.</summary>
    public string? Failure { get; private set; }

    public async Task<int> RunAsync()
    {
        try
        {
            var entry = await EntryAsync();
            if (entry is not null)
            {
                return entry.Value;
            }

            if ((_request.PreviewOf is not null || await Step("realm", RealmAsync))
                && await Step("roles", () => Roles.EnsureRolesAsync())
                && await Step("database", () => Roles.EnsureDatabaseAsync())
                && await Step("grants", () => Steps.GrantAsync())
                && await Step("migrations", () => Steps.MigrateAsync())
                && await Step("grants", () => Steps.GrantAsync())
                && await Step("role-check", () => Steps.CheckRuntimeRoleAsync())
                && await Step("version", ActivateAsync)
                && (_request.Administrator is not { } email || await Step("administrator", () => AdministratorAsync(email))))
            {
                return 0;
            }

            return 1;
        }
        finally
        {
            await DisposeAsync();
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (_provisioning is not null)
        {
            await _provisioning.DisposeAsync();
            _provisioning = null;
        }

        if (_steps is not null)
        {
            await _steps.DisposeAsync();
            _steps = null;
        }

        await _platform.DisposeAsync();
    }

    // Returns the exit code that ends the command, or null to go on.
    private async Task<int?> EntryAsync()
    {
        try
        {
            _cancellationToken.ThrowIfCancellationRequested();
            var hosts = _request.Hosts
                .Select(host => host.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
            var keys = hosts.Select(host => host.ToLowerInvariant()).ToArray();

            if (await DeletedTenantHolds.IsDeletedIdAsync(_platform, _id, _cancellationToken))
            {
                Refuse("the id belonged to a deleted tenant");
                return 2;
            }

            _row = await _platform.Tenants.FirstOrDefaultAsync(tenant => tenant.Id == _id, _cancellationToken);
            if (_row is not null && _row.Status != Provisioning)
            {
                Refuse("the tenant already exists");
                return 1;
            }

            var taken = await _platform.TenantHosts.AnyAsync(
                host => host.TenantId != _id && keys.Contains(host.Host.ToLower()),
                _cancellationToken);
            if (taken)
            {
                Refuse("a host belongs to another tenant");
                return 2;
            }

            if (await DeletedTenantHolds.IsHostHeldBackAsync(_platform, keys, _cancellationToken))
            {
                Refuse("a host is held back after a tenant was deleted");
                return 2;
            }

            if (_audit is not null && !await _audit.WriteAsync(_id, _output, _cancellationToken))
            {
                return 1;
            }

            await using var transaction = await _platform.Database.BeginTransactionAsync(_cancellationToken);
            if (_row is null)
            {
                // A preview tenant has no sign-in settings of its own. A main tenant gets them in the realm step.
                _row = new TenantRow { Id = _id, Status = Provisioning, OidcAuthority = "", OidcClientId = "", OidcClientSecret = [], PlatformAccounts = true, UpdatedAt = DateTimeOffset.UtcNow, UpdatedBy = TenantActorKinds.Operator };
                _platform.Tenants.Add(_row);
            }
            else
            {
                // A provisioning tenant is never served, so an operator can fix the hosts, the main tenant and the bindings on a rerun.
                _row.Version++;
                _platform.TenantHosts.RemoveRange(_platform.TenantHosts.Where(host => host.TenantId == _id));
                _platform.TenantBindings.RemoveRange(_platform.TenantBindings.Where(binding => binding.TenantId == _id));
                if (_request.Quotas is not null)
                {
                    _platform.TenantQuotas.RemoveRange(_platform.TenantQuotas.Where(quota => quota.TenantId == _id));
                }

                await _platform.SaveChangesAsync(_cancellationToken);
            }

            _row.DatabaseHost = _admin.Host!;
            _row.DatabasePort = _admin.Port;
            _row.DatabaseName = _database;
            _row.SchemaUser = _schemaRole;
            _row.RuntimeUser = _runtimeRole;
            _row.PreviewOf = _request.PreviewOf;
            if (_request.Application is not null)
            {
                _row.Application = _request.Application;
            }

            _platform.TenantHosts.AddRange(hosts.Select(host => new TenantHostRow { TenantId = _id, Host = host }));
            _platform.TenantBindings.AddRange(_request.Bindings.Select(binding => new TenantBindingRow
            {
                TenantId = _id,
                Name = binding.Key,
                Kind = DeploymentBindingKinds.Url,
                Url = binding.Value,
            }));
            if (_request.Quotas is not null)
            {
                _platform.TenantQuotas.AddRange(_request.Quotas.Select(quota => new TenantQuotaRow
                {
                    TenantId = _id,
                    Quota = quota.Key,
                    Value = quota.Value,
                    UpdatedAt = DateTimeOffset.UtcNow,
                }));
            }

            await TenantKeyRows.AddMissingAsync(_platform, _id, _settings.Cipher, _cancellationToken);
            if (_settings.CellBackupCipher is { } cell)
            {
                await TenantBackupKeys.AddMissingAsync(_platform, _id, cell, _cancellationToken);
            }

            await _platform.SaveChangesAsync(_cancellationToken);
            await transaction.CommitAsync(_cancellationToken);

            Ok("entry");
            return null;
        }
        catch (Exception exception) when (IsPreviewConflict(exception))
        {
            Refuse("the main tenant already has a preview tenant");
            return 2;
        }
        catch (Exception exception) when (IsHostConflict(exception))
        {
            Refuse("a host belongs to another tenant");
            return 2;
        }
        catch (Exception exception)
        {
            Failed("entry", Safe(exception));
            return 1;
        }
    }

    private static bool IsPreviewConflict(Exception exception) =>
        exception is DbUpdateException { InnerException: PostgresException { SqlState: PostgresErrorCodes.UniqueViolation, ConstraintName: "ix_tenants_preview_of" } };

    private static bool IsHostConflict(Exception exception) =>
        exception is DbUpdateException { InnerException: PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } };

    // The steps of the database run with the host and port of the admin connection, where the database was created.
    private TenantProvisioning Roles =>
        _provisioning ??= new TenantProvisioning(_admin, _settings.Cipher, _platform, _row!, _cancellationToken);

    private TenantDatabaseSteps Steps =>
        _steps ??= new TenantDatabaseSteps(_settings.Cipher, _row!, _admin.Host!, _admin.Port, TenantDatabaseTls.From(_admin.ConnectionString), _cancellationToken);

    // Saves the secrets and the Oidc block before the realm exists, so a stop between the two never loses a secret.
    private Task RealmAsync() => _realm!.EnsureForTenantAsync(_platform, _row!, _settings.Cipher, _settings.Mail ?? RealmMail.None, _cancellationToken);

    // With an administrator to invite, or when the caller finishes the tenant itself, the tenant stays provisioning. A rerun can retry it.
    private async Task ActivateAsync()
    {
        var row = _row!;
        row.SchemaVersion = await Steps.ReadSchemaVersionAsync();
        if (_request.Administrator is null && !_request.StayProvisioning)
        {
            await SetActiveAsync();
        }
        else
        {
            await _platform.SaveChangesAsync(_cancellationToken);
        }
    }

    private async Task SetActiveAsync()
    {
        _row!.Status = "active";
        _row.Version++;
        await _platform.SaveChangesAsync(_cancellationToken);
    }

    // The tenant becomes active only after the invitation is out.
    private async Task AdministratorAsync(string email)
    {
        await TenantAdministratorInvite.InviteAsync(_http, _row!, _settings.Cipher, Steps, email, _command, _cancellationToken);
        await SetActiveAsync();
    }

    // Runs one step. Any failure, also a stop by Ctrl+C, writes a failed line and ends the command.
    private async Task<bool> Step(string name, Func<Task> work)
    {
        try
        {
            _cancellationToken.ThrowIfCancellationRequested();
            await work();
        }
        catch (Exception exception)
        {
            Failed(name, Safe(exception));
            return false;
        }

        Ok(name);
        return true;
    }

    private static string Safe(Exception exception) => TenantDatabaseSteps.Safe(exception);

    private void Ok(string step)
    {
        var line = $"{_id} {step} ok";
        _output.WriteLine(line);
    }

    private void Refuse(string message)
    {
        Refusal = message;
        Failed("entry", message);
    }

    private void Failed(string step, string message)
    {
        Failure = message;
        var line = $"{_id} {step} failed: {message}";
        _output.WriteLine(line);
    }
}
