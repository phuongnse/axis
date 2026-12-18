using Axis.Configuration.Model;

namespace Axis.Processes.Instances;

/// <summary>
/// Decides a task for several people by its rule of completion, see <c>docs/reference/processes.md#steps</c>.
/// Every rule is a threshold of matching answers: <c>any</c> needs 1, <c>all</c> needs every person,
/// <c>majority</c> needs more than half of them and <c>count</c> needs its count.
/// </summary>
public static class TaskGroupRule
{
    /// <summary>
    /// The outcome that decides the group, or null while an answer still to come can change it. An outcome whose answers
    /// reach the threshold wins, and when more than one reaches it, the latest answer's outcome wins. When no outcome can
    /// reach the threshold with the open tasks left, the result is <see cref="TaskCompletionModel.Otherwise"/>.
    /// </summary>
    /// <param name="completion">The step's rule of completion.</param>
    /// <param name="answers">The outcomes of the group's completed tasks, with the latest answer last.</param>
    /// <param name="open">The number of the group's open tasks.</param>
    /// <exception cref="InvalidOperationException">The rule is not one of <see cref="TaskCompletionRules"/>.</exception>
    public static string? Decide(TaskCompletionModel completion, IReadOnlyList<string> answers, int open)
    {
        ArgumentNullException.ThrowIfNull(completion);
        ArgumentNullException.ThrowIfNull(answers);

        var size = answers.Count + open;
        var threshold = completion.Rule switch
        {
            TaskCompletionRules.Any => 1,
            TaskCompletionRules.All => size,
            TaskCompletionRules.Majority => (size / 2) + 1,
            TaskCompletionRules.Count => completion.Count
                ?? throw new InvalidOperationException("The rule 'count' has no count."),
            _ => throw new InvalidOperationException($"The rule '{completion.Rule}' is not a rule of completion."),
        };

        var tally = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var answer in answers)
        {
            tally[answer] = tally.GetValueOrDefault(answer) + 1;
        }

        if (answers.Count > 0 && tally[answers[^1]] >= threshold)
        {
            return answers[^1];
        }

        foreach (var answer in answers)
        {
            if (tally[answer] >= threshold)
            {
                return answer;
            }
        }

        // No outcome has reached the threshold. Every answer still to come can add to one outcome, so an outcome stays
        // possible while its tally plus the open tasks reaches the threshold. With nothing answered, any outcome may still win.
        if (answers.Count == 0 ? open < threshold : tally.Values.All(count => count + open < threshold))
        {
            return completion.Otherwise;
        }

        return null;
    }
}
