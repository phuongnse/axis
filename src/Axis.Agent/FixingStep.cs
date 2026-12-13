using System.Text;
using System.Text.Json.Nodes;
using Axis.Agent.Models;

namespace Axis.Agent;

/// <summary>
/// What the engine's <c>fix</c> session gets, see <c>docs/reference/model-bindings.md#the-runner</c> and <c>docs/reference/authoring-requests.md#states</c>. It works on the draft that the
/// work session stored, with the tools and the system text of <see cref="DraftWork"/>, and never makes a draft. It holds the first message of a session that has no engine <c>prompt</c>
/// text: the request, the approved plan, what failed in the latest check and the findings of the review after it. The runner puts the failures that the engine's <c>diagnose</c> names before the prompt.
/// </summary>
internal static class FixingStep
{
    /// <summary>The model's first message: the request, the plan, the failures of the latest check, and the findings of the review after it.</summary>
    internal static string FirstMessage(AuthoringRequestToWork request)
    {
        var message = new StringBuilder()
            .Append("The request:\n").Append(request.Text)
            .Append("\n\nThe approved plan:\n").Append(request.Plan ?? "")
            .Append("\n\nWhat failed in the last check:\n").Append(Failures(request.LatestChecks));
        if (request.LatestFindings is not null)
        {
            message.Append("\n\nThe review findings:\n").Append(request.LatestFindings);
        }

        return message.Append("\n\nFix every failure and every finding in the draft.").ToString();
    }

    // The compile diagnostics when the compile failed, the package tests that did not pass and the scenario items that did not pass, as the checks stored them.
    internal static string Failures(string? checks)
    {
        var failures = FailureTexts(checks);
        return failures.Count == 0 ? "none" : string.Join("\n", failures.Select(failure => failure.Text));
    }

    // The same failures, each with the check it belongs to: compile, packages or scenarios.
    internal static IReadOnlyList<(string Check, string Text)> FailureTexts(string? checks)
    {
        if (checks is null || JsonNode.Parse(checks) is not JsonObject root)
        {
            return [];
        }

        var failures = new List<(string, string)>();
        if (root["compile"] is JsonObject compile && compile["outcome"]?.GetValue<string>() == "failed" && compile["diagnostics"] is JsonArray diagnostics)
        {
            failures.Add(("compile", "Compile diagnostics: " + diagnostics.ToJsonString()));
        }

        if (root["packages"] is JsonObject packages && packages["outcome"]?.GetValue<string>() == "failed" && packages["items"] is JsonArray tested)
        {
            var failed = new JsonArray();
            foreach (var item in tested.OfType<JsonObject>().Where(item => item["status"]?.GetValue<string>() != "succeeded"))
            {
                var tests = (item["tests"] as JsonArray ?? []).Where(test => test?["outcome"]?.GetValue<string>() != "passed").Select(test => test!.DeepClone());
                failed.Add(new JsonObject
                {
                    ["package"] = item["package"]?.DeepClone(),
                    ["diagnostics"] = item["diagnostics"]?.DeepClone() ?? new JsonArray(),
                    ["tests"] = new JsonArray(tests.ToArray()),
                });
            }

            failures.Add(("packages", "Package tests that did not pass: " + failed.ToJsonString()));
        }

        if (root["scenarios"]?["items"] is JsonArray items)
        {
            var failed = items.Where(item => item?["outcome"]?.GetValue<string>() != "passed").ToArray();
            if (failed.Length > 0)
            {
                failures.Add(("scenarios", "Scenarios that did not pass: " + new JsonArray(failed.Select(item => item!.DeepClone()).ToArray()).ToJsonString()));
            }
        }

        return failures;
    }
}
