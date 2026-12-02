using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace Axis.ControlPlane.Integration.Tests;

internal sealed class StubHttpClientFactory(HttpMessageHandler handler) : IHttpClientFactory
{
    public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
}

internal sealed record ChangeCall(string Path, string? Key);

internal sealed record PutCall(string Path, IReadOnlyDictionary<string, long> Set);

/// <summary>One <c>PUT /api/cell/tenants/{id}/subscription</c> call: the tenant, the plan's name in each locale, the state and the date, as sent.</summary>
internal sealed record SubscriptionPut(string TenantId, string PlanNameEn, string PlanNameVi, string State, DateTimeOffset NextAt);

/// <summary>
/// Stands in for the cell <c>vn-1</c>: a token endpoint, the job route, <c>POST /api/cell/tenants/{id}/resume</c>, <c>POST /api/cell/tenants/{id}/read-only</c>,
/// <c>PUT /api/cell/tenants/{id}/quotas</c>, <c>PUT /api/cell/tenants/{id}/subscription</c>, <c>GET /api/cell/tenants/{id}</c> and <c>GET /api/cell/tenants/{id}/usage-days</c>. It records each call that changes a tenant with its <c>Idempotency-Key</c>, and a read
/// in <see cref="Reads"/> only. While <see cref="FailResumes"/> is set a resume answers <c>500</c> and is still recorded. A tenant read answers <see cref="Usage"/>, or
/// <c>500</c> while <see cref="FailReads"/> is set. A usage days read records its path and query in <see cref="UsageDayReads"/> and answers one page that holds
/// <see cref="UsageDay"/>, or no item while it is null, or <c>500</c> while <see cref="FailReads"/> is set. <c>PUT /api/cell/tenants/{id}/operator-terms</c> records
/// its body in <see cref="OperatorTermsPuts"/> and answers <c>200</c>, and <c>GET /api/cell/tenants/{id}/operator-terms/acceptances</c> answers the items of
/// <see cref="Acceptances"/> for the tenant. Both answer <c>404</c> for a tenant in <see cref="UnknownTenants"/>. A subscription call is recorded in
/// <see cref="SubscriptionPuts"/> only, so it is not in <see cref="Calls"/>, and answers <c>200</c>, or <c>500</c> while <see cref="FailSubscriptionPuts"/> is set and is still recorded.
/// </summary>
internal sealed class CellStub : HttpMessageHandler
{
    private readonly ConcurrentQueue<ChangeCall> _resumes = new();
    private readonly ConcurrentQueue<ChangeCall> _readOnlys = new();
    private readonly ConcurrentQueue<PutCall> _puts = new();
    private readonly ConcurrentQueue<SubscriptionPut> _subscriptionPuts = new();
    private readonly ConcurrentQueue<string> _reads = new();
    private readonly ConcurrentQueue<string> _usageDayReads = new();
    private readonly ConcurrentQueue<string> _calls = new();
    private readonly ConcurrentQueue<(string TenantId, string Body)> _operatorTermsPuts = new();

    public bool FailResumes { get; set; }

    public bool FailReads { get; set; }

    /// <summary>While set, a subscription call answers <c>500</c> and is still recorded.</summary>
    public bool FailSubscriptionPuts { get; set; }

    /// <summary>The <c>usage</c> that a tenant read answers with.</summary>
    public object Usage { get; set; } = new
    {
        storage = new { limit = 0L, used = 0L },
        users = new { limit = 0L, used = 0L },
        applications = new { limit = 0L, used = 0L },
        emailsPerDay = new { limit = 0L, used = 0L },
    };

    /// <summary>The one day row that a usage days read answers with, as the cell's JSON object, or null for a cell that has no row.</summary>
    public object? UsageDay { get; set; }

    /// <summary>The tenants whose operator terms calls answer <c>404</c>, as a cell does for a tenant it does not know.</summary>
    public ConcurrentDictionary<string, bool> UnknownTenants { get; } = new();

    /// <summary>The acceptances that a tenant's acceptances read answers with, as the cell's JSON objects, by tenant id.</summary>
    public ConcurrentDictionary<string, List<object>> Acceptances { get; } = new();

    /// <summary>The tenant id and the JSON body of each operator terms call, in the order it came.</summary>
    public IReadOnlyList<(string TenantId, string Body)> OperatorTermsPuts => [.. _operatorTermsPuts];

    public IReadOnlyList<ChangeCall> Resumes => [.. _resumes];

    public IReadOnlyList<ChangeCall> ReadOnlys => [.. _readOnlys];

    /// <summary>The path of each tenant read, in the order it came. A read is not in <see cref="Calls"/>.</summary>
    public IReadOnlyList<string> Reads => [.. _reads];

    /// <summary>The path and query of each usage days read, in the order it came. A read is not in <see cref="Calls"/>.</summary>
    public IReadOnlyList<string> UsageDayReads => [.. _usageDayReads];

    public IReadOnlyList<PutCall> Puts => [.. _puts];

    /// <summary>Each subscription call, in the order it came. It is not in <see cref="Calls"/>.</summary>
    public IReadOnlyList<SubscriptionPut> SubscriptionPuts => [.. _subscriptionPuts];

    /// <summary>Every call that changes a tenant, as the method and the path, in the order it came.</summary>
    public IReadOnlyList<string> Calls => [.. _calls];

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var path = request.RequestUri!.AbsolutePath;
        if (path == "/token")
        {
            return Json(new { access_token = "token", expires_in = 3600, token_type = "Bearer" });
        }

        if (request.Method == HttpMethod.Get && path.StartsWith("/api/cell/jobs/", StringComparison.Ordinal))
        {
            return Json(new { id = Guid.Parse(path["/api/cell/jobs/".Length..]), kind = "job", tenantId = "any", state = "succeeded", createdAt = DateTimeOffset.UnixEpoch });
        }

        if (request.Method == HttpMethod.Post && path.EndsWith("/resume", StringComparison.Ordinal))
        {
            _calls.Enqueue($"POST {path}");
            _resumes.Enqueue(new ChangeCall(path, request.Headers.TryGetValues("Idempotency-Key", out var keys) ? keys.Single() : null));
            return FailResumes
                ? new HttpResponseMessage(HttpStatusCode.InternalServerError)
                : Json(new { id = Guid.NewGuid(), kind = "resume", tenantId = "any", state = "queued", createdAt = DateTimeOffset.UnixEpoch }, HttpStatusCode.Accepted);
        }

        if (request.Method == HttpMethod.Post && path.EndsWith("/read-only", StringComparison.Ordinal))
        {
            _calls.Enqueue($"POST {path}");
            _readOnlys.Enqueue(new ChangeCall(path, request.Headers.TryGetValues("Idempotency-Key", out var keys) ? keys.Single() : null));
            return Json(new { id = Guid.NewGuid(), kind = "read-only", tenantId = "any", state = "queued", createdAt = DateTimeOffset.UnixEpoch }, HttpStatusCode.Accepted);
        }

        const string TenantsPrefix = "/api/cell/tenants/";
        if (request.Method == HttpMethod.Put && path.StartsWith(TenantsPrefix, StringComparison.Ordinal) && path.EndsWith("/operator-terms", StringComparison.Ordinal))
        {
            var tenant = path[TenantsPrefix.Length..^"/operator-terms".Length];
            _operatorTermsPuts.Enqueue((tenant, await request.Content!.ReadAsStringAsync(cancellationToken)));
            return UnknownTenants.ContainsKey(tenant) ? new HttpResponseMessage(HttpStatusCode.NotFound) : Json(new { });
        }

        if (request.Method == HttpMethod.Put && path.StartsWith(TenantsPrefix, StringComparison.Ordinal) && path.EndsWith("/subscription", StringComparison.Ordinal))
        {
            var tenant = Uri.UnescapeDataString(path[TenantsPrefix.Length..^"/subscription".Length]);
            using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(cancellationToken));
            var root = body.RootElement;
            var planName = root.GetProperty("planName");
            _subscriptionPuts.Enqueue(new SubscriptionPut(
                tenant,
                planName.GetProperty("en").GetString()!,
                planName.GetProperty("vi").GetString()!,
                root.GetProperty("state").GetString()!,
                root.GetProperty("nextAt").GetDateTimeOffset()));
            return FailSubscriptionPuts ? new HttpResponseMessage(HttpStatusCode.InternalServerError) : Json(new { });
        }

        if (request.Method == HttpMethod.Get && path.StartsWith(TenantsPrefix, StringComparison.Ordinal) && path.EndsWith("/operator-terms/acceptances", StringComparison.Ordinal))
        {
            var tenant = path[TenantsPrefix.Length..^"/operator-terms/acceptances".Length];
            return UnknownTenants.ContainsKey(tenant)
                ? new HttpResponseMessage(HttpStatusCode.NotFound)
                : Json(new { items = Acceptances.TryGetValue(tenant, out var items) ? items.ToArray() : [] });
        }

        if (request.Method == HttpMethod.Get && path.StartsWith("/api/cell/tenants/", StringComparison.Ordinal) && path.EndsWith("/usage-days", StringComparison.Ordinal))
        {
            _usageDayReads.Enqueue(request.RequestUri.PathAndQuery);
            if (FailReads)
            {
                return new HttpResponseMessage(HttpStatusCode.InternalServerError);
            }

            object[] items = UsageDay is null ? [] : [UsageDay];
            return Json(new { items, page = 1, pageSize = 1, totalCount = items.Length });
        }

        if (request.Method == HttpMethod.Get && path.StartsWith("/api/cell/tenants/", StringComparison.Ordinal) && path.Count(character => character == '/') == 4)
        {
            _reads.Enqueue(path);
            return FailReads
                ? new HttpResponseMessage(HttpStatusCode.InternalServerError)
                : Json(new { id = path["/api/cell/tenants/".Length..], status = "active", usage = Usage });
        }

        if (request.Method == HttpMethod.Put && path.EndsWith("/quotas", StringComparison.Ordinal))
        {
            using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(cancellationToken));
            var set = body.RootElement.GetProperty("set").EnumerateObject().ToDictionary(property => property.Name, property => property.Value.GetInt64());
            _calls.Enqueue($"PUT {path}");
            _puts.Enqueue(new PutCall(path, set));
            return Json(new { quotas = set.ToDictionary(pair => pair.Key, pair => new { limit = pair.Value }) });
        }

        return new HttpResponseMessage(HttpStatusCode.NotFound);
    }

    private static HttpResponseMessage Json(object body, HttpStatusCode status = HttpStatusCode.OK) =>
        new(status) { Content = JsonContent.Create(body, options: JsonSerializerOptions.Web) };
}
