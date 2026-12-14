using Axis.Tenancy;

namespace Axis.Agent;

/// <summary>
/// Builds the <see cref="AuthoringStepContext"/> of a request the host holds a claim on: the author's access token, refreshed at the tenant's realm, the draft write
/// fenced by the claim and the client of the tenant's MCP server, see <c>docs/reference/authoring-requests.md#acting-for-the-author</c> and
/// <c>docs/reference/authoring-requests.md#the-agent-host</c>. The engine turn builds the context of every action it carries out here, see <c>docs/reference/authoring-requests.md#durable-requests</c>.
/// </summary>
internal sealed class AuthoringStepContexts(
    AuthoringRequestStore store,
    AuthoringRequestTokenRefresher refresher,
    ITenantCatalog catalog,
    IHttpClientFactory httpClients,
    AiSettings settings)
{
    /// <param name="addTokens">What the context does with the tokens that a model call used.</param>
    public AuthoringStepContext Create(string tenantId, AuthoringRequestToWork request, string claimedBy, Func<long, CancellationToken, Task> addTokens)
    {
        Func<CancellationToken, Task<string>> accessToken = token => refresher.AccessTokenAsync(tenantId, request.Id, claimedBy, token);
        var mcp = new AuthorMcpClient(httpClients.CreateClient(AuthorMcpClient.HttpClientName), catalog.Find(tenantId)?.Hosts is [var host, ..] ? host : null, accessToken);
        return new AuthoringStepContext(
            tenantId,
            request,
            addTokens,
            accessToken,
            (draft, token) => store.SetDraftAsync(tenantId, request.Id, claimedBy, draft, token),
            token => store.FindDraftAsync(tenantId, request.Id, claimedBy, token),
            mcp,
            settings.RequestTokenBudget);
    }

    /// <summary>The context of an engine action, which makes no model call, so a step that adds tokens fails.</summary>
    public AuthoringStepContext ForAction(string tenantId, AuthoringRequestToWork request, string claimedBy) =>
        Create(tenantId, request, claimedBy, (_, _) => throw new InvalidOperationException("An engine action makes no model call."));
}
