using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Axis.Hosting.Problems;

/// <summary>
/// The one way to build a problem details answer. It takes the status and the <c>type</c> from the <see cref="ProblemType"/>, so a
/// kind of problem has the same type and status on every route. A lint check refuses a problem built any other way, see
/// <c>docs/reference/problem-types.md#how-the-list-stays-true</c>.
/// </summary>
public static class ProblemAnswer
{
    /// <summary>A problem details answer of <paramref name="type"/> with <paramref name="title"/>.</summary>
    public static IResult Of(ProblemType type, string title, IDictionary<string, object?>? extensions = null) =>
        Results.Problem(statusCode: type.Status, title: title, type: type.TypeUri, extensions: extensions);

    /// <summary>A problem details answer of <paramref name="type"/> with the framework's default title for its status.</summary>
    public static IResult Of(ProblemType type) =>
        Results.Problem(statusCode: type.Status, type: type.TypeUri);

    /// <summary>A validation problem details answer of <paramref name="type"/> with <paramref name="title"/> and an error list at the paths in <paramref name="errors"/>.</summary>
    public static IResult Invalid(ProblemType type, string title, IDictionary<string, string[]> errors) =>
        Results.ValidationProblem(errors, statusCode: type.Status, title: title, type: type.TypeUri);

    /// <summary>A validation problem details answer of <paramref name="type"/> with the framework's default title and an error list at the paths in <paramref name="errors"/>.</summary>
    public static IResult Invalid(ProblemType type, IDictionary<string, string[]> errors) =>
        Results.ValidationProblem(errors, statusCode: type.Status, type: type.TypeUri);

    /// <summary>The details of <paramref name="type"/> for an exception handler, which writes them through <c>IProblemDetailsService</c>.</summary>
    public static ProblemDetails Details(ProblemType type, string title) =>
        new() { Type = type.TypeUri, Status = type.Status, Title = title };
}
