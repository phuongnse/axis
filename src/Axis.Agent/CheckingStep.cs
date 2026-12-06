using System.Text.Json.Nodes;

namespace Axis.Agent;

/// <summary>
/// The work of the <c>checking</c> state, see <c>docs/reference/authoring-requests.md#states</c>. It makes no model call. It runs <see cref="DraftChecks"/> on the request's
/// draft, which compiles it, tests the packages it changed and runs every scenario, and stores <c>{ compile, packages, scenarios }</c> on its step. It moves the
/// request to <c>reviewing</c> when the compile, the package tests and the scenarios passed, or to <c>fixing</c> when one failed. Checks that did not finish stop the
/// request as <c>failed</c> with the outcome <c>unfinished</c>, see <c>docs/reference/authoring-requests.md#budgets</c>.
/// </summary>
internal sealed class CheckingStep(CheckingOptions options, TimeProvider time) : IAuthoringStep
{
    private readonly DraftChecks _checks = new(options, time);

    public string State => "checking";

    public string Kind => "check";

    public async Task<AuthoringStepResult> RunAsync(AuthoringStepContext context, CancellationToken cancellationToken)
    {
        var answer = await _checks.RunAsync(context, cancellationToken);
        if (answer is null)
        {
            return new AuthoringStepResult("failed", "unfinished");
        }

        return DraftChecks.Passed(answer)
            ? new AuthoringStepResult("reviewing", "passed", Checks: answer.ToJsonString())
            : new AuthoringStepResult("fixing", "failed", Checks: answer.ToJsonString());
    }
}
