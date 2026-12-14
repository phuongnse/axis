namespace Axis.Agent;

/// <summary>
/// What an action of the engine turn knows about the request it works on, how it reports the tokens a model call used, how it gets the author's access token,
/// see <c>docs/reference/authoring-requests.md#acting-for-the-author</c>, and its client of the tenant's MCP server.
/// </summary>
public sealed class AuthoringStepContext
{
    private readonly Func<long, CancellationToken, Task> _addTokens;
    private readonly Func<CancellationToken, Task<string>> _accessToken;
    private readonly Func<Guid?, CancellationToken, Task> _setDraft;
    private readonly Func<CancellationToken, Task<Guid?>> _findDraft;
    private long _tokens;

    internal AuthoringStepContext(
        string tenantId,
        AuthoringRequestToWork request,
        Func<long, CancellationToken, Task> addTokens,
        Func<CancellationToken, Task<string>> accessToken,
        Func<Guid?, CancellationToken, Task> setDraft,
        Func<CancellationToken, Task<Guid?>> findDraft,
        AuthorMcpClient mcp,
        long tokenBudget)
    {
        TenantId = tenantId;
        Request = request;
        _addTokens = addTokens;
        _accessToken = accessToken;
        _setDraft = setDraft;
        _findDraft = findDraft;
        Mcp = mcp;
        TokenBudget = tokenBudget;
        _tokens = request.Tokens;
    }

    public string TenantId { get; }

    public AuthoringRequestToWork Request { get; }

    /// <summary>The tokens the request has used, this action included. Only the claiming host adds tokens, so the total needs no read.</summary>
    public long Tokens => Interlocked.Read(ref _tokens);

    /// <summary>The tokens the request may use, see <c>docs/reference/authoring-requests.md#budgets</c>.</summary>
    public long TokenBudget { get; }

    /// <summary>
    /// Hands the tokens of a model call to the callback the caller gave. The engine turn gives one that writes nothing, because its commit derives the request's
    /// <c>tokens</c> from the state document, see <c>docs/reference/authoring-requests.md#durable-requests</c>. The total of <see cref="Tokens"/> counts them either way,
    /// so the token budget holds, see <c>docs/reference/authoring-requests.md#budgets</c>.
    /// </summary>
    /// <exception cref="AuthoringClaimLostException">The host no longer holds the claim, or the request was dropped.</exception>
    public async Task AddTokensAsync(long tokens, CancellationToken cancellationToken)
    {
        await _addTokens(tokens, cancellationToken);
        Interlocked.Add(ref _tokens, tokens);
    }

    /// <summary>Stores the id of the request's draft on the request now, or clears it with null, so an action that runs again finds it.</summary>
    /// <exception cref="AuthoringClaimLostException">The host no longer holds the claim, or the request was dropped.</exception>
    public Task SetDraftAsync(Guid? draftId, CancellationToken cancellationToken) => _setDraft(draftId, cancellationToken);

    /// <summary>
    /// Reads the id of the request's draft from the request's row now, which a write through <c>authoringRequest</c> stores on its first call. Null while the request has no draft.
    /// </summary>
    /// <exception cref="AuthoringClaimLostException">The host no longer holds the claim, or the request was dropped.</exception>
    public Task<Guid?> FindDraftAsync(CancellationToken cancellationToken) => _findDraft(cancellationToken);

    /// <summary>
    /// Refreshes the request's token at the tenant's realm and answers a current access token of the agent host for the author. The
    /// realm's new refresh token replaces the stored one.
    /// </summary>
    /// <exception cref="AuthoringTokenEndedException">The realm refused the token, or the request keeps none, or it no longer decrypts. The engine turn then stops the request with the engine's <c>stopped</c> event, so it ends <c>failed</c>, see <c>docs/reference/authoring-requests.md#acting-for-the-author</c>.</exception>
    /// <exception cref="AuthoringClaimLostException">The host no longer holds the claim, or the request was dropped.</exception>
    public Task<string> AccessTokenAsync(CancellationToken cancellationToken) => _accessToken(cancellationToken);

    /// <summary>
    /// The client of the tenant's MCP server, which acts as the author with the same access token, see <c>docs/reference/authoring-requests.md#the-agent-host</c>.
    /// A server that refuses the author ends the request like a realm that refuses the token.
    /// </summary>
    public AuthorMcpClient Mcp { get; }
}

/// <summary>How the checks of a draft wait for their scenario run, see <c>docs/reference/authoring-requests.md#budgets</c>.</summary>
/// <param name="PollInterval">How long the checks wait before they ask for the run's status.</param>
/// <param name="MaxPolls">How many times they ask. A run that has not ended by then leaves the checks unfinished.</param>
public sealed record CheckingOptions(TimeSpan PollInterval, int MaxPolls)
{
    /// <summary>Every 2 seconds, 450 times: about 15 minutes, past the publisher's own limit of 10 minutes for a test run.</summary>
    public static CheckingOptions Default { get; } = new(TimeSpan.FromSeconds(2), 450);
}

/// <summary>How long the agent host holds a claim and how often it looks for work.</summary>
/// <param name="Lease">How long a claim lasts without a renewal. The host renews it every third of it.</param>
/// <param name="PollInterval">How often the work loop adds the served tenants to its turns.</param>
public sealed record AuthoringLoopOptions(TimeSpan Lease, TimeSpan PollInterval)
{
    /// <summary>The lease of the publisher, see <c>docs/reference/authoring-requests.md#durable-requests</c>.</summary>
    public static AuthoringLoopOptions Default { get; } = new(TimeSpan.FromMinutes(5), TimeSpan.FromSeconds(1));
}

/// <summary>A write was refused because the host no longer holds the claim: its lease went to another host, or the request was dropped.</summary>
public sealed class AuthoringClaimLostException : Exception
{
    public AuthoringClaimLostException()
        : base("The agent host no longer holds the claim on the authoring request.")
    {
    }
}

/// <summary>The author's token for the agent host has ended, so the request cannot act for the author any more.</summary>
public sealed class AuthoringTokenEndedException : Exception
{
    public AuthoringTokenEndedException()
        : base("The author's token for the agent host has ended.")
    {
    }
}

/// <summary>A model call would pass the request's token budget, so the loop made no call. The engine turn writes the step outcome <c>overBudget</c> and the request ends <c>failed</c>, see <c>docs/reference/authoring-requests.md#budgets</c>.</summary>
public sealed class AuthoringOverBudgetException : Exception
{
    public AuthoringOverBudgetException()
        : base("The authoring request would pass its token budget.")
    {
    }
}
