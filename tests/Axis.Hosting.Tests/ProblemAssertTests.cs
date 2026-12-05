using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Axis.Hosting.Problems;

namespace Axis.Hosting.Tests;

/// <summary>
/// The shared assertion of a problem answer, see <see cref="ProblemAssert"/> and docs/testing.md#rules-for-tests. A failure must
/// print the whole body, so each failing case checks that the body text is in the message.
/// </summary>
public sealed class ProblemAssertTests
{
    [Fact]
    public async Task A_matching_answer_passes_and_returns_the_parsed_body()
    {
        using var response = Answer(HttpStatusCode.BadRequest, Body(ProblemTypes.InvalidRequest));

        using var problem = await ProblemAssert.HasTypeAsync(response, ProblemTypes.InvalidRequest, TestContext.Current.CancellationToken);

        Assert.Equal("No grant.", problem.RootElement.GetProperty("errors").GetProperty("/name")[0].GetString());
    }

    [Fact]
    public async Task A_wrong_status_fails_and_prints_the_body()
    {
        var body = Body(ProblemTypes.InvalidRequest);
        using var response = Answer(HttpStatusCode.InternalServerError, body);

        var failure = await FailureAsync(response, ProblemTypes.InvalidRequest);

        Assert.Contains(body, failure.Message);
        Assert.Contains("actual status 500", failure.Message);
    }

    [Fact]
    public async Task A_wrong_type_fails_and_prints_the_body()
    {
        var body = Body(ProblemTypes.StateConflict);
        using var response = Answer(HttpStatusCode.BadRequest, body);

        var failure = await FailureAsync(response, ProblemTypes.InvalidRequest);

        Assert.Contains(body, failure.Message);
        Assert.Contains(ProblemTypes.StateConflict.TypeUri, failure.Message);
        Assert.Contains(ProblemTypes.InvalidRequest.TypeUri, failure.Message);
    }

    [Fact]
    public async Task A_non_problem_media_type_fails_and_prints_the_body()
    {
        const string body = "Not a problem.";
        using var response = Answer(HttpStatusCode.BadRequest, body, mediaType: "text/plain");

        var failure = await FailureAsync(response, ProblemTypes.InvalidRequest);

        Assert.Contains(body, failure.Message);
        Assert.Contains("media type text/plain", failure.Message);
    }

    private static async Task<Xunit.Sdk.FailException> FailureAsync(HttpResponseMessage response, ProblemType type) =>
        await Assert.ThrowsAsync<Xunit.Sdk.FailException>(() => ProblemAssert.HasTypeAsync(response, type, TestContext.Current.CancellationToken));

    private static HttpResponseMessage Answer(HttpStatusCode status, string body, string mediaType = "application/problem+json") =>
        new(status) { Content = new StringContent(body, Encoding.UTF8, mediaType) };

    private static string Body(ProblemType type) => new JsonObject
    {
        ["type"] = type.TypeUri,
        ["title"] = "A title.",
        ["status"] = type.Status,
        ["errors"] = new JsonObject { ["/name"] = new JsonArray("No grant.") },
    }.ToJsonString();
}
