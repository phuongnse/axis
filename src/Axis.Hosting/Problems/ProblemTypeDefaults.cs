using Microsoft.AspNetCore.Http;

namespace Axis.Hosting.Problems;

/// <summary>
/// The <c>ProblemDetails</c> hook step that gives an answer without a catalog type its default, see
/// <c>docs/reference/problem-types.md#defaults</c>.
/// </summary>
public static class ProblemTypeDefaults
{
    /// <summary>
    /// Gives a <c>500</c> the type <c>unexpected-error</c> and a <c>400</c> the type <c>invalid-request</c> when its type is not in
    /// <see cref="ProblemTypes.All"/>. The framework's writer fills an RFC 9110 type before the hook runs, so the check is
    /// against the catalog and not against null. An answer of another status keeps its type.
    /// </summary>
    public static void Apply(ProblemDetailsContext context)
    {
        var details = context.ProblemDetails;
        if (ProblemTypes.IsKnown(details.Type))
        {
            return;
        }

        var status = details.Status ?? context.HttpContext.Response.StatusCode;
        if (status == ProblemTypes.UnexpectedError.Status)
        {
            details.Type = ProblemTypes.UnexpectedError.TypeUri;
        }
        else if (status == ProblemTypes.InvalidRequest.Status)
        {
            details.Type = ProblemTypes.InvalidRequest.TypeUri;
        }
    }
}
