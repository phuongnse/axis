using System.Diagnostics;
using System.Text.Json;
using Axis.Hosting.Problems;

namespace Axis.Hosting.Tests;

/// <summary>
/// Checks a problem details answer by its status, its media type and its <c>type</c>, not by its title, as D176 agrees, see
/// docs/testing.md#rules-for-tests. A failure prints the whole body, so the cause shows in the test output.
/// </summary>
internal static class ProblemAssert
{
    private const string MediaType = "application/problem+json";

    /// <summary>
    /// Asserts that <paramref name="response"/> answers <paramref name="type"/>: its status is <c>type.Status</c>, its media type is
    /// <c>application/problem+json</c> and its <c>type</c> is <c>type.TypeUri</c>. Returns the parsed body, which the caller
    /// disposes, so it can check <c>errors</c> or extensions.
    /// </summary>
    public static async Task<JsonDocument> HasTypeAsync(HttpResponseMessage response, ProblemType type, CancellationToken cancellationToken = default)
    {
        var body = await response.Content.ReadAsStringAsync(cancellationToken);
        var mediaType = response.Content.Headers.ContentType?.MediaType;
        var document = TryParse(body);
        var actualType = TypeOf(document);

        if (document is not null
            && (int)response.StatusCode == type.Status
            && mediaType == MediaType
            && actualType == type.TypeUri)
        {
            return document;
        }

        document?.Dispose();
        Assert.Fail(
            $"Expected a problem with status {type.Status}, media type {MediaType} and type {type.TypeUri}, " +
            $"actual status {(int)response.StatusCode}, media type {mediaType ?? "null"} and type {actualType ?? "null"}.\n" +
            $"Body:\n{body}");
        throw new UnreachableException();
    }

    private static JsonDocument? TryParse(string body)
    {
        try
        {
            return JsonDocument.Parse(body);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static string? TypeOf(JsonDocument? document)
    {
        if (document is null || document.RootElement.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        return document.RootElement.TryGetProperty("type", out var type) && type.ValueKind == JsonValueKind.String
            ? type.GetString()
            : null;
    }
}
