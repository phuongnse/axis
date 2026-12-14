using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Configuration.Compilation;
using Axis.Data.Audit;
using Axis.Server.Studio;
using Axis.Studio;
using Json.Pointer;
using Npgsql;

namespace Axis.Server.Mcp;

/// <summary>
/// The tools of the MCP server that change a draft, <c>write_resource</c>, <c>delete_resource</c> and <c>write_layer</c>, and
/// <c>check_expression</c>, <c>validate_draft</c> and <c>diff_draft</c>, which change no draft and record no audit record, see
/// <c>docs/reference/mcp-server.md#tools</c>. A passing <c>validate_draft</c> and a <c>run_scenarios</c> read-back of a succeeded run also end an outside app's change, see
/// <see cref="McpChangeEnd"/>, and answer as they did before. They change only the draft of the
/// calling person through <see cref="StudioDrafts"/> and answer what the authoring API's matching route answers, or an error text
/// that is a problem title of the authoring API or a fixed one, never text from the request or a path. A draft that is not the
/// person's, or does not exist, answers the draft routes' title and changes nothing. Each successful write call appends one
/// <c>mcp.toolCalled</c> audit record that holds ids only, see <c>docs/reference/audit-records-and-sequence-counters.md#audit-actions</c>. <c>run_scenarios</c>
/// changes no draft. It stores a <c>test</c> request of the draft's files, or reads one back, and records no audit record, as a
/// <c>test</c> records none, see <c>docs/reference/authoring-publishing.md#test</c>. <c>accept_draft</c> changes no draft either. It stores an
/// <c>accept</c> publish request of the draft, only under the rules of <c>docs/reference/authoring-requests.md#accepting</c>, and
/// appends one <c>mcp.toolCalled</c> audit record only when it queues an accept. Each <c>write_resource</c>, <c>delete_resource</c> and
/// <c>write_layer</c> call also stores a finished <c>write</c> step on the person's authoring request that the call names, see
/// <c>docs/reference/authoring-requests.md#states</c>. Every call names its authoring request and works on the request's draft, which
/// its first write makes, see <see cref="ResolveRequestAsync"/>.
/// </summary>
internal static class McpWriteTools
{
    private const string NoHistory = "The application has no history to start a draft from.";

    /// <summary>The resource a <c>write</c> step holds: a part the call did not name is null.</summary>
    internal sealed record StepResource(string? Kind, string? Id, string? Name);

    // What a write call found out about its resource so far, for the step the call stores, whether the call is saved or refused.
    private sealed class Touched
    {
        public string? Kind { get; set; }

        public string? Id { get; set; }

        public string? Name { get; set; }

        public StepResource Resource => new(Kind, Id, Name);
    }

    // Makes the person's draft at the tip of the application's history, for the authoring request.
    private static async Task<(StudioDraft? Draft, string? Error)> MakeDraftAsync(
        McpToolContext context, string folder, Guid request, CancellationToken ct)
    {
        var caller = context.Caller;
        var drafts = StudioDrafts.For(context.Options.RevisionsPath, folder, caller.Id, caller.DisplayName, context.WriteLock);
        var revisions = StudioRevisions.For(
            context.Options.RevisionsPath, folder, caller.Id, caller.DisplayName, context.Loggers.CreateLogger<StudioRevisions>());
        if (drafts is null || revisions is null)
        {
            return (null, NoHistory);
        }

        var outcome = await drafts.CreateAsync(revisions, ct, request);
        return outcome.Refusal switch
        {
            null => (outcome.Value, null),
            StudioWriteRefusal.Unavailable => (null, StudioEndpoints.WriteLockUnavailable),
            _ => (null, NoHistory),
        };
    }

    /// <summary>What a call that names an authoring request does with it, which decides the states it may find the request in.</summary>
    internal enum RequestUse
    {
        /// <summary>A call that changes the draft. It needs <c>working</c> or <c>fixing</c> and makes the draft on the first write.</summary>
        Write,

        /// <summary>
        /// A call that reads the draft and changes nothing. It needs <c>working</c>, <c>fixing</c> or <c>checking</c>, where the agent host runs its checks,
        /// and a draft.
        /// </summary>
        Read,

        /// <summary>A call that reads back a run or an accept it started. It needs the request's draft, in any state.</summary>
        ReadBack,

        /// <summary>A call that asks for the accept. It needs <c>ready</c> and a draft.</summary>
        Accept,
    }

    private const string NoSuchRequest = "No authoring request of yours has this id.";
    private const string NotReady = "The authoring request is not ready.";

    /// <summary>
    /// Finds the draft of the person's authoring request <paramref name="authoringRequest"/> of the application for a call of the given
    /// <paramref name="use"/>, see <c>docs/reference/mcp-server.md#tools</c>. An unknown id, and a request of another author or another
    /// application, answer one fixed text and change nothing. A request that awaits its author's approval answers an <see cref="McpGate"/>
    /// to its page, except for a read back. Any other state the use does not allow, and a use that needs a draft the request lacks, answer a
    /// fixed text. The first write on a request makes the draft with the request's id in its record and stores it in <c>draft_id</c>, in
    /// the same transaction as the row lock, so two first writes make one draft. The transaction ends before this method returns.
    /// </summary>
    internal static async Task<(string? Draft, Guid? Request, McpGate? Gate, string? Error)> ResolveRequestAsync(
        McpToolContext context, string application, string authoringRequest, RequestUse use, CancellationToken ct)
    {
        var (folder, refusal) = StudioEndpoints.FindFolder(context.Options, application);
        if (folder is null)
        {
            return (null, null, null, McpReadTools.Title(refusal));
        }

        if (StudioFolder.ReadManifest(folder) is not { Id: { } applicationId })
        {
            return (null, null, null, StudioPublishEndpoints.NoManifestId);
        }

        if (!Guid.TryParseExact(authoringRequest, "D", out var id))
        {
            return (null, null, null, NoSuchRequest);
        }

        var connection = await context.Database.GetConnectionAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(ct);
        string? state = null;
        Guid? draftId = null;
        await using (var find = new NpgsqlCommand(
            """
            SELECT state, draft_id FROM axis.authoring_requests
            WHERE id = @id AND application_id = @application AND author = @author FOR UPDATE
            """,
            connection,
            transaction))
        {
            find.Parameters.AddWithValue("id", id);
            find.Parameters.AddWithValue("application", applicationId);
            find.Parameters.AddWithValue("author", context.Caller.Id);
            await using var reader = await find.ExecuteReaderAsync(ct);
            if (await reader.ReadAsync(ct))
            {
                state = reader.GetString(0);
                draftId = reader.IsDBNull(1) ? null : reader.GetGuid(1);
            }
        }

        string? refused = null;
        if (state is null)
        {
            refused = NoSuchRequest;
        }
        else if (use != RequestUse.ReadBack)
        {
            if (state == "awaitingApproval")
            {
                await transaction.RollbackAsync(ct);
                return (
                    null,
                    null,
                    new McpGate(
                        "The plan of the authoring request awaits its author's approval.",
                        McpAuthoringRequestTools.Address(context, application, id),
                        "Approve it on the request's page"),
                    null);
            }

            refused = use == RequestUse.Accept
                ? state == "ready" ? null : NotReady
                : state is "working" or "fixing" || (use == RequestUse.Read && state == "checking") ? null : "The authoring request is not in its change.";
        }

        if (refused is null && draftId is null && use != RequestUse.Write)
        {
            refused = "The authoring request has no draft yet.";
        }

        if (refused is not null)
        {
            await transaction.RollbackAsync(ct);
            return (null, null, null, refused);
        }

        if (draftId is { } stored)
        {
            await transaction.RollbackAsync(ct);
            return (stored.ToString("D"), id, null, null);
        }

        // The first write: make the request's draft and store it on the request before the lock is released.
        var (made, error) = await MakeDraftAsync(context, folder, id, ct);
        if (made is null)
        {
            await transaction.RollbackAsync(ct);
            return (null, null, null, error);
        }

        await using (var update = new NpgsqlCommand("UPDATE axis.authoring_requests SET draft_id = @draft WHERE id = @id", connection, transaction))
        {
            update.Parameters.AddWithValue("draft", Guid.ParseExact(made.Id, "D"));
            update.Parameters.AddWithValue("id", id);
            await update.ExecuteNonQueryAsync(ct);
        }

        await transaction.CommitAsync(ct);
        return (made.Id, id, null, null);
    }

    /// <summary>
    /// Creates or replaces one resource in the draft, as the create route and the draft's replace do. A resource that has
    /// diagnostics is still saved, and the answer lists the draft's diagnostics.
    /// </summary>
    public static async Task<(object? Output, string? Error)> WriteResourceAsync(
        McpToolContext context, string application, string draft, string contentJson, Guid request, CancellationToken ct)
    {
        var startedAt = DateTimeOffset.UtcNow;
        var touched = new Touched();
        var (output, error) = await WriteResourceCoreAsync(context, application, draft, contentJson, touched, ct);
        await StepAsync(context, "write_resource", request, startedAt, error is null, touched.Resource);
        return (output, error);
    }

    private static async Task<(object? Output, string? Error)> WriteResourceCoreAsync(
        McpToolContext context, string application, string draft, string contentJson, Touched touched, CancellationToken ct)
    {
        var (folder, refusal) = StudioEndpoints.FindFolder(context.Options, application);
        if (folder is null)
        {
            return (null, McpReadTools.Title(refusal));
        }

        var (drafts, error) = await McpReadTools.FindDraftAsync(context, folder, draft, ct);
        if (drafts is null)
        {
            return (null, error);
        }

        var content = JsonNode.Parse(contentJson)!.AsObject();
        touched.Id = Text(content["id"]);
        touched.Kind = Text(content["kind"]);
        touched.Name = Text(content["name"]);
        var listed = await drafts.ListAsync(draft, ct);
        if (listed.Refusal is not null)
        {
            return (null, McpReadTools.DraftError(listed.Refusal));
        }

        // A resource the draft lacks is a create: its id, kind and name get the create route's own checks.
        var current = content["id"] is JsonValue idValue
            && idValue.TryGetValue<string>(out var id)
            && StudioEndpoints.ParseResourceId(id) is { } resource
                ? listed.Value!.FirstOrDefault(file => file.Id == resource)
                : null;
        touched.Kind = current?.Kind ?? touched.Kind;
        touched.Name = current?.Name ?? touched.Name;
        if (current is null && StudioFileNames.NewFile(content, out _, out var problem) is null)
        {
            return (null, problem);
        }

        var outcome = await drafts.WriteAsync(draft, content, ct);
        switch (outcome.Refusal)
        {
            case StudioWriteRefusal.DoesNotApply:
                return (null, "The body is not a resource.");
            case StudioWriteRefusal.Exists:
                return (null, "A resource with this id or file already exists.");
            case StudioWriteRefusal.UnsafePath:
                return (null, "The file name leads outside the application folder.");
            case StudioWriteRefusal.ChangesIdOrKind:
                return (null, "A patch may not change id or kind.");
            case StudioWriteRefusal.Unavailable:
                return (null, StudioEndpoints.WriteLockUnavailable);
            case not null:
                return (null, StudioRevisionEndpoints.NoDraft);
        }

        var written = outcome.Value!;
        touched.Id = written.Id.ToString("D");
        touched.Kind = written.Kind;
        touched.Name = written.Name;
        await AuditAsync(context, folder, "write_resource", draft, written.Id);

        var (diagnostics, diagnosticsError) = await DiagnosticsAsync(context, folder, draft, ct);
        if (diagnostics is null)
        {
            return (null, diagnosticsError);
        }

        return (new StudioCreateResponse(written.Id.ToString("D"), written.Kind, written.Name ?? "", written.File, written.Version, diagnostics), null);
    }

    /// <summary>Removes one resource from the draft, as the delete route does, and answers the draft's diagnostics.</summary>
    public static async Task<(object? Output, string? Error)> DeleteResourceAsync(
        McpToolContext context, string application, string draft, string id, Guid request, CancellationToken ct)
    {
        var startedAt = DateTimeOffset.UtcNow;
        var touched = new Touched { Id = id };
        var (output, error) = await DeleteResourceCoreAsync(context, application, draft, id, touched, ct);
        await StepAsync(context, "delete_resource", request, startedAt, error is null, touched.Resource);
        return (output, error);
    }

    private static async Task<(object? Output, string? Error)> DeleteResourceCoreAsync(
        McpToolContext context, string application, string draft, string id, Touched touched, CancellationToken ct)
    {
        var (folder, refusal) = StudioEndpoints.FindFolder(context.Options, application);
        if (folder is null)
        {
            return (null, McpReadTools.Title(refusal));
        }

        var (drafts, error) = await McpReadTools.FindDraftAsync(context, folder, draft, ct);
        if (drafts is null)
        {
            return (null, error);
        }

        if (StudioEndpoints.ParseResourceId(id) is not { } resource)
        {
            return (null, StudioEndpoints.NoResource);
        }

        // The kind and the name are read before the delete removes the file. A resource the draft lacks has neither.
        var listed = await drafts.ListAsync(draft, ct);
        if (listed.Value?.FirstOrDefault(file => file.Id == resource) is { } current)
        {
            touched.Id = resource.ToString("D");
            touched.Kind = current.Kind;
            touched.Name = current.Name;
        }

        // The draft is known, so a refusal as NotFound is the resource.
        var outcome = await drafts.DeleteAsync(draft, resource, ct);
        switch (outcome.Refusal)
        {
            case StudioWriteRefusal.Unavailable:
                return (null, StudioEndpoints.WriteLockUnavailable);
            case StudioWriteRefusal.Manifest:
                return (null, "The manifest cannot be created or deleted.");
            case not null:
                return (null, StudioEndpoints.NoResource);
        }

        await AuditAsync(context, folder, "delete_resource", draft, resource);

        var (diagnostics, diagnosticsError) = await DiagnosticsAsync(context, folder, draft, ct);
        if (diagnostics is null)
        {
            return (null, diagnosticsError);
        }

        return (new StudioDeleteResponse(diagnostics), null);
    }

    /// <summary>
    /// Writes the edited module resource <paramref name="contentJson"/> as the draft's layer that holds only the difference from the
    /// module version the draft's manifest pins, through the checks of the save route, <see cref="StudioEndpoints.LayerChanges"/>.
    /// An edit with no difference removes the draft's layer and answers no file and no version.
    /// </summary>
    public static async Task<(object? Output, string? Error)> WriteLayerAsync(
        McpToolContext context, string application, string draft, string module, string id, string contentJson, Guid request, CancellationToken ct)
    {
        var startedAt = DateTimeOffset.UtcNow;
        var touched = new Touched { Id = id };
        var (output, error) = await WriteLayerCoreAsync(context, application, draft, module, id, contentJson, touched, ct);
        await StepAsync(context, "write_layer", request, startedAt, error is null, touched.Resource);
        return (output, error);
    }

    private static async Task<(object? Output, string? Error)> WriteLayerCoreAsync(
        McpToolContext context, string application, string draft, string module, string id, string contentJson, Touched touched, CancellationToken ct)
    {
        var (folder, refusal) = StudioEndpoints.FindFolder(context.Options, application);
        if (folder is null)
        {
            return (null, McpReadTools.Title(refusal));
        }

        var (files, error) = await McpReadTools.DraftFilesAsync(context, folder, draft, ct);
        if (files is null)
        {
            return (null, error);
        }

        var (found, notFound) = StudioEndpoints.FindModuleFile(
            ApplicationCompiler.CompileFiles(McpReadTools.Contents(files), context.Packages.Versions, context.Modules.Modules),
            context.Modules,
            module,
            id);
        if (found is null)
        {
            return (null, McpReadTools.Title(notFound));
        }

        touched.Id = found.Id.ToString("D");
        touched.Kind = found.Kind;
        touched.Name = found.Name;
        using var edited = JsonDocument.Parse(contentJson);
        var (changes, layerRefusal) = StudioEndpoints.LayerChanges(found, module, edited.RootElement);
        if (layerRefusal is not null)
        {
            return (null, layerRefusal);
        }

        var (drafts, draftsError) = McpReadTools.Drafts(context, folder);
        if (drafts is null)
        {
            return (null, draftsError);
        }

        var outcome = await drafts.WriteLayerAsync(draft, module, found.Name!, changes, ct);
        switch (outcome.Refusal)
        {
            case StudioWriteRefusal.Unavailable:
                return (null, StudioEndpoints.WriteLockUnavailable);
            case StudioWriteRefusal.Exists:
                return (null, "A resource with this id or file already exists.");
            case not null:
                return (null, StudioRevisionEndpoints.NoDraft);
        }

        await AuditAsync(context, folder, "write_layer", draft, found.Id);

        var (diagnostics, diagnosticsError) = await DiagnosticsAsync(context, folder, draft, ct);
        if (diagnostics is null)
        {
            return (null, diagnosticsError);
        }

        return (new StudioModuleSaveResponse(outcome.Value!.File, outcome.Value.Version, diagnostics), null);
    }

    /// <summary>
    /// Checks an expression at a path of a resource of the draft, as <c>POST .../expressions/check</c> does for the working folder,
    /// through the same <see cref="StudioExpressionEndpoints.Check"/>. Writes nothing and records no audit record.
    /// </summary>
    public static async Task<(object? Output, string? Error)> CheckExpressionAsync(
        McpToolContext context, string application, string draft, string id, string path, string expression, CancellationToken ct)
    {
        var (folder, refusal) = StudioEndpoints.FindFolder(context.Options, application);
        if (folder is null)
        {
            return (null, McpReadTools.Title(refusal));
        }

        var (files, error) = await McpReadTools.DraftFilesAsync(context, folder, draft, ct);
        if (files is null)
        {
            return (null, error);
        }

        if (StudioEndpoints.ParseResourceId(id) is not { } resource || !JsonPointer.TryParse(path, out var pointer))
        {
            return (null, StudioExpressionEndpoints.BadCheck);
        }

        var (answer, problem) = StudioExpressionEndpoints.Check(
            StudioFolder.Resources(files), McpReadTools.Contents(files), resource, path, pointer, expression, context.Packages, context.Modules);
        return problem is null ? (answer, null) : (null, problem);
    }

    /// <summary>
    /// Answers the compile diagnostics of the draft, the module contract checks included, as the diagnostics route answers them for
    /// the working folder, see <c>docs/reference/authoring.md#diagnostics</c>. Changes no draft and records no audit record. With no <c>error</c> diagnostic it also
    /// ends an outside app's change, see <see cref="McpChangeEnd"/>.
    /// </summary>
    public static async Task<(object? Output, string? Error)> ValidateDraftAsync(
        McpToolContext context, string application, string draft, Guid authoringRequest, CancellationToken ct)
    {
        var (folder, refusal) = StudioEndpoints.FindFolder(context.Options, application);
        if (folder is null)
        {
            return (null, McpReadTools.Title(refusal));
        }

        var (diagnostics, error) = await DiagnosticsAsync(context, folder, draft, ct);
        if (diagnostics is null)
        {
            return (null, error);
        }

        // A check with no error ends an outside app's change, see docs/reference/mcp-server.md#tools. The answer stays the diagnostics.
        if (!diagnostics.Any(diagnostic => diagnostic.Severity == "error") && StudioFolder.ReadManifest(folder) is { Id: { } applicationId })
        {
            await McpChangeEnd.EndAsync(context, folder, applicationId, authoringRequest, draft, ct);
        }

        return (new StudioDiagnosticsResponse(diagnostics), null);
    }

    /// <summary>
    /// Answers one page of the draft's diff through <see cref="StudioDrafts.DiffAsync"/>, with the titles of the draft diff route, see
    /// <c>docs/reference/authoring-revisions.md#draft-diff</c>. Writes nothing and records no audit record.
    /// </summary>
    public static async Task<(object? Output, string? Error)> DiffDraftAsync(
        McpToolContext context, string application, string draft, string? cursor, CancellationToken ct)
    {
        var (folder, refusal) = StudioEndpoints.FindFolder(context.Options, application);
        if (folder is null)
        {
            return (null, McpReadTools.Title(refusal));
        }

        var (drafts, error) = McpReadTools.Drafts(context, folder);
        if (drafts is null)
        {
            return (null, error);
        }

        var outcome = await drafts.DiffAsync(draft, cursor, ct);
        if (outcome.Refusal is null)
        {
            var titled = await StudioDraftDiffs.TitleAsync(drafts, draft, outcome.Value!, ct);
            return titled.Refusal switch
            {
                null => (titled.Value, null),
                StudioWriteRefusal.Unavailable => (null, StudioEndpoints.WriteLockUnavailable),
                _ => (null, StudioRevisionEndpoints.NoDraft),
            };
        }

        return outcome.Refusal switch
        {
            StudioWriteRefusal.Unavailable => (null, StudioEndpoints.WriteLockUnavailable),
            StudioWriteRefusal.DoesNotApply => (null, StudioRevisionEndpoints.ForeignCursor),
            _ => (null, StudioRevisionEndpoints.NoDraft),
        };
    }

    /// <summary>
    /// The answer of <c>run_scenarios</c>: the request's id and status, its diagnostics and its scenario results, each an
    /// empty list until the publisher has run the request.
    /// </summary>
    internal sealed record McpScenarioRun(string Request, string Status, JsonElement Diagnostics, JsonElement Scenarios);

    /// <summary>
    /// Without <paramref name="request"/>, stores a <c>test</c> publish request whose snapshot is the files of the person's draft, with
    /// the draft in <c>draft_id</c> and the scenario <paramref name="names"/> (a JSON list, none or empty for every scenario), and answers
    /// it queued. With <paramref name="request"/>, answers that request, only when it is a scenario <c>test</c> of this draft by this person, not a package test, see
    /// <c>test_package</c>. A read-back of a run that <c>succeeded</c> ends an outside app's change, see <c>docs/reference/mcp-server.md#tools</c>. The working folder plays no part. See <c>docs/reference/authoring-publishing.md#test</c>.
    /// </summary>
    public static async Task<(object? Output, string? Error)> RunScenariosAsync(
        McpToolContext context, string application, string draft, Guid authoringRequest, string? names, string? request, CancellationToken ct)
    {
        var (folder, refusal) = StudioEndpoints.FindFolder(context.Options, application);
        if (folder is null)
        {
            return (null, McpReadTools.Title(refusal));
        }

        // A draft id that passed the check is a "D" GUID.
        if (request is not null)
        {
            var (drafts, draftError) = await McpReadTools.FindDraftAsync(context, folder, draft, ct);
            return drafts is null ? (null, draftError) : await ReadRunAsync(context, folder, authoringRequest, Guid.Parse(draft), request, ct);
        }

        var (files, error) = await McpReadTools.DraftFilesAsync(context, folder, draft, ct);
        if (files is null)
        {
            return (null, error);
        }

        if (StudioFolder.ReadManifest(folder) is not { Id: { } applicationId })
        {
            return (null, StudioPublishEndpoints.NoManifestId);
        }

        var scenarioNames = names is null || JsonNode.Parse(names)!.AsArray().Count == 0 ? null : names;
        var id = Guid.CreateVersion7();
        var connection = await context.Database.GetConnectionAsync(ct);
        await StudioPublishEndpoints.InsertRequestAsync(
            connection,
            id,
            "test",
            applicationId,
            "tenant",
            StudioPublishEndpoints.SnapshotJson(StudioFolder.Snapshot(files)),
            releaseId: null,
            label: null,
            note: null,
            context.Caller.Id,
            scenarioNames,
            Guid.Parse(draft),
            folder: null,
            client: null,
            package: null,
            operation: null,
            input: null,
            ct);
        return (new McpScenarioRun(id.ToString("D"), "queued", EmptyList(), EmptyList()), null);
    }

    // Only a test of this draft by the calling person is answered. Anything else counts as unknown.
    private static async Task<(object? Output, string? Error)> ReadRunAsync(
        McpToolContext context, string folder, Guid authoringRequest, Guid draft, string request, CancellationToken ct)
    {
        if (!Guid.TryParseExact(request, "D", out var requestId)
            || StudioFolder.ReadManifest(folder) is not { Id: { } applicationId }
            || await StudioPublishEndpoints.FindRequestAsync(
                await context.Database.GetConnectionAsync(ct), applicationId, requestId, ct) is not { Kind: "test", Package: null } stored
            || stored.RequestedBy != context.Caller.Id
            || stored.DraftId != draft)
        {
            return (null, StudioPublishEndpoints.NoRequest);
        }

        // A run that succeeded ends an outside app's change, see docs/reference/mcp-server.md#tools. The answer stays the run.
        if (stored.Status == "succeeded")
        {
            await McpChangeEnd.EndAsync(context, folder, applicationId, authoringRequest, draft.ToString("D"), ct);
        }

        using var diagnostics = JsonDocument.Parse(stored.Diagnostics ?? "[]");
        using var scenarios = JsonDocument.Parse(stored.ScenarioResults ?? "[]");
        return (new McpScenarioRun(request, stored.Status, diagnostics.RootElement.Clone(), scenarios.RootElement.Clone()), null);
    }

    /// <summary>The answer of <c>accept_draft</c>: the accept's id and status and its diagnostics, an empty list until the publisher has run it.</summary>
    internal sealed record McpAccept(string Request, string Status, JsonElement Diagnostics);

    // The newest check step and the newest review step of the request both have the outcome passed, and the review comes after the check.
    private const string LastRoundPassed =
        """
        SELECT coalesce(
            (SELECT outcome = 'passed' FROM axis.authoring_request_steps WHERE request_id = @request AND kind = 'check' ORDER BY ordinal DESC LIMIT 1)
            AND (SELECT outcome = 'passed' FROM axis.authoring_request_steps WHERE request_id = @request AND kind = 'review' ORDER BY ordinal DESC LIMIT 1)
            AND (SELECT max(ordinal) FROM axis.authoring_request_steps WHERE request_id = @request AND kind = 'review')
                > (SELECT max(ordinal) FROM axis.authoring_request_steps WHERE request_id = @request AND kind = 'check'),
            false)
        """;

    // The newest review step of the request holds a blocking finding in its `open` list, see docs/reference/authoring-requests.md#accepting.
    private const string OpenBlockingFinding =
        """
        SELECT coalesce(
            (SELECT jsonb_path_exists(checks, '$.review.open[*] ? (@.severity == "blocking")')
             FROM axis.authoring_request_steps WHERE request_id = @request AND kind = 'review' ORDER BY ordinal DESC LIMIT 1),
            false)
        """;

    /// <summary>
    /// Without <paramref name="request"/>, stores an <c>accept</c> publish request of the draft with the calling client, only when the
    /// authoring request <paramref name="authoringRequest"/> the call names is the person's and <c>ready</c>, the application's auto-accept is on, that request asked for it
    /// and its last check and review passed, and the newest review holds no open blocking finding. It answers the accept already queued or running instead of storing a second one. With
    /// <paramref name="request"/>, answers that request, only when it is an <c>accept</c> of this draft by this person, and the draft need not exist any more. A refusal is a
    /// fixed text that names the rule and stores nothing. A call whose request is no longer <c>ready</c> gets a tool error. Any other refusal is
    /// an <see cref="McpGate"/> with the request's page address. See <c>docs/reference/authoring-requests.md#accepting</c> (the gate).
    /// </summary>
    public static async Task<(object? Output, string? Error)> AcceptDraftAsync(
        McpToolContext context, string application, string draft, Guid authoringRequest, string? request, CancellationToken ct)
    {
        var (folder, refusal) = StudioEndpoints.FindFolder(context.Options, application);
        if (folder is null)
        {
            return (null, McpReadTools.Title(refusal));
        }

        if (StudioFolder.ReadManifest(folder) is not { Id: { } applicationId })
        {
            return (null, StudioPublishEndpoints.NoManifestId);
        }

        var connection = await context.Database.GetConnectionAsync(ct);
        if (request is not null)
        {
            // Reading an accept needs no draft: the publisher holds the folder's write lock while it runs the accept, and a successful accept removes the draft.
            // The request's draft id is a "D" GUID.
            return await ReadAcceptAsync(context, connection, applicationId, Guid.Parse(draft), request, ct);
        }

        var (drafts, draftError) = await McpReadTools.FindDraftAsync(context, folder, draft, ct);
        if (drafts is null)
        {
            return (null, draftError);
        }

        // A draft id that passed the check is a "D" GUID.
        var draftId = Guid.Parse(draft);

        await using var transaction = await connection.BeginTransactionAsync(ct);
        var autoAcceptOfReady = await FindReadyRequestAsync(connection, transaction, applicationId, authoringRequest, context.Caller.Id, ct);
        var refused = autoAcceptOfReady is not { } autoAccept
            ? NotReady
            : !await StudioSettingsEndpoints.ReadAutoAcceptAsync(connection, transaction, applicationId, ct)
                ? "The application does not allow auto-accept."
                : !autoAccept
                    ? "The authoring request did not ask for auto-accept."
                    // The author's accept route does not refuse an open blocking finding, so the author stays the gate.
                    : await OpenBlockingFindingAsync(connection, transaction, authoringRequest, ct)
                        ? "The newest review of the authoring request has an open blocking finding."
                        : !await LastRoundPassedAsync(connection, transaction, authoringRequest, ct)
                            ? "The last check and review of the authoring request did not both pass."
                            : null;
        if (refused is not null)
        {
            await transaction.RollbackAsync(ct);
            // Only a missing request is a plain refusal. The other refusals are the gate, which sends the author to the request's page.
            return autoAcceptOfReady is null
                ? (null, refused)
                : (new McpGate(refused, McpAuthoringRequestTools.Address(context, application, authoringRequest), "Accept it on the request's page"), null);
        }

        if (await StudioAuthoringRequestEndpoints.FindPendingAcceptAsync(connection, transaction, draftId, ct) is { } pending)
        {
            await transaction.RollbackAsync(ct);
            return await ReadAcceptAsync(context, connection, applicationId, draftId, pending.ToString("D"), ct);
        }

        var id = Guid.CreateVersion7();
        await StudioPublishEndpoints.InsertRequestAsync(
            connection,
            id,
            "accept",
            applicationId,
            "tenant",
            snapshot: null,
            releaseId: null,
            label: null,
            note: null,
            context.Caller.Id,
            scenarioNames: null,
            draftId,
            folder: application,
            client: context.Caller.ClientId,
            package: null,
            operation: null,
            input: null,
            ct);
        await transaction.CommitAsync(ct);
        await AuditAsync(context, folder, "accept_draft", draft, null);
        return (new McpAccept(id.ToString("D"), "queued", EmptyList()), null);
    }

    // The request the call names: the person's own and ready, row-locked so that no second call or route moves it meanwhile. It answers
    // whether the request asked for auto-accept, or null when the request is not ready any more.
    private static async Task<bool?> FindReadyRequestAsync(
        NpgsqlConnection connection, NpgsqlTransaction transaction, Guid applicationId, Guid request, string author, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand(
            """
            SELECT auto_accept FROM axis.authoring_requests
            WHERE id = @request AND application_id = @application AND author = @author AND state = 'ready' FOR UPDATE
            """,
            connection,
            transaction);
        command.Parameters.AddWithValue("request", request);
        command.Parameters.AddWithValue("application", applicationId);
        command.Parameters.AddWithValue("author", author);
        return await command.ExecuteScalarAsync(ct) as bool?;
    }

    private static async Task<bool> OpenBlockingFindingAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, Guid requestId, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand(OpenBlockingFinding, connection, transaction);
        command.Parameters.AddWithValue("request", requestId);
        return await command.ExecuteScalarAsync(ct) is true;
    }

    private static async Task<bool> LastRoundPassedAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, Guid requestId, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand(LastRoundPassed, connection, transaction);
        command.Parameters.AddWithValue("request", requestId);
        return await command.ExecuteScalarAsync(ct) is true;
    }

    // Only an accept of this draft by the calling person is answered. Anything else counts as unknown.
    private static async Task<(object? Output, string? Error)> ReadAcceptAsync(
        McpToolContext context, NpgsqlConnection connection, Guid applicationId, Guid draft, string request, CancellationToken ct)
    {
        if (!Guid.TryParseExact(request, "D", out var requestId)
            || await StudioPublishEndpoints.FindRequestAsync(connection, applicationId, requestId, ct) is not { Kind: "accept" } stored
            || stored.RequestedBy != context.Caller.Id
            || stored.DraftId != draft)
        {
            return (null, StudioPublishEndpoints.NoRequest);
        }

        using var diagnostics = JsonDocument.Parse(stored.Diagnostics ?? "[]");
        return (new McpAccept(request, stored.Status, diagnostics.RootElement.Clone()), null);
    }

    internal static JsonElement EmptyList() => JsonDocument.Parse("[]").RootElement.Clone();

    // The compile diagnostics of the draft as its branch now holds it. The draft's own packages compile when the tenant's application
    // packages switch is on, see docs/reference/package-runners.md#an-applications-packages.
    internal static async Task<(IReadOnlyList<StudioDiagnostic>? Diagnostics, string? Error)> DiagnosticsAsync(
        McpToolContext context, string folder, string draft, CancellationToken ct)
    {
        var (files, error) = await McpReadTools.DraftFilesAsync(context, folder, draft, ct);
        return files is null
            ? (null, error)
            : (StudioDiagnostics.CompileFiles(McpReadTools.Contents(files), context.Packages, context.Modules, context.ApplicationPackages), null);
    }

    private static string? Text(JsonNode? node) => node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    // Stores the finished write step of a write call on the authoring request the call names, only while that request is working or fixing,
    // in its own transaction like the audit record. The row lock keeps the ordinals of overlapping calls apart.
    internal static async Task StepAsync(
        McpToolContext context, string tool, Guid request, DateTimeOffset startedAt, bool saved, StepResource resource)
    {
        var ct = CancellationToken.None;
        var connection = await context.Database.GetConnectionAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(ct);
        Guid? requestId;
        await using (var find = new NpgsqlCommand(
            """
            SELECT id FROM axis.authoring_requests
            WHERE id = @request AND author = @author AND state IN ('working', 'fixing')
            FOR UPDATE
            """,
            connection,
            transaction))
        {
            find.Parameters.AddWithValue("request", request);
            find.Parameters.AddWithValue("author", context.Caller.Id);
            requestId = await find.ExecuteScalarAsync(ct) as Guid?;
        }

        if (requestId is null)
        {
            await transaction.RollbackAsync(ct);
            return;
        }

        await using (var insert = new NpgsqlCommand(
            """
            INSERT INTO axis.authoring_request_steps (id, request_id, ordinal, kind, input_summary, outcome, resource, started_at, finished_at)
            SELECT @step, @id, coalesce(max(ordinal), 0) + 1, 'write', @tool, @outcome, @resource::jsonb, @started, now()
            FROM axis.authoring_request_steps WHERE request_id = @id
            """,
            connection,
            transaction))
        {
            insert.Parameters.AddWithValue("step", Guid.CreateVersion7());
            insert.Parameters.AddWithValue("id", requestId.Value);
            insert.Parameters.AddWithValue("tool", tool);
            insert.Parameters.AddWithValue("outcome", saved ? "saved" : "refused");
            insert.Parameters.AddWithValue("resource", JsonSerializer.Serialize(resource, JsonSerializerOptions.Web));
            insert.Parameters.AddWithValue("started", startedAt);
            await insert.ExecuteNonQueryAsync(ct);
        }

        await transaction.CommitAsync(ct);
    }

    // Appends the one audit record of a successful write call, in its own transaction right after the draft's commit. It takes
    // no cancellation token, so a request that is cancelled after the commit still leaves its record. It holds ids only: never
    // content, a name or a path.
    internal static async Task AuditAsync(McpToolContext context, string folder, string tool, string draft, Guid? resource)
    {
        var ct = CancellationToken.None;
        var connection = await context.Database.GetConnectionAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(ct);
        await AuditRecords.AppendAsync(
            transaction,
            new AuditEntry(
                context.Caller.Id,
                AuditActions.McpToolCalled,
                StudioFolder.ReadManifest(folder)?.Id,
                null,
                null,
                null,
                new JsonObject
                {
                    ["tool"] = tool,
                    ["clientId"] = context.Caller.ClientId,
                    ["draftId"] = draft,
                    ["resourceId"] = resource?.ToString("D"),
                }),
            ct);
        await transaction.CommitAsync(ct);
    }
}
