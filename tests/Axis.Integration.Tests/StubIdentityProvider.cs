using System.Net;
using System.Text;

namespace Axis.Integration.Tests;

/// <summary>
/// Answers the calls that <c>TenantRealm</c> and <c>RealmSync</c> make to the identity provider with success, so a test that only
/// needs a tenant, or that activates a release in one, does not create or change a realm in the shared Keycloak. It reports
/// no provider, no mapper and no user, creates every client the sync asks for and serves one discovery document for every issuer.
/// It records the path of every request.
/// </summary>
internal sealed class StubIdentityProvider : HttpMessageHandler
{
    private readonly List<string> _paths = [];

    /// <summary>The path and query of every request, in order.</summary>
    public IReadOnlyList<string> Paths
    {
        get
        {
            lock (_paths)
            {
                return [.. _paths];
            }
        }
    }

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var uri = request.RequestUri!;
        lock (_paths)
        {
            _paths.Add(uri.PathAndQuery);
        }

        if (request.Method == HttpMethod.Get)
        {
            return Task.FromResult(Json(Body(uri)));
        }

        // RealmSync reads the uuid of a created client from the Location header.
        if (request.Method == HttpMethod.Post
            && (uri.AbsolutePath.EndsWith("/clients", StringComparison.Ordinal) || uri.AbsolutePath.EndsWith("/client-scopes", StringComparison.Ordinal)))
        {
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.Created) { Headers = { Location = new Uri($"{uri.AbsoluteUri}/{Guid.NewGuid()}") } });
        }

        if (uri.AbsolutePath.EndsWith("/openid-connect/token", StringComparison.Ordinal))
        {
            return Task.FromResult(Json("""{"access_token":"stub"}"""));
        }

        return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NoContent));
    }

    private static string Body(Uri uri)
    {
        // Keycloak 26.8.2 has the built-in scope that TenantRealm gives its service clients, and no other scope exists in the stub.
        if (uri.AbsolutePath.EndsWith("/client-scopes", StringComparison.Ordinal))
        {
            return """[{"id":"kc-admin-api","name":"kc-admin-api"}]""";
        }

        if (uri.AbsolutePath.EndsWith("/users", StringComparison.Ordinal)
            || uri.AbsolutePath.EndsWith("/protocol-mappers/models", StringComparison.Ordinal)
            || uri.AbsolutePath.EndsWith("/identity-provider/instances", StringComparison.Ordinal)
            || uri.AbsolutePath.EndsWith("/default-optional-client-scopes", StringComparison.Ordinal)
            || uri.AbsolutePath.EndsWith("/default-default-client-scopes", StringComparison.Ordinal)
            || uri.AbsolutePath.EndsWith("/optional-client-scopes", StringComparison.Ordinal)
            || uri.AbsolutePath.EndsWith("/components", StringComparison.Ordinal)
            || uri.AbsolutePath.EndsWith("/mappers", StringComparison.Ordinal))
        {
            return "[]";
        }

        if (uri.AbsolutePath.EndsWith("/client-policies/profiles", StringComparison.Ordinal))
        {
            return """{"profiles":[]}""";
        }

        if (uri.AbsolutePath.EndsWith("/client-policies/policies", StringComparison.Ordinal))
        {
            return """{"policies":[]}""";
        }

        if (uri.AbsolutePath.EndsWith("/.well-known/openid-configuration", StringComparison.Ordinal))
        {
            return """
                {"issuer":"https://issuer.example","authorization_endpoint":"https://issuer.example/authorize",
                "token_endpoint":"https://issuer.example/token","jwks_uri":"https://issuer.example/jwks"}
                """;
        }

        if (uri.AbsolutePath.EndsWith("/clients", StringComparison.Ordinal))
        {
            var clientId = Uri.UnescapeDataString(uri.Query.Replace("?clientId=", "", StringComparison.Ordinal));
            return $$"""[{"id":"{{clientId}}","clientId":"{{clientId}}"}]""";
        }

        if (uri.AbsolutePath.EndsWith("/authentication/flows/browser/executions", StringComparison.Ordinal))
        {
            return """
                [{"id":"f","authenticationFlow":true,"level":1,"index":1,"requirement":"CONDITIONAL"},
                {"id":"o","providerId":"auth-otp-form","level":2,"index":1,"requirement":"ALTERNATIVE"}]
                """;
        }

        if (uri.AbsolutePath.EndsWith("/authentication/flows", StringComparison.Ordinal))
        {
            return """[{"alias":"axis first login"}]""";
        }

        if (uri.AbsolutePath.EndsWith("/authentication/flows/axis%20first%20login/executions", StringComparison.Ordinal))
        {
            return """[{"id":"d","providerId":"deny-access-authenticator","requirement":"DISABLED","authenticationConfig":"dc"},{"id":"c","providerId":"idp-create-user-if-unique","requirement":"REQUIRED"}]""";
        }

        return uri.AbsolutePath.EndsWith("/service-account-user", StringComparison.Ordinal)
            ? """{"id":"u"}"""
            : """{"name":"r","id":"r"}""";
    }

    private static HttpResponseMessage Json(string body) =>
        new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
}
