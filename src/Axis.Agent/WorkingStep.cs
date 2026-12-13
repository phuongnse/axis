namespace Axis.Agent;

/// <summary>
/// What the engine's <c>work</c> session gets, see <c>docs/reference/model-bindings.md#the-runner</c> and <c>docs/reference/authoring-requests.md#states</c>. It holds the first message
/// of a session that has no engine <c>prompt</c> text: the request, the approved plan and the comments of every change request, oldest first. The tools and the system text are
/// <see cref="DraftWork"/>'s, and the draft is <see cref="RequestDraft"/>'s.
/// </summary>
internal static class WorkingStep
{
    internal static string FirstMessage(AuthoringRequestToWork request)
    {
        var message = "The request:\n" + request.Text + "\n\nThe approved plan:\n" + (request.Plan ?? "");
        if (request.ChangeRequests is not { Count: > 0 } comments)
        {
            return message;
        }

        foreach (var comment in comments)
        {
            message += "\n\nThe person asked for changes to the draft:\n" + comment;
        }

        return message + "\n\nChange the draft as these comments ask.";
    }
}
