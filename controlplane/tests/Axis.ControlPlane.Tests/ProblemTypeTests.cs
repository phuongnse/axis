using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Axis.Hosting.Problems;

namespace Axis.ControlPlane.Tests;

/// <summary>The control plane's problem answers carry a type of the catalog, see <c>docs/reference/problem-types.md#defaults</c>.</summary>
public sealed class ProblemTypeTests
{
    [Fact]
    public async Task A_sign_up_without_the_challenge_key_answers_503_with_the_not_configured_type()
    {
        using var factory = ControlPlaneFactory.Create();
        using var client = factory.CreateClient();

        var response = await client.PostAsJsonAsync("/api/sign-up", new { fullName = "An" }, TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal(ProblemTypes.NotConfigured.TypeUri, await TypeOfAsync(response));
    }

    [Fact]
    public async Task A_request_that_fails_on_the_unreachable_database_answers_500_with_the_unexpected_error_type()
    {
        using var factory = ControlPlaneFactory.Create();
        using var client = factory.CreateClient();
        var token = System.Buffers.Text.Base64Url.EncodeToString(new byte[32]);

        var response = await client.PostAsJsonAsync("/api/sign-up/verification", new { token }, TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.InternalServerError, response.StatusCode);
        Assert.Equal(ProblemTypes.UnexpectedError.TypeUri, await TypeOfAsync(response));
        Assert.DoesNotContain("Exception", await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken), StringComparison.Ordinal);
    }

    private static async Task<string?> TypeOfAsync(HttpResponseMessage response)
    {
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        return body.RootElement.GetProperty("type").GetString();
    }
}
