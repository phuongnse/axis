using System.Text.Json.Nodes;
using Axis.Configuration.Diagnostics;

namespace Axis.Agent;

/// <summary>How a request's accept ended, see <see cref="DraftAccept"/>.</summary>
internal enum DraftAcceptOutcome
{
    /// <summary>The accept succeeded.</summary>
    Accepted,

    /// <summary>The tool refused the accept, so a person has to act.</summary>
    Refused,

    /// <summary>The accept failed with the <see cref="DiagnosticCodes.AcceptConflict"/> diagnostic.</summary>
    Conflict,

    /// <summary>The accept failed in any other way, or did not end.</summary>
    NotAccepted,
}

/// <summary>
/// The accept of a request's draft, see <c>docs/reference/authoring-requests.md#accepting</c>. It makes no model call. It asks for the accept with <c>accept_draft</c>, naming the request as <c>authoringRequest</c>,
/// which alone checks the rules of accepting, and polls the accept until it ends. A refusal of the tool is <see cref="DraftAcceptOutcome.Refused"/>. A success is
/// <see cref="DraftAcceptOutcome.Accepted"/>. A failure with the <see cref="DiagnosticCodes.AcceptConflict"/> diagnostic is <see cref="DraftAcceptOutcome.Conflict"/>.
/// Any other failure, a tool error while polling, an accept that has not ended within <see cref="CheckingOptions.MaxPolls"/> polls, a request without a draft and an
/// application the author can no longer list are <see cref="DraftAcceptOutcome.NotAccepted"/>, see <c>docs/reference/authoring-requests.md#budgets</c>. The engine's <c>accept</c> action runs it, see <c>docs/reference/authoring-request-engine.md#actions</c>.
/// </summary>
internal sealed class DraftAccept(CheckingOptions options, TimeProvider time)
{
    public async Task<DraftAcceptOutcome> RunAsync(AuthoringStepContext context, CancellationToken cancellationToken)
    {
        var application = await ModelLoop.FindApplicationNameAsync(context, cancellationToken);
        if (application is null || context.Request.DraftId is null)
        {
            return DraftAcceptOutcome.NotAccepted;
        }

        var arguments = new JsonObject { ["application"] = application, ["authoringRequest"] = context.Request.Id.ToString("D") };
        var started = await context.Mcp.CallToolAsync("accept_draft", arguments, cancellationToken);
        if (started.IsError)
        {
            return DraftAcceptOutcome.Refused;
        }

        if (started.StructuredContent?["request"] is not JsonValue request || !request.TryGetValue<string>(out var requestId))
        {
            return DraftAcceptOutcome.NotAccepted;
        }

        var accept = started.StructuredContent as JsonObject;
        var poll = (JsonObject)arguments.DeepClone();
        poll["request"] = requestId;
        for (var polls = 0; !Ended(accept) && polls < options.MaxPolls; polls++)
        {
            await Task.Delay(options.PollInterval, time, cancellationToken);
            var answer = await context.Mcp.CallToolAsync("accept_draft", (JsonObject)poll.DeepClone(), cancellationToken);
            if (answer.IsError)
            {
                return DraftAcceptOutcome.NotAccepted;
            }

            accept = answer.StructuredContent as JsonObject;
        }

        if (!Ended(accept))
        {
            return DraftAcceptOutcome.NotAccepted;
        }

        if (accept!["status"]?.GetValue<string>() == "succeeded")
        {
            return DraftAcceptOutcome.Accepted;
        }

        return accept["diagnostics"] is JsonArray diagnostics && diagnostics.OfType<JsonObject>().Any(IsConflict)
            ? DraftAcceptOutcome.Conflict
            : DraftAcceptOutcome.NotAccepted;
    }

    private static bool Ended(JsonObject? accept) => accept?["status"]?.GetValue<string>() is "succeeded" or "failed";

    private static bool IsConflict(JsonObject diagnostic) =>
        diagnostic["code"] is JsonValue code && code.TryGetValue<string>(out var text) && text == DiagnosticCodes.AcceptConflict;
}
