using System.Text.RegularExpressions;
using Axis.Hosting.Problems;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;

namespace Axis.Hosting.Tests;

/// <summary>
/// The catalog of problem types, the builder and the <c>ProblemDetails</c> hook step, see
/// <c>docs/reference/problem-types.md</c>.
/// </summary>
public sealed partial class ProblemTypesTests
{
    private const string Rfc9110NotFound = "https://tools.ietf.org/html/rfc9110#section-15.5.5";
    private const string Rfc9110ServerError = "https://tools.ietf.org/html/rfc9110#section-15.6.1";
    private const string Rfc9110BadRequest = "https://tools.ietf.org/html/rfc9110#section-15.5.1";

    [Fact]
    public void The_reference_page_lists_the_types_of_the_code_by_name_and_status()
    {
        var page = File.ReadAllLines(Path.Combine(RepositoryRoot(), "docs", "reference", "problem-types.md"));

        var documented = page
            .Select(line => TypeRow().Match(line))
            .Where(match => match.Success)
            .Select(match => (match.Groups[1].Value, int.Parse(match.Groups[2].Value, System.Globalization.CultureInfo.InvariantCulture)))
            .ToList();

        Assert.Equal(ProblemTypes.All.Select(type => (type.Name, type.Status)).ToList(), documented);
    }

    [Fact]
    public void Type_names_are_unique_kebab_case_words_and_every_type_has_a_meaning()
    {
        Assert.Equal(ProblemTypes.All.Count, ProblemTypes.All.Select(type => type.Name).Distinct(StringComparer.Ordinal).Count());
        foreach (var type in ProblemTypes.All)
        {
            Assert.Matches("^[a-z]+(-[a-z]+)*$", type.Name);
            Assert.False(string.IsNullOrWhiteSpace(type.Meaning), type.Name);
            Assert.Equal($"{ProblemTypes.Base}#{type.Name}", type.TypeUri);
        }
    }

    [Fact]
    public void A_type_is_known_only_when_its_uri_is_in_the_catalog()
    {
        Assert.True(ProblemTypes.IsKnown(ProblemTypes.NoGrant.TypeUri));
        Assert.False(ProblemTypes.IsKnown(Rfc9110NotFound));
        Assert.False(ProblemTypes.IsKnown(null));
    }

    [Fact]
    public void A_problem_takes_its_status_and_type_from_the_problem_type()
    {
        var result = Assert.IsType<ProblemHttpResult>(ProblemAnswer.Of(
            ProblemTypes.TenantReadOnly,
            "A title.",
            new Dictionary<string, object?> { ["reason"] = "tenant-read-only" }));

        Assert.Equal(StatusCodes.Status403Forbidden, result.StatusCode);
        Assert.Equal(ProblemTypes.TenantReadOnly.TypeUri, result.ProblemDetails.Type);
        Assert.Equal("A title.", result.ProblemDetails.Title);
        Assert.Equal("tenant-read-only", result.ProblemDetails.Extensions["reason"]);
    }

    [Fact]
    public void A_validation_problem_takes_its_status_and_type_from_the_problem_type()
    {
        var errors = new Dictionary<string, string[]> { ["/name"] = ["No grant."] };

        var result = Assert.IsType<ProblemHttpResult>(ProblemAnswer.Invalid(ProblemTypes.NoGrant, "A title.", errors));

        var details = Assert.IsType<HttpValidationProblemDetails>(result.ProblemDetails);
        Assert.Equal(StatusCodes.Status403Forbidden, result.StatusCode);
        Assert.Equal(ProblemTypes.NoGrant.TypeUri, details.Type);
        Assert.Equal(["No grant."], details.Errors["/name"]);
    }

    [Fact]
    public void An_untitled_validation_problem_keeps_the_default_title_of_the_framework()
    {
        var errors = new Dictionary<string, string[]> { ["/name"] = ["Required."] };

        var result = Assert.IsType<ProblemHttpResult>(ProblemAnswer.Invalid(ProblemTypes.InvalidRequest, errors));

        var details = Assert.IsType<HttpValidationProblemDetails>(result.ProblemDetails);
        Assert.Equal(StatusCodes.Status400BadRequest, result.StatusCode);
        Assert.Equal("One or more validation errors occurred.", details.Title);
        Assert.Equal(ProblemTypes.InvalidRequest.TypeUri, details.Type);
        Assert.Equal(["Required."], details.Errors["/name"]);
    }

    [Fact]
    public void Details_for_an_exception_handler_hold_the_type_and_status()
    {
        var details = ProblemAnswer.Details(ProblemTypes.UnexpectedError, "A title.");

        Assert.Equal(ProblemTypes.UnexpectedError.TypeUri, details.Type);
        Assert.Equal(StatusCodes.Status500InternalServerError, details.Status);
        Assert.Equal("A title.", details.Title);
    }

    [Fact]
    public void The_hook_gives_a_500_unexpected_error_and_a_400_invalid_request()
    {
        Assert.Equal(ProblemTypes.UnexpectedError.TypeUri, Applied(StatusCodes.Status500InternalServerError, Rfc9110ServerError));
        Assert.Equal(ProblemTypes.UnexpectedError.TypeUri, Applied(StatusCodes.Status500InternalServerError, null));
        Assert.Equal(ProblemTypes.InvalidRequest.TypeUri, Applied(StatusCodes.Status400BadRequest, Rfc9110BadRequest));
    }

    [Fact]
    public void The_hook_takes_the_status_of_the_response_when_the_details_have_none()
    {
        var context = new ProblemDetailsContext
        {
            HttpContext = new DefaultHttpContext { Response = { StatusCode = StatusCodes.Status500InternalServerError } },
            ProblemDetails = new ProblemDetails { Type = Rfc9110ServerError },
        };

        ProblemTypeDefaults.Apply(context);

        Assert.Equal(ProblemTypes.UnexpectedError.TypeUri, context.ProblemDetails.Type);
    }

    [Fact]
    public void The_hook_keeps_a_catalog_type_and_the_type_of_another_status()
    {
        Assert.Equal(ProblemTypes.NoGrant.TypeUri, Applied(StatusCodes.Status403Forbidden, ProblemTypes.NoGrant.TypeUri));
        Assert.Equal(ProblemTypes.QueryTimeout.TypeUri, Applied(StatusCodes.Status500InternalServerError, ProblemTypes.QueryTimeout.TypeUri));
        Assert.Equal(Rfc9110NotFound, Applied(StatusCodes.Status404NotFound, Rfc9110NotFound));
    }

    private static string? Applied(int status, string? type)
    {
        var context = new ProblemDetailsContext
        {
            HttpContext = new DefaultHttpContext(),
            ProblemDetails = new ProblemDetails { Status = status, Type = type },
        };

        ProblemTypeDefaults.Apply(context);

        return context.ProblemDetails.Type;
    }

    private static string RepositoryRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "Axis.slnx")))
        {
            directory = directory.Parent;
        }

        return directory?.FullName ?? throw new InvalidOperationException("Axis.slnx was not found above the test output folder.");
    }

    [GeneratedRegex(@"^\|\s*`([a-z-]+)`\s*\|\s*(\d{3})\s*\|")]
    private static partial Regex TypeRow();
}
