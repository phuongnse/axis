using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace Axis.ControlPlane.Cells;

/// <summary>
/// The control plane's client of one cell's provisioning API, see <c>docs/reference/control-plane.md#reaching-the-cells</c>.
/// Every call goes over the mutual-TLS <see cref="HttpClient"/> it is given, to an <c>https</c> address only, with a bearer
/// token of the cell's operator realm. The token comes from the client credentials grant and stays until
/// <see cref="CellClientOptions.TokenRefreshMargin"/> before it expires. A <c>401</c> from the cell drops the token, and the
/// call is sent once more with a new one. Every <c>POST</c> carries the <c>Idempotency-Key</c> of its
/// <see cref="CellOperation"/>, and so does a <c>DELETE</c>. A failure throws <see cref="CellCallException"/> with a fixed text: it never holds a
/// response body, a token, the client secret or a request body, and none of them is logged. A <c>409</c> titled
/// <see cref="FullTitle"/> sets <see cref="CellCallException.CellFull"/>, and any other <c>409</c> is an ordinary failure.
/// <see cref="ListTenantsAsync"/> reads the cell's whole tenant list, page by page, <see cref="GetTenantAsync"/> one tenant's status and usage, <see cref="GetTenantStatusAsync"/> only its status and
/// <see cref="GetDeletedTenantAsync"/> the time a cell purged a tenant, <see cref="ListAdministratorsAsync"/> its administrators and <see cref="GetUsageDayAsync"/> one day of its usage, with the same token and the same failures. <see cref="PutQuotasAsync"/> sets a
/// tenant's quotas with a <c>PUT</c> that carries no idempotency key: it sets every key it names, so a repeat gives the same rows.
/// <see cref="PutSubscriptionAsync"/> sets the cell's copy of a tenant's subscription the same way,
/// <see cref="PutOperatorTermsAsync"/> sets a tenant's operator terms the same way, and <see cref="ListOperatorTermsAcceptancesAsync"/> reads the acceptances
/// of its administrators, see <c>docs/reference/sign-up.md#terms-acceptance</c>.
/// </summary>
internal sealed class CellClient : IDisposable
{
    /// <summary>The title of the problem that a cell answers with <c>409</c> when it holds as many tenants as its cap.</summary>
    public const string FullTitle = "This cell is full.";

    /// <summary>How many tenants <see cref="ListTenantsAsync"/> asks for in one request.</summary>
    public const int TenantPageSize = 100;

    private readonly CellOptions _cell;
    private readonly string _clientSecret;
    private readonly Func<HttpClient> _httpClient;
    private readonly CellClientOptions _options;
    private readonly TimeProvider _clock;
    private readonly Uri _baseUri;
    private readonly Uri _tokenUri;
    private readonly SemaphoreSlim _tokenLock = new(1, 1);
    private string? _token;
    private DateTimeOffset _tokenRefreshAt;

    public CellClient(CellOptions cell, string clientSecret, Func<HttpClient> httpClient, CellClientOptions options, TimeProvider clock)
    {
        ArgumentNullException.ThrowIfNull(cell);
        ArgumentException.ThrowIfNullOrWhiteSpace(clientSecret);
        ArgumentNullException.ThrowIfNull(httpClient);
        ArgumentNullException.ThrowIfNull(options);
        ArgumentNullException.ThrowIfNull(clock);

        _cell = cell;
        _clientSecret = clientSecret;
        _httpClient = httpClient;
        _options = options;
        _clock = clock;
        CellId = cell.Id ?? throw new ArgumentException("The cell has no id.", nameof(cell));
        _baseUri = HttpsUri(cell.InternalUrl);
        _tokenUri = HttpsUri(cell.TokenUrl);
    }

    public string CellId { get; }

    public void Dispose() => _tokenLock.Dispose();

    /// <summary>
    /// Sends a <c>POST</c> that changes a tenant and returns the queued job. <paramref name="path"/> is under
    /// <c>/api/cell/</c>. A retry with the same <paramref name="operation"/> and the same body gets the first job again.
    /// </summary>
    public async Task<CellJob> PostAsync(string path, CellOperation operation, object? body, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(operation);

        var content = body is null ? null : JsonSerializer.SerializeToUtf8Bytes(body, JsonSerializerOptions.Web);
        return await CallAsync(
            HttpMethod.Post, path, operation.IdempotencyKey, content,
            (response, call, token) => ReadJobAsync(response, HttpMethod.Post, call, token), cancellationToken);
    }

    /// <summary>
    /// Sends a <c>DELETE</c> that changes a tenant, with no body, and returns the queued job. <paramref name="path"/> is under
    /// <c>/api/cell/</c>. A retry with the same <paramref name="operation"/> gets the first job again.
    /// </summary>
    public Task<CellJob> DeleteAsync(string path, CellOperation operation, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(operation);
        return CallAsync(
            HttpMethod.Delete, path, operation.IdempotencyKey, null,
            (response, call, token) => ReadJobAsync(response, HttpMethod.Delete, call, token), cancellationToken);
    }

    /// <summary>
    /// Sets the quotas of one tenant, <c>PUT /api/cell/tenants/{id}/quotas</c>, to the values of <paramref name="set"/> by their keys. The cell
    /// answers <c>200</c> once the rows are written and runs no job. Repeating the call writes the same rows.
    /// </summary>
    public async Task PutQuotasAsync(string tenantId, IReadOnlyDictionary<string, long> set, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(tenantId);
        ArgumentNullException.ThrowIfNull(set);

        var content = JsonSerializer.SerializeToUtf8Bytes(new { set }, JsonSerializerOptions.Web);
        await CallAsync(
            HttpMethod.Put, $"/api/cell/tenants/{Uri.EscapeDataString(tenantId)}/quotas", null, content, ReadQuotasWrittenAsync, cancellationToken);
    }

    /// <summary>
    /// Sets the cell's copy of one tenant's subscription, <c>PUT /api/cell/tenants/{id}/subscription</c>, see
    /// <c>docs/reference/subscriptions.md#what-a-tenant-administrator-sees</c>. The body holds the plan's name in each locale, the state and the date that the
    /// state's term names. The call carries no idempotency key: it sets the whole copy, so a repeat gives the same row. The cell answers <c>200</c>, and any
    /// other answer, a <c>404</c> for a tenant it does not know too, throws <see cref="CellCallException"/>.
    /// </summary>
    public async Task PutSubscriptionAsync(string tenantId, CellSubscriptionCopy copy, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(tenantId);
        ArgumentNullException.ThrowIfNull(copy);

        var content = JsonSerializer.SerializeToUtf8Bytes(
            new { planName = new { en = copy.PlanNameEn, vi = copy.PlanNameVi }, state = copy.State, nextAt = copy.NextAt },
            JsonSerializerOptions.Web);
        await CallAsync(
            HttpMethod.Put, $"/api/cell/tenants/{Uri.EscapeDataString(tenantId)}/subscription", null, content, ReadQuotasWrittenAsync, cancellationToken);
    }

    /// <summary>
    /// Sets the operator's terms of one tenant, <c>PUT /api/cell/tenants/{id}/operator-terms</c>, see <c>docs/reference/sign-up.md#terms-acceptance</c>. The body
    /// names <c>terms</c>, <c>dpa</c> and <c>privacy</c> with their versions and addresses, and the accepted version of the first two, written as <c>null</c> when
    /// the tenant has none. The call carries no idempotency key: it sets every document, so a repeat gives the same rows. The result is true when the cell
    /// answers <c>200</c>, and false when it answers <c>404</c> because it does not know the tenant.
    /// </summary>
    public Task<bool> PutOperatorTermsAsync(string tenantId, CellOperatorTermsBody body, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(tenantId);
        ArgumentNullException.ThrowIfNull(body);

        var content = JsonSerializer.SerializeToUtf8Bytes(
            new
            {
                terms = new { version = body.Terms.Version, urls = new { en = body.Terms.En, vi = body.Terms.Vi }, accepted = body.Terms.Accepted },
                dpa = new { version = body.Dpa.Version, urls = new { en = body.Dpa.En, vi = body.Dpa.Vi }, accepted = body.Dpa.Accepted },
                privacy = new { version = body.Privacy.Version, urls = new { en = body.Privacy.En, vi = body.Privacy.Vi } },
            },
            JsonSerializerOptions.Web);
        return CallAsync(
            HttpMethod.Put, $"/api/cell/tenants/{Uri.EscapeDataString(tenantId)}/operator-terms", null, content, ReadOperatorTermsWrittenAsync, cancellationToken);
    }

    /// <summary>
    /// Reads the acceptances of one tenant's administrators, <c>GET /api/cell/tenants/{id}/operator-terms/acceptances</c>, each with the cell's id of it. A cell
    /// that does not know the tenant answers <c>404</c>, and the result is null. A body that holds an acceptance without an id, a document that is not
    /// <c>terms</c> or <c>dpa</c>, a blank version or user id, no time or an address that does not parse throws, so no acceptance is dropped quietly.
    /// </summary>
    public Task<IReadOnlyList<CellOperatorTermsAcceptance>?> ListOperatorTermsAcceptancesAsync(string tenantId, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(tenantId);
        return CallAsync(
            HttpMethod.Get, $"/api/cell/tenants/{Uri.EscapeDataString(tenantId)}/operator-terms/acceptances", null, null, ReadOperatorTermsAcceptancesAsync, cancellationToken);
    }

    /// <summary>Reads a job with its steps and its error.</summary>
    public Task<CellJob> GetJobAsync(Guid id, CancellationToken cancellationToken) =>
        CallAsync(
            HttpMethod.Get, $"/api/cell/jobs/{id:D}", null, null,
            (response, call, token) => ReadJobAsync(response, HttpMethod.Get, call, token), cancellationToken);

    /// <summary>
    /// Reads the cell's tenant list, <c>GET /api/cell/tenants</c>, as each tenant's id and hosts. The status, the application
    /// and the failed work that the cell also sends are left out. The cell answers the list in pages, so the call reads
    /// <see cref="TenantPageSize"/> tenants at a time until it has them all, see <c>docs/reference/control-plane.md#reaching-the-cells</c>.
    /// It throws when the cell's total changes between pages or the ids it collected do not add up to the total, so a partial list is
    /// never returned.
    /// </summary>
    public async Task<IReadOnlyList<CellTenant>> ListTenantsAsync(CancellationToken cancellationToken)
    {
        var tenants = new Dictionary<string, CellTenant>(StringComparer.Ordinal);
        long? total = null;
        for (var page = 1; total is null || tenants.Count < total; page++)
        {
            var read = await CallAsync(
                HttpMethod.Get,
                $"/api/cell/tenants?page={page.ToString(CultureInfo.InvariantCulture)}&pageSize={TenantPageSize.ToString(CultureInfo.InvariantCulture)}",
                null,
                null,
                ReadTenantsAsync,
                cancellationToken);
            total ??= read.TotalCount;
            if (read.TotalCount != total)
            {
                throw new CellCallException($"The cell '{CellId}' changed its tenant total while its tenant list was read.", 200);
            }

            foreach (var tenant in read.Tenants)
            {
                tenants.TryAdd(tenant.Id, tenant);
            }

            if (read.Tenants.Count == 0)
            {
                break;
            }
        }

        if (tenants.Count != total)
        {
            throw new CellCallException($"The tenant list of the cell '{CellId}' does not add up to its total.", 200);
        }

        return [.. tenants.Values];
    }

    /// <summary>
    /// Reads one tenant, <c>GET /api/cell/tenants/{id}</c>, and returns its <c>status</c>, <c>deleting</c> while a deletion is
    /// scheduled, and its <c>usage</c>. A cell that does not know the tenant answers <c>404</c>, and the result is null.
    /// </summary>
    public Task<CellTenantRead?> GetTenantAsync(string tenantId, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(tenantId);
        return CallAsync(HttpMethod.Get, $"/api/cell/tenants/{Uri.EscapeDataString(tenantId)}", null, null, ReadTenantAsync, cancellationToken);
    }

    /// <summary>
    /// Reads the tombstone of a purged tenant, <c>GET /api/cell/deleted-tenants/{id}</c>, and returns its <c>deletedAt</c>. A cell that
    /// has no tombstone for the id answers <c>404</c>, and the result is null, see <c>docs/reference/tenant-lifecycle.md#routes</c>.
    /// </summary>
    public Task<DateTimeOffset?> GetDeletedTenantAsync(string tenantId, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(tenantId);
        return CallAsync(HttpMethod.Get, $"/api/cell/deleted-tenants/{Uri.EscapeDataString(tenantId)}", null, null, ReadDeletedTenantAsync, cancellationToken);
    }

    /// <summary>The <c>status</c> of <see cref="GetTenantAsync"/>, or null for a tenant that the cell does not know.</summary>
    public async Task<string?> GetTenantStatusAsync(string tenantId, CancellationToken cancellationToken) =>
        (await GetTenantAsync(tenantId, cancellationToken))?.Status;

    /// <summary>
    /// Reads the administrators of one tenant, <c>GET /api/cell/tenants/{id}/administrators</c>, as each one's email, display name and
    /// language. A cell that does not know the tenant answers <c>404</c>, and the result is null.
    /// </summary>
    public Task<IReadOnlyList<CellAdministrator>?> ListAdministratorsAsync(string tenantId, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(tenantId);
        return CallAsync(
            HttpMethod.Get, $"/api/cell/tenants/{Uri.EscapeDataString(tenantId)}/administrators", null, null, ReadAdministratorsAsync, cancellationToken);
    }

    /// <summary>
    /// Reads one day of a tenant's usage, <c>GET /api/cell/tenants/{id}/usage-days</c> filtered to <paramref name="day"/>, see
    /// <c>docs/reference/billing-api.md#daily-usage</c>. A cell that does not know the tenant answers <c>404</c>, and one that has no row for the day
    /// answers no item, and the result is null in both cases.
    /// </summary>
    public Task<CellUsageDay?> GetUsageDayAsync(string tenantId, DateOnly day, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(tenantId);
        var text = day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var filter = Uri.EscapeDataString("{\"all\":[{\"field\":\"day\",\"op\":\"eq\",\"value\":\"" + text + "\"}]}");
        return CallAsync(
            HttpMethod.Get,
            $"/api/cell/tenants/{Uri.EscapeDataString(tenantId)}/usage-days?filter={filter}&pageSize=1",
            null,
            null,
            (response, call, token) => ReadUsageDayAsync(response, call, day, token),
            cancellationToken);
    }

    /// <summary>
    /// Polls a job until it is <c>succeeded</c> or <c>failed</c>, and returns it with its steps and error. The wait starts at
    /// <see cref="CellClientOptions.PollDelay"/> and doubles up to <see cref="CellClientOptions.MaxPollDelay"/>.
    /// </summary>
    /// <exception cref="TimeoutException">The job did not end within <see cref="CellClientOptions.FollowTimeout"/>.</exception>
    public async Task<CellJob> FollowAsync(Guid id, CancellationToken cancellationToken)
    {
        var start = _clock.GetUtcNow();
        var delay = _options.PollDelay;
        while (true)
        {
            var job = await GetJobAsync(id, cancellationToken);
            if (job.Ended)
            {
                return job;
            }

            if (job.State is not (CellJob.Queued or CellJob.Running))
            {
                throw new CellCallException($"The cell '{CellId}' answered the job {id:D} with a state this client does not know.", null);
            }

            if (_clock.GetUtcNow() - start >= _options.FollowTimeout)
            {
                throw new TimeoutException($"Following the job {id:D} of the cell '{CellId}' took longer than {_options.FollowTimeout.TotalMinutes.ToString(CultureInfo.InvariantCulture)} minutes.");
            }

            await Task.Delay(delay, _clock, cancellationToken);
            delay = TimeSpan.FromTicks(Math.Min(delay.Ticks * 2, _options.MaxPollDelay.Ticks));
        }
    }

    private async Task<T> CallAsync<T>(
        HttpMethod method,
        string path,
        string? idempotencyKey,
        byte[]? content,
        Func<HttpResponseMessage, string, CancellationToken, Task<T>> read,
        CancellationToken cancellationToken)
    {
        var uri = new Uri(_baseUri, path);
        var call = $"{method.Method} {uri.AbsolutePath}";
        if (uri.Scheme != Uri.UriSchemeHttps || uri.Authority != _baseUri.Authority)
        {
            throw new CellCallException($"The call {call} to the cell '{CellId}' must go to the cell's https address.", null);
        }

        var token = await GetTokenAsync(cancellationToken);
        var response = await SendAsync(method, uri, call, token, idempotencyKey, content, cancellationToken);
        try
        {
            if (response.StatusCode == HttpStatusCode.Unauthorized)
            {
                response.Dispose();
                await DropTokenAsync(token, cancellationToken);
                token = await GetTokenAsync(cancellationToken);
                response = await SendAsync(method, uri, call, token, idempotencyKey, content, cancellationToken);
            }

            return await read(response, call, cancellationToken);
        }
        finally
        {
            response.Dispose();
        }
    }

    private async Task<HttpResponseMessage> SendAsync(
        HttpMethod method, Uri uri, string call, string token, string? idempotencyKey, byte[]? content, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(method, uri);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        if (idempotencyKey is not null)
        {
            request.Headers.Add("Idempotency-Key", idempotencyKey);
        }

        if (content is not null)
        {
            request.Content = new ByteArrayContent(content);
            request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
        }

        try
        {
            return await _httpClient().SendAsync(request, cancellationToken);
        }
        catch (Exception exception) when (exception is HttpRequestException or TaskCanceledException && !cancellationToken.IsCancellationRequested)
        {
            // The exception message can hold a value, so the message names only the exception type.
            throw new CellCallException($"The call {call} to the cell '{CellId}' failed: {exception.GetType().FullName}.", null, exception);
        }
    }

    private async Task<CellJob> ReadJobAsync(HttpResponseMessage response, HttpMethod method, string call, CancellationToken cancellationToken)
    {
        var status = (int)response.StatusCode;
        var accepted = method == HttpMethod.Get
            ? response.StatusCode == HttpStatusCode.OK
            : response.StatusCode is HttpStatusCode.Accepted or HttpStatusCode.OK;
        if (!accepted)
        {
            if (response.StatusCode == HttpStatusCode.Conflict && await IsFullAnswerAsync(response, cancellationToken))
            {
                throw new CellCallException($"The call {call} to the cell '{CellId}' answered that the cell is full.", status, cellFull: true);
            }

            throw new CellCallException($"The call {call} to the cell '{CellId}' answered with the status {status.ToString(CultureInfo.InvariantCulture)}.", status);
        }

        try
        {
            var job = await response.Content.ReadFromJsonAsync<CellJob>(JsonSerializerOptions.Web, cancellationToken);
            if (job is not null && !string.IsNullOrEmpty(job.State))
            {
                return job;
            }
        }
        catch (JsonException)
        {
            // The body is not a job, which the fixed text below says without quoting it.
        }

        throw new CellCallException($"The call {call} to the cell '{CellId}' answered with a body that is not a job.", status);
    }

    private Task<bool> ReadQuotasWrittenAsync(HttpResponseMessage response, string call, CancellationToken cancellationToken)
    {
        if (response.StatusCode != HttpStatusCode.OK)
        {
            var status = (int)response.StatusCode;
            throw new CellCallException($"The call {call} to the cell '{CellId}' answered with the status {status.ToString(CultureInfo.InvariantCulture)}.", status);
        }

        return Task.FromResult(true);
    }

    private async Task<CellTenantPage> ReadTenantsAsync(HttpResponseMessage response, string call, CancellationToken cancellationToken)
    {
        var status = (int)response.StatusCode;
        if (response.StatusCode != HttpStatusCode.OK)
        {
            throw new CellCallException($"The call {call} to the cell '{CellId}' answered with the status {status.ToString(CultureInfo.InvariantCulture)}.", status);
        }

        try
        {
            var list = await response.Content.ReadFromJsonAsync<CellTenantList>(JsonSerializerOptions.Web, cancellationToken);
            if (list is { Items: { } items, TotalCount: >= 0 and var totalCount } && items.All(item => !string.IsNullOrEmpty(item?.Id)))
            {
                return new CellTenantPage([.. items.Select(item => new CellTenant(item!.Id!, item.Hosts ?? []))], totalCount);
            }
        }
        catch (JsonException)
        {
            // The body is not a tenant list, which the fixed text below says without quoting it.
        }

        throw new CellCallException($"The call {call} to the cell '{CellId}' answered with a body that is not a tenant list.", status);
    }

    private async Task<IReadOnlyList<CellAdministrator>?> ReadAdministratorsAsync(HttpResponseMessage response, string call, CancellationToken cancellationToken)
    {
        var status = (int)response.StatusCode;
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }

        if (response.StatusCode != HttpStatusCode.OK)
        {
            throw new CellCallException($"The call {call} to the cell '{CellId}' answered with the status {status.ToString(CultureInfo.InvariantCulture)}.", status);
        }

        try
        {
            var list = await response.Content.ReadFromJsonAsync<CellAdministratorList>(JsonSerializerOptions.Web, cancellationToken);
            if (list?.Items is { } items && items.All(item => !string.IsNullOrWhiteSpace(item?.Email)))
            {
                return [.. items.Select(item => new CellAdministrator(item!.Email!, item.DisplayName, item.Language))];
            }
        }
        catch (JsonException)
        {
            // The body is not an administrator list, which the fixed text below says without quoting it.
        }

        throw new CellCallException($"The call {call} to the cell '{CellId}' answered with a body that is not an administrator list.", status);
    }

    private Task<bool> ReadOperatorTermsWrittenAsync(HttpResponseMessage response, string call, CancellationToken cancellationToken)
    {
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            return Task.FromResult(false);
        }

        return ReadQuotasWrittenAsync(response, call, cancellationToken);
    }

    private async Task<IReadOnlyList<CellOperatorTermsAcceptance>?> ReadOperatorTermsAcceptancesAsync(HttpResponseMessage response, string call, CancellationToken cancellationToken)
    {
        var status = (int)response.StatusCode;
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }

        if (response.StatusCode != HttpStatusCode.OK)
        {
            throw new CellCallException($"The call {call} to the cell '{CellId}' answered with the status {status.ToString(CultureInfo.InvariantCulture)}.", status);
        }

        try
        {
            var list = await response.Content.ReadFromJsonAsync<CellOperatorTermsAcceptanceList>(JsonSerializerOptions.Web, cancellationToken);
            if (list?.Items is { } items)
            {
                var acceptances = new List<CellOperatorTermsAcceptance>(items.Count);
                foreach (var item in items)
                {
                    if (ToAcceptance(item) is not { } acceptance)
                    {
                        acceptances = null;
                        break;
                    }

                    acceptances.Add(acceptance);
                }

                if (acceptances is not null)
                {
                    return acceptances;
                }
            }
        }
        catch (JsonException)
        {
            // The body is not an acceptance list, which the fixed text below says without quoting it.
        }

        throw new CellCallException($"The call {call} to the cell '{CellId}' answered with a body that is not an acceptance list.", status);
    }

    private static CellOperatorTermsAcceptance? ToAcceptance(CellOperatorTermsAcceptanceItem? item)
    {
        if (item is not { Id: { } id, AcceptedAt: { } acceptedAt }
            || id == Guid.Empty
            || item.Document is not ("terms" or "dpa")
            || string.IsNullOrWhiteSpace(item.Version)
            || string.IsNullOrWhiteSpace(item.PrivacyVersion)
            || string.IsNullOrWhiteSpace(item.UserId))
        {
            return null;
        }

        IPAddress? address = null;
        if (item.ClientAddress is not null && !IPAddress.TryParse(item.ClientAddress, out address))
        {
            return null;
        }

        return new CellOperatorTermsAcceptance(id, item.Document, item.Version, item.PrivacyVersion, item.UserId, acceptedAt, address, item.UserAgent);
    }

    private async Task<CellUsageDay?> ReadUsageDayAsync(HttpResponseMessage response, string call, DateOnly day, CancellationToken cancellationToken)
    {
        var status = (int)response.StatusCode;
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }

        if (response.StatusCode != HttpStatusCode.OK)
        {
            throw new CellCallException($"The call {call} to the cell '{CellId}' answered with the status {status.ToString(CultureInfo.InvariantCulture)}.", status);
        }

        try
        {
            var list = await response.Content.ReadFromJsonAsync<CellUsageDayList>(JsonSerializerOptions.Web, cancellationToken);
            if (list?.Items is { Count: 0 })
            {
                return null;
            }

            if (list?.Items is [{ } item, ..] && item.Day == day)
            {
                return item;
            }
        }
        catch (JsonException)
        {
            // The body is not a usage page, which the fixed text below says without quoting it.
        }

        throw new CellCallException($"The call {call} to the cell '{CellId}' answered with a body that is not the usage day asked for.", status);
    }

    private async Task<CellTenantRead?> ReadTenantAsync(HttpResponseMessage response, string call, CancellationToken cancellationToken)
    {
        var status = (int)response.StatusCode;
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }

        if (response.StatusCode != HttpStatusCode.OK)
        {
            throw new CellCallException($"The call {call} to the cell '{CellId}' answered with the status {status.ToString(CultureInfo.InvariantCulture)}.", status);
        }

        try
        {
            using var document = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);
            var root = document.RootElement;
            if (root.ValueKind == JsonValueKind.Object
                && root.TryGetProperty("status", out var value)
                && value.ValueKind == JsonValueKind.String
                && value.GetString() is { Length: > 0 } text)
            {
                var usage = root.TryGetProperty("usage", out var usageValue) && usageValue.ValueKind == JsonValueKind.Object
                    ? usageValue.Deserialize<CellTenantUsage>(JsonSerializerOptions.Web)
                    : null;
                return new CellTenantRead(text, usage);
            }
        }
        catch (JsonException)
        {
            // The body is not a tenant, which the fixed text below says without quoting it.
        }

        throw new CellCallException($"The call {call} to the cell '{CellId}' answered with a body that is not a tenant.", status);
    }

    private async Task<DateTimeOffset?> ReadDeletedTenantAsync(HttpResponseMessage response, string call, CancellationToken cancellationToken)
    {
        var status = (int)response.StatusCode;
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }

        if (response.StatusCode != HttpStatusCode.OK)
        {
            throw new CellCallException($"The call {call} to the cell '{CellId}' answered with the status {status.ToString(CultureInfo.InvariantCulture)}.", status);
        }

        try
        {
            using var document = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);
            var root = document.RootElement;
            if (root.ValueKind == JsonValueKind.Object
                && root.TryGetProperty("deletedAt", out var value)
                && value.ValueKind == JsonValueKind.String
                && value.TryGetDateTimeOffset(out var deletedAt))
            {
                return deletedAt;
            }
        }
        catch (JsonException)
        {
            // The body is not a tombstone, which the fixed text below says without quoting it.
        }

        throw new CellCallException($"The call {call} to the cell '{CellId}' answered with a body that is not a tombstone.", status);
    }

    private static async Task<bool> IsFullAnswerAsync(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        try
        {
            using var document = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);
            var root = document.RootElement;
            return root.ValueKind == JsonValueKind.Object
                && root.TryGetProperty("title", out var title)
                && title.ValueKind == JsonValueKind.String
                && string.Equals(title.GetString(), FullTitle, StringComparison.Ordinal);
        }
        catch (JsonException)
        {
            // The body is not JSON, so the answer is an ordinary 409.
            return false;
        }
    }

    private async Task<string> GetTokenAsync(CancellationToken cancellationToken)
    {
        await _tokenLock.WaitAsync(cancellationToken);
        try
        {
            if (_token is not null && _clock.GetUtcNow() < _tokenRefreshAt)
            {
                return _token;
            }

            var (token, expiresIn) = await RequestTokenAsync(cancellationToken);
            if (expiresIn > _options.TokenRefreshMargin)
            {
                _token = token;
                _tokenRefreshAt = _clock.GetUtcNow() + expiresIn.Value - _options.TokenRefreshMargin;
            }
            else
            {
                // Without a lifetime, or with one inside the margin, the token serves the one call and is not kept.
                _token = null;
            }

            return token;
        }
        finally
        {
            _tokenLock.Release();
        }
    }

    /// <summary>Forgets <paramref name="used"/>, unless a newer token has replaced it already.</summary>
    private async Task DropTokenAsync(string used, CancellationToken cancellationToken)
    {
        await _tokenLock.WaitAsync(cancellationToken);
        try
        {
            if (_token == used)
            {
                _token = null;
            }
        }
        finally
        {
            _tokenLock.Release();
        }
    }

    private async Task<(string Token, TimeSpan? ExpiresIn)> RequestTokenAsync(CancellationToken cancellationToken)
    {
        // Both are form-encoded in the Basic credentials, as RFC 6749 section 2.3.1 says.
        var credentials = Convert.ToBase64String(Encoding.UTF8.GetBytes(
            $"{WebUtility.UrlEncode(_cell.ClientId)}:{WebUtility.UrlEncode(_clientSecret)}"));
        using var request = new HttpRequestMessage(HttpMethod.Post, _tokenUri)
        {
            Content = new FormUrlEncodedContent([new("grant_type", "client_credentials")]),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Basic", credentials);
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

        HttpResponseMessage response;
        try
        {
            response = await _httpClient().SendAsync(request, cancellationToken);
        }
        catch (Exception exception) when (exception is HttpRequestException or TaskCanceledException && !cancellationToken.IsCancellationRequested)
        {
            throw new CellCallException($"The token request for the cell '{CellId}' failed: {exception.GetType().FullName}.", null, exception);
        }

        using (response)
        {
            var status = (int)response.StatusCode;
            if (!response.IsSuccessStatusCode)
            {
                throw new CellCallException($"The token request for the cell '{CellId}' answered with the status {status.ToString(CultureInfo.InvariantCulture)}.", status);
            }

            try
            {
                using var document = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);
                var root = document.RootElement;
                if (root.ValueKind == JsonValueKind.Object
                    && root.TryGetProperty("access_token", out var token)
                    && token.ValueKind == JsonValueKind.String
                    && token.GetString() is { Length: > 0 } text)
                {
                    TimeSpan? expiresIn = root.TryGetProperty("expires_in", out var seconds)
                        && seconds.ValueKind == JsonValueKind.Number
                        && seconds.TryGetDouble(out var value)
                        && value is > 0 and < 10_000_000_000
                            ? TimeSpan.FromSeconds(value)
                            : null;
                    return (text, expiresIn);
                }
            }
            catch (JsonException)
            {
                // The body is not JSON, which the fixed text below says without quoting it.
            }

            throw new CellCallException($"The token request for the cell '{CellId}' answered with a body that holds no access token.", status);
        }
    }

    private static Uri HttpsUri(string? value) =>
        Uri.TryCreate(value, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps
            ? uri
            : throw new ArgumentException("A cell address must be an absolute https URL.", nameof(value));
}
