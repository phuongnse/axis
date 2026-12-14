using System.Text.Json.Nodes;

namespace Axis.Data.Engine;

/// <summary>
/// The results of the engine's change actions, which the agent host builds for a session of its own and the MCP server builds when an outside app ends its change, so the
/// engine gets one shape from both, see <c>docs/reference/authoring-request-engine.md#actions</c>. <c>implement</c> and <c>fix</c> are the <c>runAgent</c> stages that write
/// the draft, and <c>publish</c> and <c>updateChange</c> answer the change that the draft holds.
/// </summary>
public static class EngineChangeResults
{
    /// <summary>The implement stage's result for a session that ended with a text: done, with the text as its summary.</summary>
    public static JsonObject Implement(string summary) => new()
    {
        ["status"] = "done",
        ["summary"] = summary,
        ["blocker"] = "",
        ["questions"] = new JsonArray(),
        ["checks_run"] = new JsonArray(),
        ["protected"] = new JsonArray(),
        ["changes"] = new JsonArray(),
        ["testing"] = "",
        ["outside_plan"] = new JsonArray(),
        ["reviewer_notes"] = new JsonArray(),
        ["no_change"] = "",
    };

    /// <summary>The fix stage's result for a session that ended with a text: done, with the text as its summary.</summary>
    public static JsonObject Fix(string summary) => new()
    {
        ["status"] = "done",
        ["summary"] = summary,
        ["blocker"] = "",
        ["questions"] = new JsonArray(),
        ["checks_run"] = new JsonArray(),
        ["protected"] = new JsonArray(),
        ["cause"] = "",
        ["cause_outside"] = false,
        ["open_conflicts"] = new JsonArray(),
    };

    /// <summary>
    /// The result of a <c>publish</c> or <c>updateChange</c> for the draft <paramref name="draft"/>: the change, whose version is the draft's tip <paramref name="version"/>, and the
    /// observation of it, with no refusal.
    /// </summary>
    public static JsonObject DraftChange(Guid draft, string version)
    {
        ArgumentException.ThrowIfNullOrEmpty(version);

        return new JsonObject
        {
            ["change"] = new JsonObject { ["id"] = draft.ToString("D"), ["version"] = version },
            ["observed"] = new JsonObject
            {
                ["changeId"] = draft.ToString("D"),
                ["conflicts"] = false,
                ["empty"] = false,
                ["merged"] = false,
                ["version"] = version,
            },
            ["refused"] = null,
        };
    }

    /// <summary>
    /// The result of a <c>runAgent</c> session that spent nothing and ended done: the <paramref name="output"/> of its stage, the draft's tip <paramref name="changeVersion"/> and the
    /// action's <paramref name="session"/>. An outside app's work is such a session, because the app runs on its own account, see <c>docs/reference/mcp-server.md#tools</c>.
    /// </summary>
    public static JsonObject RunAgentDone(JsonObject output, string changeVersion, string? session)
    {
        ArgumentNullException.ThrowIfNull(output);
        ArgumentException.ThrowIfNullOrEmpty(changeVersion);

        return new JsonObject
        {
            ["output"] = output,
            ["tokens"] = new JsonObject { ["input"] = 0, ["cached"] = 0, ["output"] = 0 },
            ["seconds"] = 0,
            ["changeVersion"] = changeVersion,
            ["session"] = session,
            ["limit"] = null,
            ["transient"] = false,
            ["timedOut"] = false,
            ["noResult"] = false,
            ["error"] = null,
        };
    }
}
