using System.Net;
using System.Text.Json;
using Axis.Hosting.Problems;
using Axis.Server.Tests;
using static Axis.Integration.Tests.TaskApiFixture;

namespace Axis.Integration.Tests;

/// <summary>
/// The operator console's route for the texts of one stored release, which its instance page reads the labels
/// of the instance's release from, see docs/reference/operator-console.md#api. It has its own fixture, because a
/// test activates a reworded release.
/// </summary>
public sealed class ConsoleReleaseTextsTests(TaskApiFixture fixture) : IClassFixture<TaskApiFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    private static string TextsPath(string releaseId, string locale) => $"/api/console/releases/{releaseId}/texts/{locale}";

    [Fact]
    public async Task The_operator_reads_the_texts_of_a_release_that_is_no_longer_active()
    {
        var first = fixture.ReleaseId(TenantA);
        var second = await fixture.ActivateEditedAsync(TenantA, (path, content) =>
            path == Path.Combine("texts", "en.json")
                ? content.Replace("Approve the request", "Approve this request", StringComparison.Ordinal)
                : content);
        Assert.NotEqual(first, second);

        using var old = await GetAsync("pia", TextsPath(first.ToString("D"), "en"));
        Assert.Equal(HttpStatusCode.OK, old.StatusCode);
        using var oldBody = JsonDocument.Parse(await old.Content.ReadAsStringAsync(CancellationToken));
        Assert.Equal("en", oldBody.RootElement.GetProperty("locale").GetString());
        Assert.Equal("Approve the request", oldBody.RootElement.GetProperty("texts").GetProperty("request.approve").GetString());

        using var active = await GetAsync("pia", TextsPath(second.ToString("D"), "en"));
        Assert.Equal(HttpStatusCode.OK, active.StatusCode);
        using var activeBody = JsonDocument.Parse(await active.Content.ReadAsStringAsync(CancellationToken));
        Assert.Equal("Approve this request", activeBody.RootElement.GetProperty("texts").GetProperty("request.approve").GetString());
    }

    [Fact]
    public async Task A_user_without_the_operator_role_gets_a_403_and_a_signed_out_client_a_401()
    {
        var path = TextsPath(fixture.ReleaseId(TenantA).ToString("D"), "en");

        using var forbidden = await GetAsync("otto", path);
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);

        using var client = fixture.CreateClient();
        using var request = RecordApiFixture.Request(path, Host(TenantA));
        using var signedOut = await client.SendAsync(request, CancellationToken);
        Assert.Equal(HttpStatusCode.Unauthorized, signedOut.StatusCode);
    }

    [Theory]
    [InlineData("malformed")]
    [InlineData("unknown")]
    [InlineData("other tenant")]
    [InlineData("locale")]
    public async Task A_malformed_id_an_unknown_id_another_tenants_release_and_a_locale_without_texts_are_a_404(string kind)
    {
        var path = kind switch
        {
            "malformed" => TextsPath("not-a-uuid", "en"),
            "unknown" => TextsPath(Guid.NewGuid().ToString("D"), "en"),
            "other tenant" => TextsPath(fixture.ReleaseId(TenantB).ToString("D"), "en"),
            _ => TextsPath(fixture.ReleaseId(TenantA).ToString("D"), "vi"),
        };

        using var response = await GetAsync("pia", path);

        using var _ = await RecordApiFixture.ReadProblemAsync(response, ProblemTypes.NotFound);
    }

    private async Task<HttpResponseMessage> GetAsync(string user, string path)
    {
        using var client = fixture.CreateClient().SignedInAs(user);
        using var request = RecordApiFixture.Request(path, Host(TenantA));
        return await client.SendAsync(request, CancellationToken);
    }
}
