using Axis.Configuration.Storage;
using Axis.Data.Engine;
using Axis.Data.Storage;
using Axis.Server.Studio;
using Npgsql;

namespace Axis.Server.Mcp;

/// <summary>
/// Ends an outside app's change when its own check passes, see <c>docs/reference/mcp-server.md#tools</c> and <c>docs/reference/authoring-requests.md#states</c>. The MCP server finishes
/// the app's <c>implement</c> or <c>fix</c> session of the engine with 0 tokens, carries out the <c>publish</c> or <c>updateChange</c> that follows it, and commits the answer with a
/// <c>work</c> step, or a <c>fix</c> step in <c>fixing</c>. The request then waits in <c>checking</c> for the agent host's turns. It is best effort: a refusal, a failed engine call or a
/// moved revision stores nothing and throws nothing, so the tool's own answer is never changed, and the app's next passing check tries again.
/// </summary>
internal static partial class McpChangeEnd
{
    /// <summary>
    /// Ends the change of the caller's authoring request <paramref name="request"/> on its draft <paramref name="draft"/>, only for a request of an outside app, in <c>working</c> or <c>fixing</c>, with
    /// a state document, whose draft holds at least one change. The engine is called with no row lock held, and the commit is fenced by the document's revision, as the routes' commits are.
    /// </summary>
    public static async Task EndAsync(McpToolContext context, string folder, Guid applicationId, Guid request, string draft, CancellationToken ct)
    {
        try
        {
            await TryEndAsync(context, folder, applicationId, request, draft, ct);
        }
        catch (Exception exception) when (exception is EngineCallException or NpgsqlException or InvalidOperationException or ArgumentException or FormatException)
        {
            // The tool answers its diagnostics or its run whatever happens here, and the next passing check tries again.
            LogNotEnded(context.Loggers.CreateLogger(typeof(McpChangeEnd).FullName!), exception.GetType().Name);
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "An outside app's change could not be ended: {Type}.")]
    private static partial void LogNotEnded(ILogger logger, string type);

    private static async Task TryEndAsync(McpToolContext context, string folder, Guid applicationId, Guid request, string draft, CancellationToken ct)
    {
        var connection = await context.Database.GetConnectionAsync(ct);
        string state;
        string document;
        long revision;
        bool requestAsksAutoAccept;
        await using (var find = new NpgsqlCommand(
            """
            SELECT client, state, engine_state::text, engine_revision, auto_accept FROM axis.authoring_requests
            WHERE id = @request AND application_id = @application AND author = @author
            """,
            connection))
        {
            find.Parameters.AddWithValue("request", request);
            find.Parameters.AddWithValue("application", applicationId);
            find.Parameters.AddWithValue("author", context.Caller.Id);
            await using var reader = await find.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct)
                || reader.GetString(0) == AuthoringRequest.StudioClient
                || reader.GetString(1) is not ("working" or "fixing")
                || reader.IsDBNull(2))
            {
                return;
            }

            state = reader.GetString(1);
            document = reader.GetString(2);
            revision = reader.GetInt64(3);
            requestAsksAutoAccept = reader.GetBoolean(4);
        }

        // A draft with no change ends nothing, as the diff of the draft lists its changes.
        var (drafts, _) = McpReadTools.Drafts(context, folder);
        if (drafts is null)
        {
            return;
        }

        var diff = await drafts.DiffAsync(draft, null, ct);
        if (diff.Refusal is not null || diff.Value!.Resources.Count == 0)
        {
            return;
        }

        var services = context.Services;
        var applicationAllowsAutoAccept = await StudioSettingsEndpoints.ReadAutoAcceptAsync(connection, null, applicationId, ct);
        var next = await StudioAuthoringRequestEngine.FinishChangeAsync(
            services.GetRequiredService<EngineClient>(),
            services.GetRequiredService<EngineSettings>(),
            services.GetRequiredService<TimeProvider>(),
            request,
            document,
            Guid.Parse(draft),
            diff.Value.Tip,
            applicationAllowsAutoAccept,
            requestAsksAutoAccept,
            ct);

        await using var transaction = await connection.BeginTransactionAsync(ct);
        bool committed;
        try
        {
            committed = await AuthoringRequestEngineCommits.CommitAsync(
                connection, transaction, request, revision, next, [new EngineStepRow(state == "fixing" ? "fix" : "work")], cancellationToken: ct);
        }
        catch (ArgumentException)
        {
            // The commit throws before it writes, so an answer that cannot be stored changes nothing.
            await transaction.RollbackAsync(ct);
            return;
        }

        if (committed)
        {
            await transaction.CommitAsync(ct);
        }
        else
        {
            await transaction.RollbackAsync(ct);
        }
    }
}
