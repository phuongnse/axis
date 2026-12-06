using Axis.Configuration.Diagnostics;

namespace Axis.Agent;

/// <summary>
/// The work of the <c>ready</c> state for a request that asked for auto-accept, see <c>docs/reference/authoring-requests.md#accepting</c>. It makes no model call.
/// It runs <see cref="DraftAccept"/> on the request's draft. A refusal of the tool leaves the request <c>ready</c> with the outcome <c>refused</c>. A success moves it to
/// <c>accepted</c> with the outcome <c>accepted</c>. A failure with the <see cref="DiagnosticCodes.AcceptConflict"/> diagnostic moves it to <c>working</c> with the outcome
/// <c>conflict</c> and clears its draft, so the working step makes the change again on a new draft of the folder as it is now. Any other failure stops the request as
/// <c>failed</c> with the outcome <c>notAccepted</c> and keeps its draft, see <c>docs/reference/authoring-requests.md#budgets</c>.
/// </summary>
internal sealed class AcceptingStep(CheckingOptions options, TimeProvider time) : IAuthoringStep
{
    private readonly DraftAccept _accept = new(options, time);

    public string State => "ready";

    public string Kind => "accept";

    public async Task<AuthoringStepResult> RunAsync(AuthoringStepContext context, CancellationToken cancellationToken) =>
        await _accept.RunAsync(context, cancellationToken) switch
        {
            DraftAcceptOutcome.Accepted => new AuthoringStepResult("accepted", "accepted"),
            DraftAcceptOutcome.Refused => new AuthoringStepResult("ready", "refused"),
            DraftAcceptOutcome.Conflict => new AuthoringStepResult("working", "conflict", DropDraft: true),
            _ => new AuthoringStepResult("failed", "notAccepted"),
        };
}
