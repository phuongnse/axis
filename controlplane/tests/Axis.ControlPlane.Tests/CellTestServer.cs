using System.Collections.Concurrent;
using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.AspNetCore.Server.Kestrel.Https;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Axis.ControlPlane.Tests;

/// <summary>
/// A stand-in for a cell: a Kestrel server on a free local port that requires a client certificate and accepts only the one
/// it issued. It serves a fake token endpoint, two <c>POST</c> routes, the job read and the tenant list, and records what it sees. The
/// certificates are made fresh for each server, and written as PEM files to a folder of their own.
/// </summary>
internal sealed class CellTestServer : IAsyncDisposable
{
    private readonly string _folder = Directory.CreateTempSubdirectory("axis-cell-server").FullName;
    private readonly ConcurrentQueue<SeenRequest> _posts = new();
    private readonly ConcurrentQueue<SeenRequest> _deletes = new();
    private readonly ConcurrentQueue<string> _tokenRequests = new();
    private readonly List<string> _jobStates = [];
    private WebApplication _app = null!;
    private int _tokenCount;
    private int _tenantListReads;
    private int _refusals;
    private int _jobReads;

    private CellTestServer()
    {
    }

    public Uri InternalUrl { get; private set; } = null!;

    public Uri TokenUrl => new(InternalUrl, "/realms/operator/protocol/openid-connect/token");

    public string CertificatePath => Path.Combine(_folder, "client.crt");

    public string KeyPath => Path.Combine(_folder, "client.key");

    public string CertificateAuthorityPath => Path.Combine(_folder, "ca.crt");

    /// <summary>The <c>expires_in</c> of the tokens of the fake token endpoint, in seconds.</summary>
    public int TokenLifetimeSeconds { get; set; } = 3600;

    /// <summary>The tokens issued so far.</summary>
    public int TokenCount => Volatile.Read(ref _tokenCount);

    /// <summary>How many requests the tenant list route has answered with a page.</summary>
    public int TenantListReads => Volatile.Read(ref _tenantListReads);

    /// <summary>The <c>Authorization</c> header of each token request.</summary>
    public IReadOnlyCollection<string> TokenRequests => _tokenRequests;

    /// <summary>What each run of the <c>POST</c> route saw.</summary>
    public IReadOnlyCollection<SeenRequest> Posts => _posts;

    /// <summary>What each run of the <c>DELETE</c> route saw.</summary>
    public IReadOnlyCollection<SeenRequest> Deletes => _deletes;

    public int JobReads => Volatile.Read(ref _jobReads);

    /// <summary>When set, the create route answers <c>409</c> with this title. Otherwise it queues a job.</summary>
    public string? ConflictTitle { get; set; }

    /// <summary>The tenants that the tenant list route answers, in this order.</summary>
    public IReadOnlyList<(string Id, string[] Hosts)> Tenants { get; set; } = [];

    /// <summary>
    /// When set, gives the whole tenant list for the request with this number, counted from 1, so a test can change the list between
    /// pages. It replaces <see cref="Tenants"/>.
    /// </summary>
    public Func<int, IReadOnlyList<(string Id, string[] Hosts)>>? TenantsForRead { get; set; }

    /// <summary>When set, the tenant list route answers this status and no list.</summary>
    public int? TenantListStatus { get; set; }

    /// <summary>The <c>status</c> that the tenant read route answers. Null answers <c>404</c>.</summary>
    public string? TenantStatus { get; set; }

    /// <summary>The <c>usage</c> that the tenant read route answers, or none when null.</summary>
    public object? TenantUsage { get; set; }

    /// <summary>When set, the tenant read route answers this status and no tenant.</summary>
    public int? TenantReadStatus { get; set; }

    /// <summary>The <c>deletedAt</c> that <c>GET /api/cell/deleted-tenants/{id}</c> answers, or null for <c>404</c>.</summary>
    public DateTimeOffset? DeletedAt { get; set; }

    /// <summary>A status that <c>GET /api/cell/deleted-tenants/{id}</c> answers in place of the tombstone.</summary>
    public int? DeletedTenantReadStatus { get; set; }

    /// <summary>The administrators that the administrators route answers, as <c>{ email, displayName, language }</c>. Null answers <c>404</c>.</summary>
    public IReadOnlyList<(string Email, string? DisplayName, string? Language)>? Administrators { get; set; }

    /// <summary>When set, the administrators route answers this status and no list.</summary>
    public int? AdministratorsStatus { get; set; }

    /// <summary>The items that the usage days route answers as one page, as the cell's JSON objects. Null answers <c>404</c>.</summary>
    public IReadOnlyList<object>? UsageDayItems { get; set; }

    /// <summary>The query string of the last usage days read.</summary>
    public string? UsageDayQuery { get; private set; }

    /// <summary>The body of the last operator terms call. The route answers <c>200</c>, or <see cref="OperatorTermsStatus"/> when it is set.</summary>
    public string? OperatorTermsBody { get; private set; }

    /// <summary>When set, the operator terms route answers this status.</summary>
    public int? OperatorTermsStatus { get; set; }

    /// <summary>The items that the acceptances route answers, as the cell's JSON objects. Null answers <c>404</c>.</summary>
    public IReadOnlyList<object>? AcceptanceItems { get; set; }

    /// <summary>Makes the next <paramref name="count"/> calls to the cell, the token requests excepted, answer <c>401</c>.</summary>
    public void RefuseNext(int count) => Volatile.Write(ref _refusals, count);

    /// <summary>The state of each read of the job. The last state repeats.</summary>
    public void ScriptJob(params string[] states)
    {
        lock (_jobStates)
        {
            _jobStates.Clear();
            _jobStates.AddRange(states);
        }
    }

    public static async Task<CellTestServer> StartAsync()
    {
        var server = new CellTestServer();
        await server.InitializeAsync();
        return server;
    }

    public async ValueTask DisposeAsync()
    {
        await _app.DisposeAsync();
        Directory.Delete(_folder, recursive: true);
    }

    private async Task InitializeAsync()
    {
        using var caKey = RSA.Create(2048);
        var caRequest = new CertificateRequest("CN=Axis test CA", caKey, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        caRequest.CertificateExtensions.Add(new X509BasicConstraintsExtension(true, false, 0, true));
        caRequest.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.KeyCertSign, true));
        using var ca = caRequest.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-2), DateTimeOffset.UtcNow.AddDays(2));

        using var serverCertificate = Issue(ca, "CN=localhost", "1.3.6.1.5.5.7.3.1", "localhost");
        using var clientCertificate = Issue(ca, "CN=axis-controlplane", "1.3.6.1.5.5.7.3.2", null);
        await File.WriteAllTextAsync(CertificatePath, clientCertificate.ExportCertificatePem());
        await File.WriteAllTextAsync(KeyPath, clientCertificate.GetRSAPrivateKey()!.ExportPkcs8PrivateKeyPem());
        await File.WriteAllTextAsync(CertificateAuthorityPath, ca.ExportCertificatePem());
        var thumbprint = clientCertificate.Thumbprint;
        var listenerCertificate = X509CertificateLoader.LoadPkcs12(serverCertificate.Export(X509ContentType.Pfx), null);

        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(kestrel => kestrel.Listen(IPAddress.Loopback, 0, listen => listen.UseHttps(new HttpsConnectionAdapterOptions
        {
            ServerCertificate = listenerCertificate,
            ClientCertificateMode = ClientCertificateMode.RequireCertificate,
            ClientCertificateValidation = (certificate, _, _) => certificate.Thumbprint == thumbprint,
        })));
        _app = builder.Build();
        Map(_app);
        await _app.StartAsync();
        InternalUrl = new Uri($"https://localhost:{new Uri(_app.Urls.First()).Port}");
    }

    /// <summary>A certificate for <paramref name="usage"/> that <paramref name="ca"/> signed, with its private key.</summary>
    private static X509Certificate2 Issue(X509Certificate2 ca, string subject, string usage, string? dnsName)
    {
        using var key = RSA.Create(2048);
        var request = new CertificateRequest(subject, key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension([new Oid(usage)], false));
        if (dnsName is not null)
        {
            var names = new SubjectAlternativeNameBuilder();
            names.AddDnsName(dnsName);
            request.CertificateExtensions.Add(names.Build());
        }

        using var issued = request.Create(ca, DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(1), RandomNumberGenerator.GetBytes(8));
        return X509CertificateLoader.LoadPkcs12(issued.CopyWithPrivateKey(key).Export(X509ContentType.Pfx), null, X509KeyStorageFlags.Exportable);
    }

    private void Map(WebApplication app)
    {
        app.MapPost("/realms/operator/protocol/openid-connect/token", (HttpContext context) =>
        {
            _tokenRequests.Enqueue(context.Request.Headers.Authorization.ToString());
            var number = Interlocked.Increment(ref _tokenCount);
            return Results.Json(new { access_token = $"token-{number}", expires_in = TokenLifetimeSeconds, token_type = "Bearer" });
        });

        app.MapPost("/api/cell/tenants/{id}/suspend", async (HttpContext context, string id) =>
        {
            if (Refuse())
            {
                return Results.StatusCode(StatusCodes.Status401Unauthorized);
            }

            using var reader = new StreamReader(context.Request.Body);
            _posts.Enqueue(new SeenRequest(
                context.Request.Headers.Authorization.ToString(),
                context.Request.Headers["Idempotency-Key"].ToString(),
                await reader.ReadToEndAsync(),
                context.Connection.ClientCertificate?.Thumbprint));
            return Results.Json(
                new { id = Guid.Parse("11111111-1111-1111-1111-111111111111"), kind = "suspend", tenantId = id, state = "queued", createdAt = DateTimeOffset.UnixEpoch },
                statusCode: StatusCodes.Status202Accepted);
        });

        app.MapDelete("/api/cell/tenants/{id}", async (HttpContext context, string id) =>
        {
            if (Refuse())
            {
                return Results.StatusCode(StatusCodes.Status401Unauthorized);
            }

            using var reader = new StreamReader(context.Request.Body);
            _deletes.Enqueue(new SeenRequest(
                context.Request.Headers.Authorization.ToString(),
                context.Request.Headers["Idempotency-Key"].ToString(),
                await reader.ReadToEndAsync(),
                context.Connection.ClientCertificate?.Thumbprint));
            return Results.Json(
                new { id = Guid.Parse("22222222-2222-2222-2222-222222222222"), kind = "delete", tenantId = id, state = "queued", createdAt = DateTimeOffset.UnixEpoch },
                statusCode: StatusCodes.Status202Accepted);
        });

        app.MapGet("/api/cell/tenants/{id}/administrators", () =>
        {
            if (Refuse())
            {
                return Results.StatusCode(StatusCodes.Status401Unauthorized);
            }

            if (AdministratorsStatus is { } status)
            {
                return Results.StatusCode(status);
            }

            return Administrators is { } administrators
                ? Results.Json(new { items = administrators.Select(administrator => new { email = administrator.Email, displayName = administrator.DisplayName, language = administrator.Language }) })
                : Results.StatusCode(StatusCodes.Status404NotFound);
        });

        app.MapPut("/api/cell/tenants/{id}/operator-terms", async (HttpContext context) =>
        {
            if (Refuse())
            {
                return Results.StatusCode(StatusCodes.Status401Unauthorized);
            }

            using var reader = new StreamReader(context.Request.Body);
            OperatorTermsBody = await reader.ReadToEndAsync();
            return Results.StatusCode(OperatorTermsStatus ?? StatusCodes.Status200OK);
        });

        app.MapGet("/api/cell/tenants/{id}/operator-terms/acceptances", () =>
        {
            if (Refuse())
            {
                return Results.StatusCode(StatusCodes.Status401Unauthorized);
            }

            return AcceptanceItems is { } items
                ? Results.Json(new { items })
                : Results.StatusCode(StatusCodes.Status404NotFound);
        });

        app.MapGet("/api/cell/tenants/{id}/usage-days", (HttpContext context) =>
        {
            if (Refuse())
            {
                return Results.StatusCode(StatusCodes.Status401Unauthorized);
            }

            UsageDayQuery = context.Request.QueryString.Value;
            return UsageDayItems is { } items
                ? Results.Json(new { items, page = 1, pageSize = 1, totalCount = items.Count })
                : Results.StatusCode(StatusCodes.Status404NotFound);
        });

        app.MapGet("/api/cell/deleted-tenants/{id}", (string id) =>
        {
            if (Refuse())
            {
                return Results.StatusCode(StatusCodes.Status401Unauthorized);
            }

            if (DeletedTenantReadStatus is { } status)
            {
                return Results.StatusCode(status);
            }

            return DeletedAt is { } deletedAt
                ? Results.Json(new { id, deletedAt, completeAt = deletedAt.AddDays(7) })
                : Results.StatusCode(StatusCodes.Status404NotFound);
        });

        app.MapGet("/api/cell/tenants/{id}", (string id) =>
        {
            if (Refuse())
            {
                return Results.StatusCode(StatusCodes.Status401Unauthorized);
            }

            if (TenantReadStatus is { } status)
            {
                return Results.StatusCode(status);
            }

            return TenantStatus is { } tenantStatus
                ? Results.Json(new { id, status = tenantStatus, application = (string?)null, hosts = Array.Empty<string>(), failedWork = (object?)null, usage = TenantUsage })
                : Results.StatusCode(StatusCodes.Status404NotFound);
        });

        app.MapPost("/api/cell/tenants", () =>
        {
            if (Refuse())
            {
                return Results.StatusCode(StatusCodes.Status401Unauthorized);
            }

            return ConflictTitle is { } title
                ? Results.Problem(statusCode: StatusCodes.Status409Conflict, title: title)
                : Results.Json(
                    new { id = Guid.Parse("11111111-1111-1111-1111-111111111111"), kind = "create", tenantId = "acme", state = "queued", createdAt = DateTimeOffset.UnixEpoch },
                    statusCode: StatusCodes.Status202Accepted);
        });

        app.MapGet("/api/cell/tenants", (int? page, int? pageSize) =>
        {
            if (Refuse())
            {
                return Results.StatusCode(StatusCodes.Status401Unauthorized);
            }

            if (TenantListStatus is { } status)
            {
                return Results.StatusCode(status);
            }

            var read = Interlocked.Increment(ref _tenantListReads);
            var all = TenantsForRead?.Invoke(read) ?? Tenants;
            var size = pageSize ?? 20;
            return Results.Json(new
            {
                items = all.Skip(((page ?? 1) - 1) * size).Take(size)
                    .Select(tenant => new { id = tenant.Id, status = "active", application = (string?)null, hosts = tenant.Hosts, failedWork = (object?)null }),
                page = page ?? 1,
                pageSize = size,
                totalCount = all.Count,
            });
        });

        app.MapGet("/api/cell/jobs/{id:guid}", (Guid id) =>
        {
            if (Refuse())
            {
                return Results.StatusCode(StatusCodes.Status401Unauthorized);
            }

            string state;
            lock (_jobStates)
            {
                state = _jobStates.Count == 0 ? "queued" : _jobStates[Math.Min(_jobReads, _jobStates.Count - 1)];
                _jobReads++;
            }

            var failed = state == "failed";
            return Results.Json(new
            {
                id,
                kind = "suspend",
                tenantId = "acme",
                state,
                createdAt = DateTimeOffset.UnixEpoch,
                steps = new object[]
                {
                    new
                    {
                        name = "status",
                        state = failed ? "failed" : state == "succeeded" ? "succeeded" : "pending",
                        error = failed ? "The tenant is still provisioning." : null,
                    },
                },
                error = failed ? "The tenant is still provisioning." : null,
            });
        });
    }

    private bool Refuse()
    {
        while (true)
        {
            var remaining = Volatile.Read(ref _refusals);
            if (remaining <= 0)
            {
                return false;
            }

            if (Interlocked.CompareExchange(ref _refusals, remaining - 1, remaining) == remaining)
            {
                return true;
            }
        }
    }
}

/// <summary>What the <c>POST</c> route saw.</summary>
internal sealed record SeenRequest(string Authorization, string IdempotencyKey, string Body, string? ClientCertificateThumbprint);
