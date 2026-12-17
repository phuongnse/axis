using System.Text.Json;
using Axis.Configuration.Model;
using Axis.Configuration.Releases;
using Axis.Core.Tenancy;
using Axis.Data.Forms;
using Axis.Data.Profiles;
using Axis.Data.Records;
using Axis.Hosting.Problems;
using Axis.Policy;
using Axis.Presentation.Sites;
using Axis.Processes.Instances;
using Axis.Processes.Records;
using Axis.Processes.Storage;
using Axis.Server.Applications;
using Axis.Server.Http;
using Axis.Server.Records;
using Axis.Server.Tenancy;
using Axis.Server.Users;
using Npgsql;

namespace Axis.Server.Processes;

/// <summary>
/// The task API endpoints that list the current user's open human tasks, read one task, complete
/// one, save one's changes, claim or release one, and reassign one. The current user is the session user. A user may act on a task assigned to their
/// id, or to a role they hold. A request is checked in order:
/// signed-in user (401), application (404), then for a list the paging, <c>sort</c>, <c>search</c> and <c>filter</c> (400,
/// each keyed by its name), and for a read or a completion the task id and the task's application (404) and who may act (403).
/// A list takes <c>subject</c> and <c>dueAt</c> through <see cref="ListQuery{T}"/>, which PostgreSQL applies. A subject label the
/// user may not read is NULL to the query, so no search, filter or sort reads it, and a sort breaks ties in the default order.
/// A completion takes the application's start lock shared first. When the active release is no
/// longer the one resolved, it runs again from resolution on the new release, and answers 503
/// after three attempts. The completion's transaction runs under <c>Data:WriteTimeout</c>, set before the start lock.
/// A completion past it rolls back, writes nothing and answers 503.
/// A completion then locks the task and runs <see cref="TaskCompletionCommand"/>, which checks that
/// it is open (409), then the content type (415), the body (400) and the record write of its
/// values (400, 409). One transaction writes the values, closes the task, resumes the instance
/// on the outcome's next step and appends the audit record <c>task.completed</c>. A completion
/// that fails writes nothing. A task shows its process, step, outcomes and form as the release
/// its instance is pinned to declares them, and a completion uses that release too. Its subject
/// label is the record's display field in the task's release.
/// The save route runs the same wrapper as a completion: the same order of checks, the write limit, the shared
/// start lock and the release retry. Its body has no <c>outcome</c> and needs <c>values</c> and <c>version</c> (400).
/// <see cref="TaskCompletionCommand"/> writes the values with the completion's record write and appends the audit
/// record <c>record.updated</c> for the user, and the task stays open. It answers 200 with the record's new <c>version</c>.
/// The form state route answers what the task's form shows for a draft, without writing anything.
/// Its checks run in the task order: signed-in user (401), application, task id and task (404),
/// who may act (403), the task being open (409), then the content type (415) and the body (400).
/// It answers with the form of the task's release laid over the stored subject record, and a
/// subject record that no longer exists is a 404.
/// The claim and release routes check in the same order: signed-in user (401), application, task id
/// and task (404), who may act (403), the task being open (409). A claim then refuses a task
/// assigned to a user and a task already claimed (409). A release refuses a task that is not
/// claimed (409), and a holder who is not the claimer (403). Each runs in one transaction on the
/// locked task, takes no start lock, appends <c>task.claimed</c> or <c>task.released</c> and
/// answers with the task as a single read returns it.
/// A holder of <c>reassign</c> on the task's process in the active release may also release a claim another user
/// made, with no role on the task.
/// The reassign route checks in this order: signed-in user (401), application and task id and task (404), the
/// <c>reassign</c> grant on the task's process in the active release (403, "You have no grant for this action."
/// whoever the assignee is, and nobody holds it when the active release no longer has the process), the task being
/// open (409), the content type (415), the body (400) and the target (400). The body has exactly one of <c>user</c>
/// and <c>role</c>, and a <c>reason</c> that is not blank and at most 500 characters. A <c>role</c> that the
/// active release does not declare is a 400 at <c>/role</c>, and a <c>user</c> with no user profile is a 400 at
/// <c>/user</c>. It takes no start lock, locks the task, hands it over with <see cref="TaskReassignCommand"/>,
/// which clears the claim and appends <c>task.reassigned</c>, and answers with the task as a single read returns it.
/// The add-person route checks in this order: signed-in user (401), application and task id and task (404), the
/// <c>reassign</c> grant (403, whoever the assignee is), the task being open (409), the task being in a group (409,
/// "Only a task for several people can take another person."), the content type (415), the body (400) and the
/// <c>user</c>'s profile (400 at <c>/user</c>). Its body has <c>user</c> and a <c>reason</c> as a reassignment has.
/// It takes no start lock, locks the task's group, then adds the person with <see cref="TaskAddPersonCommand"/>,
/// which refuses a person who already has a task in the group (409), inserts the person's open task and appends
/// <c>task.personAdded</c>, and answers with the added task as a single read returns it. See
/// <c>docs/reference/task-deadlines.md#add-a-person</c>.
/// A task list item and a single read say whether the task is overdue: it is open and its due date is before the
/// database's current time. A single read, and the claim, release, reassign and complete responses, also list the
/// <c>commands</c> the user may take on the task now (<c>claim</c>, <c>release</c> and <c>reassign</c>, in that order,
/// and none unless the task is open) and, when that includes <c>reassign</c>, the roles of the active release.
/// A claimed role task is listed and completed only by its claimer. Other holders may still read it
/// and ask for its form state.
/// The assignee check is the only gate: no entity grant is needed and no record filter applies.
/// A role assignee counts only when the active release declares the role, so a user whose role the
/// active release drops can no longer list, read or complete the task.
/// The user's <c>read</c> grants on the subject entity in the active release decide which fields a
/// task shows. Its form and entity leave out the fields they do not cover, matched by name, and a
/// form section left with no field is dropped. The subject label is null unless they cover the
/// display field of the task's release, and a completion refuses a value for a field they do not cover as one the form
/// does not make editable. The problem titles never contain text from the request.
/// </summary>
internal static class TaskEndpoints
{
    private const string UserProperty = "user";

    private const string RoleProperty = "role";

    private const string ReassignCommand = "reassign";

    public static void MapTaskEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var tasks = endpoints.MapGroup("/api/apps/{app}/tasks");
        tasks.MapGet("", ListAsync);
        tasks.MapGet("/{id}", GetAsync);
        tasks.MapPost("/{id}/complete", CompleteAsync).WithWriteTimeout();
        tasks.MapPost("/{id}/save", SaveAsync).WithWriteTimeout();
        tasks.MapPost("/{id}/form-state", FormStateAsync);
        tasks.MapPost("/{id}/claim", ClaimAsync);
        tasks.MapPost("/{id}/release", ReleaseAsync);
        tasks.MapPost("/{id}/reassign", ReassignAsync);
        tasks.MapPost("/{id}/add-person", AddPersonAsync);
    }

    // The query parameters are read from the request so every invalid one is reported in one problem.
    private static async Task<IResult> ListAsync(
        string app,
        HttpContext httpContext,
        ActiveApplicationResolver resolver,
        TenantDatabase database,
        CancellationToken cancellationToken)
    {
        if (await CurrentUsers.FindAsync(httpContext) is not { } user)
        {
            return Grants.SignInRequired();
        }

        if (await resolver.ResolveReleaseAsync(app, cancellationToken) is not { } active)
        {
            return ApplicationNotFound();
        }

        var roles = PolicyEvaluator.HeldRoles(active.Model, user.RolesIn(active.Model));
        var connection = await database.GetConnectionAsync(cancellationToken);

        // The label's SQL reads the user's (release, entity) pairs, so a plain list does not pay for them.
        var queried = httpContext.Request.Query.ContainsKey("sort")
            || httpContext.Request.Query.ContainsKey("search")
            || httpContext.Request.Query.ContainsKey("filter");
        string? labelSql = null;
        if (queried)
        {
            var labelled = new List<(Guid ReleaseId, EntityModel Entity)>();
            var covered = new Dictionary<Guid, IReadOnlySet<string>?>();
            foreach (var (releaseId, entityId) in await TaskQueries.ListOpenSubjectsAsync(connection, active.Model.Manifest.Id, user.Id, roles, cancellationToken))
            {
                var entity = (await resolver.GetReleaseModelAsync(releaseId, cancellationToken)).FindEntity(entityId);
                if (entity is null)
                {
                    continue;
                }

                if (!covered.TryGetValue(entityId, out var readableFields))
                {
                    readableFields = TaskCompletionCommand.Readable(active.Model, roles, entityId);
                    covered[entityId] = readableFields;
                }

                if (ShowsLabel(entity, readableFields))
                {
                    labelled.Add((releaseId, entity));
                }
            }

            labelSql = TaskQueries.SubjectLabelSql(labelled);
        }

        // The Value functions only satisfy the column record, as in the instance list, because PostgreSQL applies the list.
        // The due date filters by its UTC day and sorts by its instant. A label the user may not read is NULL in the SQL.
        List<ListColumn<ProcessTaskRow>> columns =
        [
            new("subject", ListColumnKind.Text, _ => null, Searchable: true, Sql: labelSql),
            new(
                "dueAt",
                ListColumnKind.Date,
                task => task.DueAt is { } due ? DateOnly.FromDateTime(due.UtcDateTime) : null,
                Order: task => task.DueAt,
                Sql: "(process_tasks.due_at AT TIME ZONE 'UTC')::date",
                OrderSql: "process_tasks.due_at"),
        ];
        var errors = new SortedDictionary<string, string[]>(StringComparer.Ordinal);
        var query = ListQuery<ProcessTaskRow>.Read(httpContext.Request, columns, errors);
        if (errors.Count > 0)
        {
            return ProblemAnswer.Invalid(ProblemTypes.InvalidRequest, errors);
        }

        var result = await TaskQueries.ListOpenAsync(
            connection, active.Model.Manifest.Id, user.Id, roles, query.Sql(), query.Page, query.PageSize, cancellationToken);
        var now = await RecordQueries.TransactionTimeAsync(connection, cancellationToken);
        var steps = new List<(ProcessTaskRow Task, ApplicationModel Release, ProcessModel Process, TaskStepModel Step)>(result.Items.Count);
        foreach (var task in result.Items)
        {
            var (release, process, step) = await TaskStepAsync(resolver, task, cancellationToken);
            steps.Add((task, release, process, step));
        }

        var labels = await ReadLabelsAsync(connection, [.. steps.Select(entry => (entry.Task, entry.Release))], cancellationToken);
        var readable = new Dictionary<Guid, IReadOnlySet<string>?>();
        var items = new List<TaskListItem>(steps.Count);
        foreach (var (task, release, process, step) in steps)
        {
            if (!readable.TryGetValue(task.SubjectEntityId, out var fields))
            {
                fields = TaskCompletionCommand.Readable(active.Model, roles, task.SubjectEntityId);
                readable[task.SubjectEntityId] = fields;
            }

            items.Add(new TaskListItem(
                task.Id,
                task.ReleaseId,
                process.Name,
                step.Name,
                step.Label.TextKey,
                Subject(release, task, labels, fields),
                task.ClaimedBy,
                task.DueAt?.UtcDateTime,
                TaskQueries.IsOverdue(task, now),
                task.CreatedAt.UtcDateTime));
        }

        return Results.Ok(new TaskListResponse(items, query.Page, query.PageSize, result.TotalCount));
    }

    private static async Task<IResult> GetAsync(
        string app,
        string id,
        HttpContext httpContext,
        ActiveApplicationResolver resolver,
        TenantDatabase database,
        CancellationToken cancellationToken)
    {
        if (await CurrentUsers.FindAsync(httpContext) is not { } user)
        {
            return Grants.SignInRequired();
        }

        if (await resolver.ResolveReleaseAsync(app, cancellationToken) is not { } active)
        {
            return ApplicationNotFound();
        }

        if (!TryParseId(id, out var taskId))
        {
            return TaskNotFound();
        }

        // A task of another application does not exist under this one, so it is a 404 as well.
        var connection = await database.GetConnectionAsync(cancellationToken);
        if (await TaskQueries.FindAsync(connection, taskId, cancellationToken) is not { } task
            || task.ApplicationId != active.Model.Manifest.Id)
        {
            return TaskNotFound();
        }

        var roles = PolicyEvaluator.HeldRoles(active.Model, user.RolesIn(active.Model));
        if (!TaskQueries.MayAct(task, user.Id, roles))
        {
            return AssignedToSomeoneElse();
        }

        return Results.Ok(await DescribeAsync(resolver, connection, active.Model, user, roles, task, cancellationToken));
    }

    // The body is read here rather than bound, so every body problem is reported by JSON Pointer,
    // and only after the task is locked and found open.
    private static Task<IResult> CompleteAsync(
        string app,
        string id,
        HttpRequest request,
        ActiveApplicationResolver resolver,
        TenantDatabase database,
        ITenantContextAccessor tenants,
        SensitiveValues sensitive,
        ILoggerFactory loggerFactory,
        CancellationToken cancellationToken) =>
        WriteTaskAsync(
            app,
            id,
            request,
            resolver,
            database,
            tenants,
            (connection, transaction, active, task, actor, tenantId, ct) => TaskCompletionCommand.CompleteLockedAsync(
                connection,
                transaction,
                tenantId,
                active.Model,
                active.ReleaseId,
                task,
                actor,
                (completing, releaseCt) => resolver.GetReleaseModelAsync(completing.ReleaseId, releaseCt),
                async bodyCt => JsonRequest.IsJson(request) ? await RecordEndpoints.ReadBodyAsync(request, bodyCt) : null,
                new RecordCipher(sensitive, tenantId),
                loggerFactory,
                ct),
            async (connection, active, user, roles, taskId, _) =>
            {
                var completed = await TaskQueries.FindAsync(connection, taskId, cancellationToken)
                    ?? throw new InvalidOperationException($"The completed task '{taskId}' could not be read.");
                return Results.Ok(await DescribeAsync(resolver, connection, active.Model, user, roles, completed, cancellationToken));
            },
            cancellationToken);

    // A save writes the form's values to the subject record and leaves the task open, so it answers the record's new version.
    private static Task<IResult> SaveAsync(
        string app,
        string id,
        HttpRequest request,
        ActiveApplicationResolver resolver,
        TenantDatabase database,
        ITenantContextAccessor tenants,
        SensitiveValues sensitive,
        ILoggerFactory loggerFactory,
        CancellationToken cancellationToken) =>
        WriteTaskAsync(
            app,
            id,
            request,
            resolver,
            database,
            tenants,
            (connection, transaction, active, task, actor, tenantId, ct) => TaskCompletionCommand.SaveLockedAsync(
                connection,
                transaction,
                tenantId,
                active.Model,
                active.ReleaseId,
                task,
                actor,
                (saving, releaseCt) => resolver.GetReleaseModelAsync(saving.ReleaseId, releaseCt),
                async bodyCt => JsonRequest.IsJson(request) ? await RecordEndpoints.ReadBodyAsync(request, bodyCt) : null,
                new RecordCipher(sensitive, tenantId),
                loggerFactory,
                ct),
            (_, _, _, _, _, result) => Task.FromResult<IResult>(Results.Ok(new TaskSaveResponse(result.Version!.Value))),
            cancellationToken);

    /// <summary>
    /// The write of a task's completion or save, as one wrapper. A release change under the start lock sends
    /// it back to resolution, so every check runs on the new release. The transaction takes the write limit
    /// first, so it also bounds the wait for the start lock, then the start lock shared and the task lock.
    /// <paramref name="write"/> runs the command on the locked task, and a failure rolls everything back.
    /// <paramref name="answer"/> answers once the transaction has committed.
    /// </summary>
    private static async Task<IResult> WriteTaskAsync(
        string app,
        string id,
        HttpRequest request,
        ActiveApplicationResolver resolver,
        TenantDatabase database,
        ITenantContextAccessor tenants,
        Func<NpgsqlConnection, NpgsqlTransaction, ActiveApplication, ProcessTaskRow?, RecordActor, string, CancellationToken, Task<TaskCompletionResult>> write,
        Func<NpgsqlConnection, ActiveApplication, CurrentUserResponse, IReadOnlyList<string>, Guid, TaskCompletionResult, Task<IResult>> answer,
        CancellationToken cancellationToken)
    {
        if (await CurrentUsers.FindAsync(request.HttpContext) is not { } user)
        {
            return Grants.SignInRequired();
        }

        for (var attempt = 0; attempt < ReleaseRetry.MaxAttempts; attempt++)
        {
            if (await resolver.ResolveReleaseAsync(app, cancellationToken) is not { } active)
            {
                return ApplicationNotFound();
            }

            if (!TryParseId(id, out var taskId))
            {
                return TaskNotFound();
            }

            var roles = PolicyEvaluator.HeldRoles(active.Model, user.RolesIn(active.Model));
            var tenantId = (tenants.Current ?? throw new InvalidOperationException("No tenant context is set.")).TenantId;
            var connection = await database.GetConnectionAsync(cancellationToken);
            TaskCompletionResult result;
            await using (var transaction = await connection.BeginTransactionAsync(cancellationToken))
            {
                // The write limit comes first, so it also bounds the wait for the start lock.
                await database.LimitWriteAsync(transaction, cancellationToken);

                // The start lock comes first, before any table is touched, so a migrating activation
                // cannot deadlock with this write. The release is read again under it.
                if (await StartLock.TakeSharedAsync(transaction, active.Model.Manifest.Id, cancellationToken) != active.ReleaseId)
                {
                    await transaction.RollbackAsync(cancellationToken);
                    continue;
                }

                // The lock makes a concurrent completion or save of the task wait until this one commits or
                // rolls back, and then find the task as it was left.
                var task = await TaskQueries.LockAsync(transaction, taskId, cancellationToken);
                result = await write(connection, transaction, active, task, new RecordActor(user.Id, roles), tenantId, cancellationToken);
                if (Failure(result) is { } failure)
                {
                    await transaction.RollbackAsync(cancellationToken);
                    return failure;
                }

                await transaction.CommitAsync(cancellationToken);
            }

            return await answer(connection, active, user, roles, taskId, result);
        }

        return ReleaseRetry.Changed();
    }

    // The body is read here rather than bound, so every body problem is reported by JSON Pointer.
    // Nothing is written, so the route takes no start lock and opens no transaction.
    private static async Task<IResult> FormStateAsync(
        string app,
        string id,
        HttpRequest request,
        ActiveApplicationResolver resolver,
        TenantDatabase database,
        SensitiveValues sensitive,
        ITenantContextAccessor tenants,
        CancellationToken cancellationToken)
    {
        if (await CurrentUsers.FindAsync(request.HttpContext) is not { } user)
        {
            return Grants.SignInRequired();
        }

        if (await resolver.ResolveReleaseAsync(app, cancellationToken) is not { } active)
        {
            return ApplicationNotFound();
        }

        if (!TryParseId(id, out var taskId))
        {
            return TaskNotFound();
        }

        var connection = await database.GetConnectionAsync(cancellationToken);
        if (await TaskQueries.FindAsync(connection, taskId, cancellationToken) is not { } task
            || task.ApplicationId != active.Model.Manifest.Id)
        {
            return TaskNotFound();
        }

        var roles = PolicyEvaluator.HeldRoles(active.Model, user.RolesIn(active.Model));
        if (!TaskQueries.MayAct(task, user.Id, roles))
        {
            return AssignedToSomeoneElse();
        }

        if (task.State != ProcessTasks.Open)
        {
            return AlreadyCompleted();
        }

        if (!JsonRequest.IsJson(request))
        {
            return JsonRequest.UnsupportedMediaType();
        }

        var (release, _, step) = await TaskStepAsync(resolver, task, cancellationToken);
        var form = TaskCompletionCommand.FormOf(release, task, step);
        var entity = release.FindEntity(task.SubjectEntityId)
            ?? throw new InvalidOperationException($"The subject entity of task '{task.Id}' is not in its release.");
        var body = FormStateBody.Parse(await RecordEndpoints.ReadBodyAsync(request, cancellationToken), entity, release, allowRecordId: false);
        if (body.Malformed is { } malformed)
        {
            return ProblemAnswer.Invalid(ProblemTypes.InvalidRequest, malformed);
        }

        var cipher = RecordEndpoints.Cipher(sensitive, tenants);
        if (await RecordQueries.GetAsync(connection, release, entity, task.SubjectId, cipher, cancellationToken) is not { } stored)
        {
            return ProblemAnswer.Of(ProblemTypes.NotFound, "No record has this id.");
        }

        var now = await RecordQueries.TransactionTimeAsync(connection, cancellationToken);
        var readable = TaskCompletionCommand.Readable(active.Model, roles, task.SubjectEntityId);
        var sets = await RecordSets.ReadAsync(connection, release, entity, stored, body.Draft!.Input.Links, cancellationToken, cipher);
        return Results.Ok(FormStateEvaluator.Evaluate(release, form, entity, stored, body.Draft!, body.Touched!, readable, user.Id, now, sets));
    }

    private static Task<IResult> ClaimAsync(
        string app,
        string id,
        HttpContext httpContext,
        ActiveApplicationResolver resolver,
        TenantDatabase database,
        CancellationToken cancellationToken) =>
        ChangeClaimAsync(app, id, httpContext, resolver, database,
            (transaction, applicationId, task, actor, _, ct) => TaskClaimCommand.ClaimLockedAsync(transaction, applicationId, task, actor, ct),
            cancellationToken);

    private static Task<IResult> ReleaseAsync(
        string app,
        string id,
        HttpContext httpContext,
        ActiveApplicationResolver resolver,
        TenantDatabase database,
        CancellationToken cancellationToken) =>
        ChangeClaimAsync(app, id, httpContext, resolver, database, TaskClaimCommand.ReleaseLockedAsync, cancellationToken);

    // A claim or a release only changes the task row and writes an audit record. It never resumes
    // the instance, so it takes no start lock and does not depend on the active release changing.
    private static async Task<IResult> ChangeClaimAsync(
        string app,
        string id,
        HttpContext httpContext,
        ActiveApplicationResolver resolver,
        TenantDatabase database,
        Func<NpgsqlTransaction, Guid, ProcessTaskRow?, RecordActor, bool, CancellationToken, Task<TaskClaimOutcome>> change,
        CancellationToken cancellationToken)
    {
        if (await CurrentUsers.FindAsync(httpContext) is not { } user)
        {
            return Grants.SignInRequired();
        }

        if (await resolver.ResolveReleaseAsync(app, cancellationToken) is not { } active)
        {
            return ApplicationNotFound();
        }

        if (!TryParseId(id, out var taskId))
        {
            return TaskNotFound();
        }

        var roles = PolicyEvaluator.HeldRoles(active.Model, user.RolesIn(active.Model));
        var connection = await database.GetConnectionAsync(cancellationToken);
        await using (var transaction = await connection.BeginTransactionAsync(cancellationToken))
        {
            var task = await TaskQueries.LockAsync(transaction, taskId, cancellationToken);
            var mayReassign = task is not null && MayReassign(active.Model, user, task);
            var outcome = await change(
                transaction, active.Model.Manifest.Id, task, new RecordActor(user.Id, roles), mayReassign, cancellationToken);
            if (outcome != TaskClaimOutcome.Done)
            {
                await transaction.RollbackAsync(cancellationToken);
                return outcome switch
                {
                    TaskClaimOutcome.NotFound => TaskNotFound(),
                    TaskClaimOutcome.Denied => AssignedToSomeoneElse(),
                    TaskClaimOutcome.NotOpen => AlreadyCompleted(),
                    TaskClaimOutcome.NotRoleTask => NotARoleTask(),
                    TaskClaimOutcome.AlreadyClaimed => AlreadyClaimed(),
                    _ => NotClaimed(),
                };
            }

            await transaction.CommitAsync(cancellationToken);
        }

        var changed = await TaskQueries.FindAsync(connection, taskId, cancellationToken)
            ?? throw new InvalidOperationException($"The task '{taskId}' could not be read.");
        return Results.Ok(await DescribeAsync(resolver, connection, active.Model, user, roles, changed, cancellationToken));
    }

    // Like a claim, a reassignment only changes the task row and writes an audit record, so it takes no start lock.
    // The grant is checked before the body, so a caller without it learns nothing about the target.
    private static async Task<IResult> ReassignAsync(
        string app,
        string id,
        HttpRequest request,
        ActiveApplicationResolver resolver,
        TenantDatabase database,
        CancellationToken cancellationToken)
    {
        if (await CurrentUsers.FindAsync(request.HttpContext) is not { } user)
        {
            return Grants.SignInRequired();
        }

        if (await resolver.ResolveReleaseAsync(app, cancellationToken) is not { } active)
        {
            return ApplicationNotFound();
        }

        if (!TryParseId(id, out var taskId))
        {
            return TaskNotFound();
        }

        var roles = PolicyEvaluator.HeldRoles(active.Model, user.RolesIn(active.Model));
        var connection = await database.GetConnectionAsync(cancellationToken);
        await using (var transaction = await connection.BeginTransactionAsync(cancellationToken))
        {
            var task = await TaskQueries.LockAsync(transaction, taskId, cancellationToken);
            var failure = await ReassignLockedAsync(request, connection, transaction, active, task, user, roles, cancellationToken);
            if (failure is not null)
            {
                await transaction.RollbackAsync(cancellationToken);
                return failure;
            }

            await transaction.CommitAsync(cancellationToken);
        }

        var changed = await TaskQueries.FindAsync(connection, taskId, cancellationToken)
            ?? throw new InvalidOperationException($"The task '{taskId}' could not be read.");
        return Results.Ok(await DescribeAsync(resolver, connection, active.Model, user, roles, changed, cancellationToken));
    }

    /// <summary>
    /// Runs the checks of a reassignment on the locked <paramref name="task"/> and hands it over, or
    /// returns the failure, after which the caller rolls every write back.
    /// </summary>
    private static async Task<IResult?> ReassignLockedAsync(
        HttpRequest request,
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        ActiveApplication active,
        ProcessTaskRow? task,
        CurrentUserResponse user,
        IReadOnlyList<string> roles,
        CancellationToken cancellationToken)
    {
        // A task of another application does not exist under this one, so it is a 404 as well.
        if (task is null || task.ApplicationId != active.Model.Manifest.Id)
        {
            return TaskNotFound();
        }

        if (!MayReassign(active.Model, user, task))
        {
            return Grants.Forbidden();
        }

        if (task.State != ProcessTasks.Open)
        {
            return AlreadyCompleted();
        }

        if (!JsonRequest.IsJson(request))
        {
            return JsonRequest.UnsupportedMediaType();
        }

        var (body, errors) = ProcessOperatorEndpoints.ReadObject(
            await RecordEndpoints.ReadBodyAsync(request, cancellationToken),
            [UserProperty, RoleProperty, ProcessOperatorEndpoints.ReasonProperty],
            ReadReassignBody);
        if (errors is not null)
        {
            return ProblemAnswer.Invalid(ProblemTypes.InvalidRequest, errors);
        }

        if (body!.Kind == ProcessTasks.RoleAssignee)
        {
            if (!active.Model.Roles.Any(role => string.Equals(role.Name, body.Assignee, StringComparison.Ordinal)))
            {
                return TargetNotFound("/" + RoleProperty, "No role with this name is declared.");
            }
        }
        else if (!await UserProfiles.ExistsAsync(connection, transaction, body.Assignee, cancellationToken))
        {
            return TargetNotFound("/" + UserProperty, "No user with this id has signed in.");
        }

        var outcome = await TaskReassignCommand.ReassignLockedAsync(
            transaction,
            active.Model.Manifest.Id,
            task,
            body.Kind,
            body.Assignee,
            body.Reason,
            new RecordActor(user.Id, roles),
            cancellationToken);
        return outcome switch
        {
            TaskReassignOutcome.Done => null,
            TaskReassignOutcome.NotFound => TaskNotFound(),
            _ => AlreadyCompleted(),
        };
    }

    // Exactly one of user and role is the target. Both or neither is one problem on the whole body.
    private static ReassignBody? ReadReassignBody(Dictionary<string, JsonElement> properties, SortedDictionary<string, string[]> errors)
    {
        var reason = ProcessOperatorEndpoints.ReadReasonText(properties, errors);
        var hasUser = properties.ContainsKey(UserProperty);
        var hasRole = properties.ContainsKey(RoleProperty);
        if (hasUser == hasRole)
        {
            errors[""] = ["Must have exactly one of user and role."];
            return null;
        }

        var property = hasUser ? UserProperty : RoleProperty;
        var assignee = properties[property].ValueKind == JsonValueKind.String ? properties[property].GetString() : null;
        if (string.IsNullOrWhiteSpace(assignee))
        {
            errors["/" + property] = ["Required."];
            return null;
        }

        return reason is null ? null : new ReassignBody(hasUser ? ProcessTasks.UserAssignee : ProcessTasks.RoleAssignee, assignee, reason);
    }

    // Like a reassignment, adding a person takes no start lock. It locks the task's group and then the instance, as a completion does.
    // The grant is checked before the body, so a caller without it learns nothing about the group.
    // See docs/reference/task-deadlines.md#add-a-person.
    private static async Task<IResult> AddPersonAsync(
        string app,
        string id,
        HttpRequest request,
        ActiveApplicationResolver resolver,
        TenantDatabase database,
        CancellationToken cancellationToken)
    {
        if (await CurrentUsers.FindAsync(request.HttpContext) is not { } user)
        {
            return Grants.SignInRequired();
        }

        if (await resolver.ResolveReleaseAsync(app, cancellationToken) is not { } active)
        {
            return ApplicationNotFound();
        }

        if (!TryParseId(id, out var taskId))
        {
            return TaskNotFound();
        }

        var roles = PolicyEvaluator.HeldRoles(active.Model, user.RolesIn(active.Model));
        var connection = await database.GetConnectionAsync(cancellationToken);
        Guid addedId;
        await using (var transaction = await connection.BeginTransactionAsync(cancellationToken))
        {
            var task = await TaskQueries.LockAsync(transaction, taskId, cancellationToken);
            var (failure, added) = await AddPersonLockedAsync(request, connection, transaction, active, task, user, roles, cancellationToken);
            if (failure is not null)
            {
                await transaction.RollbackAsync(cancellationToken);
                return failure;
            }

            await transaction.CommitAsync(cancellationToken);
            addedId = added;
        }

        var addedTask = await TaskQueries.FindAsync(connection, addedId, cancellationToken)
            ?? throw new InvalidOperationException($"The task '{addedId}' could not be read.");
        return Results.Ok(await DescribeAsync(resolver, connection, active.Model, user, roles, addedTask, cancellationToken));
    }

    /// <summary>
    /// Runs the checks of adding a person on the locked <paramref name="task"/> and adds the person, or returns the
    /// failure, after which the caller rolls every write back. See <c>docs/reference/task-deadlines.md#add-a-person</c>.
    /// </summary>
    private static async Task<(IResult? Failure, Guid AddedTaskId)> AddPersonLockedAsync(
        HttpRequest request,
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        ActiveApplication active,
        ProcessTaskRow? task,
        CurrentUserResponse user,
        IReadOnlyList<string> roles,
        CancellationToken cancellationToken)
    {
        // A task of another application does not exist under this one, so it is a 404 as well.
        if (task is null || task.ApplicationId != active.Model.Manifest.Id)
        {
            return (TaskNotFound(), Guid.Empty);
        }

        if (!MayReassign(active.Model, user, task))
        {
            return (Grants.Forbidden(), Guid.Empty);
        }

        if (task.State != ProcessTasks.Open)
        {
            return (AlreadyCompleted(), Guid.Empty);
        }

        if (task.GroupId is null)
        {
            return (NotAGroupTask(), Guid.Empty);
        }

        if (!JsonRequest.IsJson(request))
        {
            return (JsonRequest.UnsupportedMediaType(), Guid.Empty);
        }

        var (body, errors) = ProcessOperatorEndpoints.ReadObject(
            await RecordEndpoints.ReadBodyAsync(request, cancellationToken),
            [UserProperty, ProcessOperatorEndpoints.ReasonProperty],
            ReadAddPersonBody);
        if (errors is not null)
        {
            return (ProblemAnswer.Invalid(ProblemTypes.InvalidRequest, errors), Guid.Empty);
        }

        if (!await UserProfiles.ExistsAsync(connection, transaction, body!.UserId, cancellationToken))
        {
            return (TargetNotFound("/" + UserProperty, "No user with this id has signed in."), Guid.Empty);
        }

        var result = await TaskAddPersonCommand.AddLockedAsync(
            transaction,
            task,
            body.UserId,
            body.Reason,
            new RecordActor(user.Id, roles),
            cancellationToken);
        return result.Outcome == TaskAddPersonOutcome.Done
            ? (null, result.AddedTaskId!.Value)
            : (ProblemAnswer.Of(ProblemTypes.StateConflict, "This person already has this task."), Guid.Empty);
    }

    // Both properties are read, so a body with neither reports both.
    private static AddPersonBody? ReadAddPersonBody(Dictionary<string, JsonElement> properties, SortedDictionary<string, string[]> errors)
    {
        var reason = ProcessOperatorEndpoints.ReadReasonText(properties, errors);
        var userId = properties.TryGetValue(UserProperty, out var element) && element.ValueKind == JsonValueKind.String ? element.GetString() : null;
        if (string.IsNullOrWhiteSpace(userId))
        {
            errors["/" + UserProperty] = ["Required."];
            return null;
        }

        return reason is null ? null : new AddPersonBody(userId, reason);
    }

    /// <summary>The problem a failed <paramref name="result"/> answers, or null for a completion or a save that went through.</summary>
    private static IResult? Failure(TaskCompletionResult result) => result.Outcome switch
    {
        TaskCompletionOutcome.Completed or TaskCompletionOutcome.Saved => null,
        TaskCompletionOutcome.NotFound => TaskNotFound(),
        TaskCompletionOutcome.Denied => AssignedToSomeoneElse(),
        TaskCompletionOutcome.AlreadyCompleted => AlreadyCompleted(),
        TaskCompletionOutcome.UnsupportedContent => JsonRequest.UnsupportedMediaType(),
        TaskCompletionOutcome.Invalid => ProblemAnswer.Invalid(ProblemTypes.InvalidRequest, result.Errors!),
        TaskCompletionOutcome.StaleVersion => StaleVersion(),
        _ => RecordEndpoints.WriteFailure(result.Write!),
    };

    /// <summary>
    /// The task as a single read returns it, with its form as its release declares it, less the
    /// fields <paramref name="roles"/> may not read.
    /// </summary>
    private static async Task<TaskResponse> DescribeAsync(
        ActiveApplicationResolver resolver,
        NpgsqlConnection connection,
        ApplicationModel active,
        CurrentUserResponse user,
        IReadOnlyList<string> roles,
        ProcessTaskRow task,
        CancellationToken cancellationToken)
    {
        var (release, process, step) = await TaskStepAsync(resolver, task, cancellationToken);
        var now = await RecordQueries.TransactionTimeAsync(connection, cancellationToken);
        var commands = Commands(task, user.Id, roles, MayReassign(active, user, task));
        var labels = await ReadLabelsAsync(connection, [(task, release)], cancellationToken);
        var formModel = TaskCompletionCommand.FormOf(release, task, step);
        var form = ApplicationSites.DescribeForm(release, formModel.Name);
        var entity = ApplicationSites.DescribeEntity(release, formModel.Entity.Name);
        var readable = TaskCompletionCommand.Readable(active, roles, task.SubjectEntityId);
        if (readable is not null)
        {
            form = ApplicationSites.Readable(form, readable);
            entity = entity with { Fields = [.. entity.Fields.Where(field => readable.Contains(field.Name))] };
        }

        return new TaskResponse(
            task.Id,
            task.ReleaseId,
            process.Name,
            task.ProcessInstanceId,
            step.Name,
            step.Label.TextKey,
            task.State,
            new TaskAssignee(
                task.AssigneeKind == ProcessTasks.UserAssignee ? task.Assignee : null,
                task.AssigneeKind == ProcessTasks.RoleAssignee ? task.Assignee : null),
            task.ClaimedBy,
            Subject(release, task, labels, readable),
            new TaskForm(form.Name, form.Sections, form.Steps, entity),
            [.. step.Outcomes.Select(outcome => new TaskOutcome(outcome.Name, outcome.Label.TextKey))],
            task.DueAt?.UtcDateTime,
            TaskQueries.IsOverdue(task, now),
            task.CreatedAt.UtcDateTime,
            task.CompletedAt?.UtcDateTime,
            task.CompletedBy,
            task.Outcome,
            commands,
            commands.Contains(ReassignCommand)
                ? [.. active.Roles.OrderBy(role => role.Name, StringComparer.Ordinal).Select(role => new TaskRole(role.Name, role.Label?.TextKey))]
                : []);
    }

    /// <summary>Whether <paramref name="user"/> holds <c>reassign</c> on the process of <paramref name="task"/> in the <paramref name="active"/> release.</summary>
    private static bool MayReassign(ApplicationModel active, CurrentUserResponse user, ProcessTaskRow task) =>
        active.Processes.FirstOrDefault(process => process.Id == task.ProcessId) is { } process
        && PolicyEvaluator.AllowsReassign(active, user.RolesIn(active), process);

    /// <summary>
    /// The commands the user may take on <paramref name="task"/> now, in the order <c>claim</c>,
    /// <c>release</c>, <c>reassign</c>. Each mirrors what its route accepts, and none is listed unless the task is open.
    /// </summary>
    private static List<string> Commands(ProcessTaskRow task, string userId, IReadOnlyList<string> roles, bool mayReassign)
    {
        var commands = new List<string>();
        if (task.State != ProcessTasks.Open)
        {
            return commands;
        }

        var mayAct = TaskQueries.MayAct(task, userId, roles);
        if (task.AssigneeKind == ProcessTasks.RoleAssignee && task.ClaimedBy is null && mayAct)
        {
            commands.Add("claim");
        }

        if (task.ClaimedBy is not null
            && (mayReassign || (mayAct && string.Equals(task.ClaimedBy, userId, StringComparison.Ordinal))))
        {
            commands.Add("release");
        }

        if (mayReassign)
        {
            commands.Add(ReassignCommand);
        }

        return commands;
    }

    /// <summary>The model of the task's release, with the task's process and step as that release declares them.</summary>
    private static async Task<(ApplicationModel Release, ProcessModel Process, TaskStepModel Step)> TaskStepAsync(
        ActiveApplicationResolver resolver, ProcessTaskRow task, CancellationToken cancellationToken)
    {
        var release = await resolver.GetReleaseModelAsync(task.ReleaseId, cancellationToken);
        var (process, step) = TaskCompletionCommand.StepOf(release, task);
        return (release, process, step);
    }

    /// <summary>
    /// The subject labels of <paramref name="tasks"/>, by release id and subject record id, read
    /// through the display field of each task's own release with one query per release and subject
    /// entity. A subject whose entity or display field is not in its release has no label.
    /// </summary>
    private static async Task<IReadOnlyDictionary<(Guid ReleaseId, Guid SubjectId), string>> ReadLabelsAsync(
        NpgsqlConnection connection,
        IReadOnlyList<(ProcessTaskRow Task, ApplicationModel Release)> tasks,
        CancellationToken cancellationToken)
    {
        var labels = new Dictionary<(Guid, Guid), string>();
        foreach (var group in tasks.GroupBy(entry => (entry.Task.ReleaseId, entry.Task.SubjectEntityId)))
        {
            if (group.First().Release.FindEntity(group.Key.SubjectEntityId) is not { } entity)
            {
                continue;
            }

            var ids = group.Select(entry => entry.Task.SubjectId).Distinct().ToList();
            foreach (var (subjectId, label) in await RecordQueries.ReadDisplayLabelsAsync(connection, entity, ids, cancellationToken))
            {
                labels[(group.Key.ReleaseId, subjectId)] = label;
            }
        }

        return labels;
    }

    /// <summary>
    /// The subject of <paramref name="task"/>, with its label only when <paramref name="readable"/>
    /// covers the display field of the subject entity in the task's <paramref name="release"/>.
    /// <paramref name="readable"/> comes from the active release.
    /// </summary>
    private static TaskSubject Subject(
        ApplicationModel release,
        ProcessTaskRow task,
        IReadOnlyDictionary<(Guid ReleaseId, Guid SubjectId), string> labels,
        IReadOnlySet<string>? readable)
    {
        var entity = release.FindEntity(task.SubjectEntityId)
            ?? throw new InvalidOperationException($"The subject entity of task '{task.Id}' is not in its release.");
        return new TaskSubject(entity.Name, task.SubjectId, ShowsLabel(entity, readable) ? labels.GetValueOrDefault((task.ReleaseId, task.SubjectId)) : null);
    }

    // The one rule for a subject label: shown, and queried, only when the user's read grants cover the display field.
    private static bool ShowsLabel(EntityModel entity, IReadOnlySet<string>? readable) =>
        entity.DisplayField is { } displayField && (readable is null || readable.Contains(displayField));

    private static IResult ApplicationNotFound() =>
        ProblemAnswer.Of(ProblemTypes.NotFound, "No application is active under this name.");

    private static IResult TaskNotFound() =>
        ProblemAnswer.Of(ProblemTypes.NotFound, "No task exists with this id.");

    private static IResult AssignedToSomeoneElse() =>
        ProblemAnswer.Of(ProblemTypes.NotAssignee, "This task is assigned to someone else.");

    private static IResult AlreadyCompleted() =>
        ProblemAnswer.Of(ProblemTypes.StateConflict, "This task is already completed.");

    private static IResult NotAGroupTask() =>
        ProblemAnswer.Of(ProblemTypes.StateConflict, "Only a task for several people can take another person.");

    private static IResult NotARoleTask() =>
        ProblemAnswer.Of(ProblemTypes.StateConflict, "Only a task assigned to a role can be claimed.");

    private static IResult AlreadyClaimed() =>
        ProblemAnswer.Of(ProblemTypes.StateConflict, "This task is already claimed.");

    private static IResult NotClaimed() =>
        ProblemAnswer.Of(ProblemTypes.StateConflict, "This task is not claimed.");

    private static IResult TargetNotFound(string pointer, string message) =>
        ProblemAnswer.Invalid(ProblemTypes.InvalidRequest, new Dictionary<string, string[]> { [pointer] = [message] });

    private static IResult StaleVersion() =>
        ProblemAnswer.Invalid(
            ProblemTypes.StaleVersion,
            "The record has changed since this version was read.",
            new Dictionary<string, string[]> { ["/version"] = ["Must be the record's current version."] });

    // Only the hyphenated form names a task; any other text is no task, not a bad request.
    private static bool TryParseId(string id, out Guid taskId) =>
        Guid.TryParseExact(id, "D", out taskId) && id.Length == 36;
}

/// <summary>One page of the open tasks the user may act on, and the number of them on every page.</summary>
internal sealed record TaskListResponse(IReadOnlyList<TaskListItem> Items, int Page, int PageSize, long TotalCount);

/// <summary>An open task as a task list shows it, with the release it started on. <see cref="ClaimedBy"/> is the claimer's user id, or null. <see cref="DueAt"/> is null when the step has no <c>dueIn</c>. <see cref="Overdue"/> is true when <see cref="DueAt"/> has passed.</summary>
internal sealed record TaskListItem(
    Guid Id,
    Guid ReleaseId,
    string Process,
    string Step,
    string LabelKey,
    TaskSubject Subject,
    string? ClaimedBy,
    DateTime? DueAt,
    bool Overdue,
    DateTime CreatedAt);

/// <summary>The subject record of a task. <see cref="Label"/> is its display field value, or null when there is none.</summary>
internal sealed record TaskSubject(string Entity, Guid Id, string? Label);

/// <summary>The body of a reassignment: whether the target is a user or a role, its id or name, and the reason.</summary>
internal sealed record ReassignBody(string Kind, string Assignee, string Reason);

/// <summary>The body of adding a person: the user id of the person and the reason.</summary>
internal sealed record AddPersonBody(string UserId, string Reason);

/// <summary>The assignee of a task: the user id or the role name, and the other is null.</summary>
internal sealed record TaskAssignee(string? User, string? Role);

/// <summary>The answer to a task save: the subject record's new version.</summary>
internal sealed record TaskSaveResponse(long Version);

/// <summary>The form a task is completed on, in the shape of a form widget's metadata, with its entity's metadata.</summary>
internal sealed record TaskForm(string Name, IReadOnlyList<FormSectionMetadata> Sections, IReadOnlyList<FormStepMetadata> Steps, EntityMetadata Entity);

/// <summary>An outcome a task can be completed with.</summary>
internal sealed record TaskOutcome(string Name, string LabelKey);

/// <summary>
/// One task in any state, as a task read returns it. <see cref="Overdue"/> is true only for an open task whose
/// <see cref="DueAt"/> has passed. <see cref="Commands"/> are the actions the user may take on it now, and
/// <see cref="ReassignRoles"/> the roles it can be reassigned to, empty unless <see cref="Commands"/> has <c>reassign</c>.
/// </summary>
internal sealed record TaskResponse(
    Guid Id,
    Guid ReleaseId,
    string Process,
    Guid InstanceId,
    string Step,
    string LabelKey,
    string State,
    TaskAssignee Assignee,
    string? ClaimedBy,
    TaskSubject Subject,
    TaskForm Form,
    IReadOnlyList<TaskOutcome> Outcomes,
    DateTime? DueAt,
    bool Overdue,
    DateTime CreatedAt,
    DateTime? CompletedAt,
    string? CompletedBy,
    string? Outcome,
    IReadOnlyList<string> Commands,
    IReadOnlyList<TaskRole> ReassignRoles);

/// <summary>A role a task can be reassigned to, with its label's text key, or null when it has none.</summary>
internal sealed record TaskRole(string Name, string? LabelKey);
