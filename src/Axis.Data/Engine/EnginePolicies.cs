using System.Text.Json.Nodes;

namespace Axis.Data.Engine;

/// <summary>
/// Axis's policies as protocol 1.1 of NexKit's engine reads them, see <c>docs/reference/authoring-request-engine.md#axiss-policies</c>.
/// A policy that the page does not name, such as <c>conflictRounds</c>, is left out and keeps the engine's default.
/// </summary>
public static class EnginePolicies
{
    /// <summary>
    /// The policies that go with each <c>step</c> of a request, see <c>docs/reference/authoring-requests.md#accepting</c>. <c>accept</c> is
    /// <c>autoWhenPassed</c> only when the application allows auto-accept and the request asked for it. The agent accepts only then, so
    /// <c>conflicts</c> is <c>redo</c>, which makes the change again on a new draft. Otherwise the author accepts, and <c>conflicts</c> is
    /// <c>person</c>. The budgets are those of <c>docs/reference/authoring-requests.md#budgets</c>, for the whole request. <c>lostWaits</c> says how often the engine starts
    /// an action again after its lease lapsed: without it, the engine fails the request at the first <c>actionLost</c>.
    /// </summary>
    /// <param name="settings">The engine settings, which give the fix rounds, the token budget and the time limit.</param>
    /// <param name="applicationAllowsAutoAccept">Whether the application's auto-accept setting is on.</param>
    /// <param name="requestAsksAutoAccept">Whether the request asked for auto-accept when it was sent.</param>
    public static JsonObject Step(EngineSettings settings, bool applicationAllowsAutoAccept, bool requestAsksAutoAccept)
    {
        ArgumentNullException.ThrowIfNull(settings);

        return Policies(settings, applicationAllowsAutoAccept && requestAsksAutoAccept);
    }

    /// <summary>
    /// The policies for events that report what the publisher did for the author's accept, see <c>docs/reference/authoring-request-engine.md#axiss-policies</c>: <c>accept</c> is
    /// <c>autoWhenPassed</c> and <c>conflicts</c> is <c>redo</c>, whatever the application and the request allow. Under <c>person</c> the engine asks for no <c>accept</c> after
    /// <c>changeApproved</c> and does not redo a conflict. The agent host's settle and Studio's retry route of a conflicted accept share this choice.
    /// </summary>
    /// <param name="settings">The engine settings, which give the fix rounds, the token budget and the time limit.</param>
    public static JsonObject AuthorAccepted(EngineSettings settings)
    {
        ArgumentNullException.ThrowIfNull(settings);

        return Policies(settings, agentAccepts: true);
    }

    private static JsonObject Policies(EngineSettings settings, bool agentAccepts)
    {
        return new JsonObject
        {
            ["planApproval"] = "person",
            ["answers"] = "never",
            ["reviewAfterFailingChecks"] = "onlyAfterPassing",
            ["accept"] = agentAccepts ? "autoWhenPassed" : "person",
            ["fixRounds"] = settings.FixRounds,
            ["budgets"] = new JsonObject
            {
                // `item` limits one request across all its stages and rounds, in whole seconds, at least 1.
                ["item"] = new JsonObject
                {
                    ["tokens"] = settings.RequestTokenBudget,
                    ["seconds"] = Math.Max(1L, (long)Math.Ceiling(settings.RequestTimeout.TotalSeconds)),
                },
            },
            ["whenRoundsRunOut"] = "failed",
            ["conflicts"] = agentAccepts ? "redo" : "person",
            ["splits"] = true,
            ["parentEnd"] = "whenPartAccepted",
            ["afterFailure"] = "person",
            ["lostWaits"] = new JsonArray(0, 30, 60),
        };
    }

    /// <summary>
    /// The policies of a <c>sweep</c>: <c>maxParallel</c> is the steps of one turn, which the agent host passes from its fair share,
    /// and <c>priority</c> is empty, because every tenant has the same share.
    /// </summary>
    /// <param name="maxParallel">The steps of one turn.</param>
    public static JsonObject Sweep(int maxParallel) => new()
    {
        ["maxParallel"] = maxParallel,
        ["priority"] = new JsonArray(),
    };
}
