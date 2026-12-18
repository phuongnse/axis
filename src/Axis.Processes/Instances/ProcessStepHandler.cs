using System.Diagnostics;
using System.Globalization;
using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Configuration.Releases;
using Axis.Core.Telemetry;
using Axis.Data.Audit;
using Axis.Data.Profiles;
using Axis.Data.Records;
using Axis.Expressions.Evaluation;
using Axis.Expressions.Typing;
using Axis.Processes.Records;
using Axis.Processes.Work;
using Axis.Tenancy;
using Microsoft.Extensions.Logging;

namespace Axis.Processes.Instances;

/// <summary>
/// Runs the current step of a process instance on the release the instance is pinned to. The step
/// commits in the work item's transaction: an operation's record write, a task step's open human
/// task, a <c>callConnector</c> step's staged call, a <c>raiseEvent</c> step's event occurrence,
/// the instances its <c>sync</c> event triggers start and the <c>event.deliver</c> item that
/// delivers it to its <c>async</c> triggers, a <c>notify</c> step's in-app notification rows and its staged emails with their
/// <c>notification.email</c> items, the new instance state and revision, a step
/// history row, its <c>system</c> audit records and the next work item. A task step leaves the
/// instance <c>waiting</c>, with no next work item. A <c>callConnector</c> step leaves it
/// <c>waiting</c> too, and queues the <c>connector.call</c> item of its call, so no request is sent
/// inside the transaction. A package operation step does the same with a <c>package.call</c> item,
/// so no operation runs inside the transaction, unless the package is customer-hosted: its call
/// waits <c>pending</c> with no item, for the runner of the customer to take. A <c>timer</c> step leaves the instance <c>waiting</c>
/// too and queues a <c>process.timer</c> item due at the time the timer waits for, with the revision the
/// step left, and writes no audit record while it waits. A <c>waitEvent</c> step takes the record's event lock,
/// then goes on at once with the earliest occurrence of its event that names the subject record, was raised at or after the
/// instance's creation, was not used before and passes its <c>when</c>, and records the use in
/// <c>axis.process_event_matches</c>. With no such occurrence it leaves the instance <c>waiting</c>, writes no audit record, and
/// queues a <c>process.timer</c> item due after its <c>timeout</c>, if it has one. An <c>updateRecord</c> step starts the data change
/// triggers of the update after its <c>record.updated</c> audit. A <c>createRecord</c> step creates
/// a record of another entity as <c>system</c>, through the rules of a record create, and starts the
/// data change triggers of the create after its <c>record.created</c> audit. A <c>sync</c> trigger and a data
/// change trigger come from the application's active release, and
/// its start runs as <c>system</c>, pinned to that release. A skipped <c>sync</c> start is logged
/// and lets the step commit. A step that finds the instance at another revision than it loaded
/// writes nothing. An operation step, a <c>createRecord</c> step, a <c>raiseEvent</c> step and a
/// <c>subProcess</c> step take the application's start lock shared before they read an entity table,
/// since they can start instances.
/// A <c>setVariables</c> step evaluates its values and writes the instance's variables in its own move, with no value in the history output, an audit record or a log.
/// A <c>subProcess</c> step starts its child as <c>system</c> on the release the parent is pinned to,
/// after the parent's move to <c>waiting</c>, and writes no audit record of its own: the child's
/// <c>process.started</c> record names the parent. The end step of a child queues the
/// <c>process.resume</c> item that moves the parent on. On a path of a <c>parallel</c> block the child's row names that path, and the item moves only that path on. A step that throws is rolled back, and the
/// failure callback then records the error in the history and marks the instance <c>failed</c>, or, when the step has an <c>onError</c> entry
/// for the failure, sets it <c>running</c> on the entry's <c>next</c> with the audit record <c>process.errorPathTaken</c> instead, see
/// <c>docs/reference/process-execution.md#when-a-step-fails</c>. On a path inside a block the same holds for the path, and a path with no matching entry fails and its block takes its own entry, see <c>docs/reference/process-execution.md#paths</c>.
/// A <c>timer</c> or <c>waitEvent</c> step on a path waits on its own path instead, and its <c>process.timer</c> item names the path.
/// A <c>callConnector</c> step on a path stages its call with the path's id and waits on its own path, see <c>docs/reference/connector-and-package-calls.md</c>.
/// A <c>parallel</c> step starts one path for each branch that runs, and the instance waits on the block. An item that names a
/// path runs a <c>decision</c>, <c>updateRecord</c>, <c>task</c>, <c>timer</c>, <c>waitEvent</c>, <c>subProcess</c>, <c>callConnector</c> or <c>end</c> step of the branch on that path's own step and revision, and the
/// <c>end</c> that makes the block's rule hold moves the instance on, cancelling the block's live paths, see <c>docs/reference/process-execution.md#paths</c>.
/// A <c>parallel</c> step that would make the instance run more paths than <see cref="PathLimits.MaxPathsAtOnce"/> fails with the problem <c>limit</c> and starts no path.
/// A <c>repeat</c> step of the kind <c>forEach</c>, over a child collection or a <c>references</c> field, or <c>times</c> reads its items once, inserts one path for each pass
/// and starts the first pass, or the first <c>atOnce</c> passes. Each pass runs the body on its own path and reads its own number and item, and the <c>end</c> that ends a pass starts the
/// waiting pass with the lowest number. A pass that ends without a skip stores its <c>gather</c> value on its path, an <c>end</c> with <c>skip</c> stores none, and the repeat writes the stored values, in pass order,
/// to its list variable when it goes on, see <c>docs/reference/process-execution.md#paths</c>. The repeat goes on when its last pass ends, see <c>docs/reference/process-blocks.md#repeat-step</c>. Its passes that start at once count against
/// <see cref="PathLimits.MaxPathsAtOnce"/>, and any other kind or option of a repeat fails the step with a fixed text and no problem code.
/// A repeat with more items than <see cref="PathLimits.MaxRepeatItems"/>, or more passes than <see cref="PathLimits.MaxRepeatPasses"/>, fails with the problem <c>limit</c> and starts no path.
/// </summary>
internal sealed partial class ProcessStepHandler(ReleaseModelCache models, PathLimits limits, ITenantCatalog? tenants, SensitiveValues? sensitive, ILogger<ProcessStepHandler> logger) : IWorkItemHandler
{
    private RecordCipher? Cipher(WorkItemContext context) => sensitive is null ? null : new(sensitive, context.Item.TenantId);

    /// <summary>The decision recorded when no branch was true.</summary>
    internal const string Otherwise = "otherwise";

    public string Kind => ProcessStarts.StepWorkItemKind;

    public async Task HandleAsync(WorkItemContext context, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(context);
        if (context.Item.ProcessInstanceId is not { } instanceId)
        {
            LogNoInstance(context.Item.Id);
            return;
        }

        var instance = await ProcessSteps.LoadAsync(context.Transaction, instanceId, cancellationToken);
        LoadedPath? path = null;
        if (context.Item.PathId is { } pathId)
        {
            // The root path waits on the block while a path of it runs, so the item runs only on a waiting instance.
            path = await ProcessPaths.LoadAsync(context.Transaction, pathId, cancellationToken);
            if (instance is not { State: ProcessStarts.Waiting }
                || path is not { State: ProcessStarts.Running, Step: not null }
                || path.InstanceId != instanceId
                || !string.Equals(path.Block, instance.Step, StringComparison.OrdinalIgnoreCase))
            {
                LogPathNotRunning(instanceId, pathId, path?.State);
                return;
            }

            // The step runs on a copy that carries the path's step and revision, so every failure names them.
            instance = instance with { Step = path.Step!, Revision = path.Revision };
        }
        else if (instance is not { State: ProcessStarts.Running })
        {
            LogNotRunning(instanceId, instance?.State);
            return;
        }

        var input = new JsonObject { ["subjectId"] = instance.SubjectId, ["subjectVersion"] = null };
        try
        {
            await RunStepAsync(context, instance, path, input, cancellationToken);
        }
        catch (Exception exception) when (exception is not ProcessStepException and not OperationCanceledException)
        {
            // Any failure after the load fails the instance at the revision the step loaded.
            throw Failure(TypeName(exception), instance, input, StepProblem.Exception, exception);
        }
    }

    public async Task OnFailedAsync(WorkItemContext context, Exception exception, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(exception);
        if (context.Item.PathId is not null)
        {
            await OnPathFailedAsync(context, exception, cancellationToken);
            return;
        }

        if (context.Item.ProcessInstanceId is not { } instanceId
            || await ProcessSteps.LoadAsync(context.Transaction, instanceId, cancellationToken) is not { State: ProcessStarts.Running } instance)
        {
            return;
        }

        var failure = exception as ProcessStepException;
        var revision = failure?.Revision ?? instance.Revision;
        var step = failure?.Step ?? instance.Step;
        var problem = failure is null ? StepProblem.Exception : failure.Problem;
        var occurrence = new StepOccurrence(instanceId, step, revision, failure?.Input ?? new JsonObject(), null, null, failure?.Message ?? TypeName(exception), failure?.StartedAt ?? instance.Now, problem);

        // A step that fails for good goes on at its error path, see docs/reference/process-execution.md#when-a-step-fails.
        var entry = await ErrorPaths.FindAsync(models, context, instance.ReleaseId, instance.ProcessId, step, ErrorPaths.KindOf(problem), cancellationToken);
        if (entry is not null)
        {
            if (!await ProcessSteps.TryAdvanceAsync(context.Transaction, instanceId, revision, ProcessStarts.Running, entry.Next, null, null, cancellationToken))
            {
                LogStaleRevision(instanceId, step, revision);
                return;
            }

            await ErrorPaths.WriteAsync(context.Connection, context.Transaction, context.Item.TenantId, instance, occurrence, entry, cancellationToken);
            LogErrorPathTaken(instanceId, step, entry.Error, entry.Next);
            return;
        }

        if (!await ProcessSteps.TryFailAsync(context.Transaction, instanceId, revision, cancellationToken))
        {
            LogStaleRevision(instanceId, step, revision);
            return;
        }

        await InstanceMetrics.RecordEndedAsync(models, context, instance, ProcessStarts.Failed, cancellationToken);
        await ProcessSteps.InsertHistoryAsync(context.Transaction, occurrence, cancellationToken);

        // The same fixed text the history row stores. It holds names and the error kind, never a value.
        LogStepFailed(instanceId, step, failure?.Message ?? TypeName(exception));
        await AuditRecords.AppendAsync(
            context.Transaction,
            new AuditEntry(
                AuditActors.System,
                AuditActions.ProcessFailed,
                instance.ApplicationId,
                instance.SubjectEntityId,
                instance.SubjectId,
                instanceId,
                new JsonObject { ["step"] = step }),
            cancellationToken);
    }

    private async Task RunStepAsync(WorkItemContext context, LoadedInstance instance, LoadedPath? path, JsonObject input, CancellationToken cancellationToken)
    {
        var model = await models.GetAsync(context, instance.ReleaseId, cancellationToken);
        var process = model.Processes.Single(candidate => candidate.Id == instance.ProcessId);
        using var activity = AxisTelemetry.Source.StartActivity(
            AxisTelemetry.ProcessStep,
            ActivityKind.Internal,
            default(ActivityContext),
            [
                new(AxisTelemetry.TenantTag, context.Item.TenantId),
                new(AxisTelemetry.ApplicationTag, model.Manifest.Name),
                new(AxisTelemetry.ProcessTag, process.Name),
                new(AxisTelemetry.StepTag, instance.Step),
            ]);
        try
        {
            await RunStepCoreAsync(context, instance, path, input, model, process, cancellationToken);
        }
        catch (Exception exception)
        {
            AxisTelemetry.RecordFailure(activity, exception);
            throw;
        }
    }

    /// <param name="path">The path the item runs a step of, or <see langword="null"/> for the root path. On a path, <paramref name="instance"/> carries the path's step and revision.</param>
    private async Task RunStepCoreAsync(WorkItemContext context, LoadedInstance instance, LoadedPath? path, JsonObject input, ApplicationModel model, ProcessModel process, CancellationToken cancellationToken)
    {
        // The step is a step of the process, or of the branch of the path. A transition finds its target the same way.
        var branchSteps = path is null ? null : FindPathSteps(process, path, instance, input);
        bool TryFind(string name, [System.Diagnostics.CodeAnalysis.NotNullWhen(true)] out ProcessStepModel? found)
        {
            if (branchSteps is null)
            {
                return process.TryGetStep(name, out found);
            }

            found = branchSteps.FirstOrDefault(candidate => string.Equals(candidate.Name, name, StringComparison.OrdinalIgnoreCase));
            return found is not null;
        }

        if (!TryFind(instance.Step, out var step))
        {
            throw Failure($"The process '{process.Name}' has no step '{instance.Step}'.", instance, input);
        }

        (string State, string Step, long Revision)? pathRoot = null;
        if (path is not null)
        {
            // Before any lock or record read, so a refused step touches nothing.
            RequirePathStep(step, instance, input);
            if (step is EndStepModel)
            {
                // The open tasks come first, as an operator's cancel takes them, since a task completion locks its task and then the instance.
                // The instance lock comes before the record read below, so the block's condition sees what every sibling committed.
                await ProcessTasks.LockOpenAsync(context.Transaction, instance.Id, cancellationToken);
                pathRoot = await ProcessPaths.LockInstanceAsync(context.Transaction, instance.Id, cancellationToken);
                if (pathRoot is not { State: ProcessStarts.Waiting } || !string.Equals(pathRoot.Value.Step, path.Block, StringComparison.OrdinalIgnoreCase))
                {
                    LogPathNotRunning(instance.Id, path.Id, pathRoot?.State);
                    return;
                }
            }
        }

        if (path is null && step is RepeatStepModel unsupported)
        {
            // Before any lock or record read, so a repeat the engine does not run touches nothing.
            RequireRunnableRepeat(unsupported, instance, input);
        }

        // A step of a pass reads the pass's number and item, see docs/reference/process-blocks.md#repeat-step.
        var pass = PassOf(model, process, path, instance);

        // The step's set can write the instance's stored accountable user and deciding task, so a retry
        // writes what the first run would have, not the operator who retried it.
        var accountability = new ExpressionAccountability(instance.AccountableUser, instance.DecisionTask?.ToString("D"));

        // The variables the step reads, see docs/reference/processes.md#variables. An instance that started before the column reads each as its start value.
        var variables = InstanceVariables.Values(process, instance.Variables);

        // With a subject, the step's expressions read the record. Without one, they read the stored
        // parameter values, and no record is locked, read or written.
        EntityModel? entity = null;
        Record? stored = null;
        Record? record = null;
        (Guid ReleaseId, ApplicationModel Model)? active = null;
        Func<ExpressionModel, Task<ExpressionEvaluationResult>> evaluate;
        RowSource? rowSource = null;
        if (instance.SubjectId is { } subjectId && instance.SubjectEntityId is { } entityId)
        {
            var subjectEntity = model.FindEntity(entityId)
                ?? throw Failure($"The release has no entity '{entityId}'.", instance, input);
            entity = subjectEntity;

            if (step is OperationStepModel or RaiseEventStepModel or CreateRecordStepModel or SubProcessStepModel)
            {
                // These steps can start an instance: an operation or a record create through a data change
                // trigger, a raised event through a sync trigger and a sub-process step its child. The start lock comes before any entity table is read, so a
                // migrating activation cannot deadlock with the step, and the active release read later is
                // read under it. The step keeps the release the instance is pinned to.
                await StartLock.TakeSharedAsync(context.Transaction, instance.ApplicationId, cancellationToken);
            }

            if (step is WaitEventStepModel)
            {
                // The lock comes before the record read and before any write of the instance, so an
                // occurrence that event delivery wakes the instance for cannot arrive between the
                // search for a match and the move to waiting.
                await RecordEventLock.TakeAsync(context.Transaction, subjectId, cancellationToken);
            }

            if (step is OperationStepModel)
            {
                // The lock makes the read below see the latest version, and a concurrent write of the
                // record waits until this step commits or rolls back.
                await RecordCommands.LockAsync(context.Connection, subjectEntity, subjectId, cancellationToken);
            }

            stored = await RecordQueries.GetAsync(context.Connection, model, subjectEntity, subjectId, Cipher(context), cancellationToken)
                ?? throw Failure($"No record of '{subjectEntity.Name}' has the id '{subjectId}'.", instance, input);
            input["subjectVersion"] = stored.Version;

            // The step's expressions read the record with its pending computed fields computed by the active release,
            // whatever release the instance is pinned to. The write of an updateRecord step starts from the stored record.
            active = await models.FindActiveAsync(context, instance.ApplicationId, cancellationToken);
            record = active is { } release
                ? await PendingComputedReads.ApplyAsync(context.Connection, context.Transaction, release.Model, subjectEntity, stored, cancellationToken, model)
                : stored;
            var subject = record;
            evaluate = expression => variables.Inexact is { } inexactVariable
                ? Task.FromResult(new ExpressionEvaluationResult(null, ProcessValues.InexactError("variable", inexactVariable)))
                : RecordExpressions.EvaluateAsync(context.Connection, model, subjectEntity, subject, expression, instance.Now, accountability, variables.Values, pass, cancellationToken);
            rowSource = collection => ReadRowsAsync(context, model, subjectEntity, subject, collection, instance, step, input, cancellationToken);
        }
        else
        {
            if (step is SubProcessStepModel)
            {
                // The step starts a child, so the start lock comes before anything else.
                await StartLock.TakeSharedAsync(context.Transaction, instance.ApplicationId, cancellationToken);
            }

            // The compiler rejects these steps in a process without a subject (AXC0246), so this only
            // guards against a broken release. It runs before any lock or record read.
            if (step is OperationStepModel or RaiseEventStepModel or TaskStepModel or WaitEventStepModel)
            {
                throw Failure($"The step '{step.Name}' needs a subject.", instance, input);
            }

            if (step is CreateRecordStepModel)
            {
                // A record create can start an instance through a data change trigger, so it takes the
                // start lock before it touches an entity table, and reads the active release under it.
                await StartLock.TakeSharedAsync(context.Transaction, instance.ApplicationId, cancellationToken);
                active = await models.FindActiveAsync(context, instance.ApplicationId, cancellationToken);
            }

            var values = ProcessParameters.Values(process, instance.Parameters, variables, pass);
            evaluate = expression => Task.FromResult(ProcessParameters.Evaluate(expression, values, instance.Now, model.TimeZone, accountability));
        }

        if (path is not null && step is EndStepModel)
        {
            await EndPathAsync(context, process, path, step, instance, pathRoot!.Value, input, evaluate, cancellationToken);
            return;
        }

        string state;
        string nextStep;
        string? decision;
        JsonObject output;
        JsonObject details;
        string? action;
        string? endResult = null;
        string? variablesJson = null;
        DateTimeOffset? timerDueAt = null;
        Guid? matchedEventId = null;
        PendingChild? child = null;
        List<KeyValuePair<FieldModel, object?>>? assignments = null;
        JsonArray? read = null;
        JsonArray? changes = null;
        JsonArray? notified = null;
        List<NewTask> tasks = [];
        TaskDeadlineModel? taskDeadline = null;
        IReadOnlyList<TaskEscalationModel> taskEscalations = [];
        NewConnectorCall? call = null;
        NewPackageCall? packageCall = null;
        var packageCallQueued = false;
        var restagesCall = false;
        var restagesPackageCall = false;
        NewEvent? occurrence = null;
        EventModel? raisedEvent = null;
        NewNotification? notification = null;
        EntityModel? created = null;
        List<KeyValuePair<FieldModel, object?>>? creation = null;
        IReadOnlyList<ParallelBranchModel> startedBranches = [];
        IReadOnlyList<Guid?> startedPasses = [];
        RepeatStepModel? startedRepeat = null;

        // An updateRecord, raiseEvent or task step ran only with a subject, so its entity and record are set below.
        switch (step)
        {
            case DecisionStepModel decisionStep:
                (decision, var target) = await DecideAsync(evaluate, decisionStep, instance, input);
                if (!TryFind(target, out var next))
                {
                    throw Failure($"The process '{process.Name}' has no step '{target}'.", instance, input);
                }

                // The values the conditions saw are kept on the run's history row only, never in its output or a log.
                read = entity is null ? null : RunValues.Read(model, entity, decisionStep, record!);
                state = ProcessStarts.Running;
                nextStep = next.Name;
                output = new JsonObject { ["next"] = next.Name };
                details = new JsonObject { ["step"] = step.Name, ["next"] = next.Name };
                action = AuditActions.ProcessStepCompleted;
                break;
            case OperationStepModel operationStep:
                if (!TryFind(operationStep.Next, out var after))
                {
                    throw Failure($"The process '{process.Name}' has no step '{operationStep.Next}'.", instance, input);
                }

                assignments = await EvaluateAsync(evaluate, operationStep.Set, entity!, operationStep, instance, input);
                state = ProcessStarts.Running;
                nextStep = after.Name;
                decision = null;
                output = new JsonObject { ["next"] = after.Name };
                details = new JsonObject { ["step"] = step.Name, ["next"] = after.Name };
                action = AuditActions.ProcessStepCompleted;
                break;
            case CreateRecordStepModel createStep:
                if (!process.TryGetStep(createStep.Next, out var afterCreate))
                {
                    throw Failure($"The process '{process.Name}' has no step '{createStep.Next}'.", instance, input);
                }

                created = model.FindEntity(createStep.Entity.Id)
                    ?? throw Failure($"The release has no entity '{createStep.Entity.Id}'.", instance, input);
                creation = await EvaluateAsync(evaluate, createStep.Set, created, createStep, instance, input);
                state = ProcessStarts.Running;
                nextStep = afterCreate.Name;
                decision = null;
                output = new JsonObject { ["next"] = afterCreate.Name };
                details = new JsonObject { ["step"] = step.Name, ["next"] = afterCreate.Name };
                action = AuditActions.ProcessStepCompleted;
                break;
            case EndStepModel:
                // The record may change or go later, so the written fields are kept on the instance now.
                endResult = ProcessResults.Values(model, process, entity, stored).ToJsonString();
                state = ProcessStarts.Completed;
                nextStep = step.Name;
                decision = null;
                output = new JsonObject { ["state"] = ProcessStarts.Completed };
                details = new JsonObject { ["step"] = step.Name };
                action = AuditActions.ProcessCompleted;
                break;
            case TaskStepModel taskStep:
                DateTimeOffset? dueAt = taskStep.DueIn is { } dueIn ? instance.Now + dueIn : null;
                NewTask NewPersonTask(string assigneeKind, string assignee, Guid? groupId) => new(
                    Guid.CreateVersion7(),
                    instance.Id,
                    instance.ProcessId,
                    instance.ReleaseId,
                    instance.ApplicationId,
                    step.Name,
                    instance.SubjectEntityId!.Value,
                    instance.SubjectId!.Value,
                    assigneeKind,
                    assignee,
                    taskStep.Form.Id,
                    dueAt)
                {
                    GroupId = groupId,
                    PathId = path?.Id,
                };

                state = ProcessStarts.Waiting;
                nextStep = step.Name;
                decision = null;
                action = AuditActions.TaskCreated;
                if (taskStep.Assignee.Users is { } users)
                {
                    // One task for each distinct person, in the order their people first appear in the collection.
                    var people = await PeopleAsync(context, model, entity!, record!, taskStep, users, rowSource!, instance, input, cancellationToken);
                    var groupId = Guid.CreateVersion7();
                    tasks = [.. people.Select(person => NewPersonTask(ProcessTasks.UserAssignee, person, groupId))];
                    var taskIds = new JsonArray([.. tasks.Select(newTask => (JsonNode?)JsonValue.Create(newTask.Id))]);
                    output = new JsonObject
                    {
                        ["state"] = ProcessStarts.Waiting,
                        ["groupId"] = groupId,
                        ["taskIds"] = taskIds,
                    };
                    details = new JsonObject
                    {
                        ["step"] = step.Name,
                        ["groupId"] = groupId,
                        ["taskIds"] = taskIds.DeepClone(),
                    };
                }
                else
                {
                    var (assigneeKind, assignee) = await AssignAsync(evaluate, taskStep, instance, input);
                    var single = NewPersonTask(assigneeKind, assignee, null);
                    tasks = [single];
                    output = new JsonObject { ["state"] = ProcessStarts.Waiting, ["taskId"] = single.Id };
                    details = new JsonObject { ["step"] = step.Name, ["taskId"] = single.Id };
                }

                taskDeadline = taskStep.Deadline;
                taskEscalations = taskStep.Escalations;
                break;
            case CallConnectorStepModel callStep:
                if (!TryFind(callStep.Next, out _))
                {
                    throw Failure($"The process '{process.Name}' has no step '{callStep.Next}'.", instance, input);
                }

                var (connector, operation) = FindOperation(model, callStep, instance, input);

                // An operator retry leaves the failed call of this step. It is staged again under its id.
                // A pass that an error path or a loop reached stages a new call, see process-flow.md#loops.
                // A step on a path always stages a new call: a retry of a path is not supported, and the failed call names its old path.
                var failedCallId = path is null
                    && await ProcessSteps.ReachedByRetryAsync(context.Transaction, instance.Id, instance.Revision, cancellationToken)
                        ? await ConnectorCalls.FindFailedAsync(context.Transaction, instance.Id, step.Name, cancellationToken)
                        : null;
                restagesCall = failedCallId is not null;
                call = new NewConnectorCall(
                    failedCallId ?? Guid.CreateVersion7(),
                    instance.Id,
                    step.Name,
                    instance.Revision,
                    instance.ReleaseId,
                    connector.Name,
                    operation.Name,
                    await StageAsync(
                        evaluate,
                        callStep,
                        callStep.Input,
                        rowSource,
                        instance,
                        input))
                {
                    PathId = path?.Id,
                };
                state = ProcessStarts.Waiting;
                nextStep = step.Name;
                decision = null;
                output = new JsonObject { ["state"] = ProcessStarts.Waiting, ["operationId"] = call.Id };
                details = new JsonObject
                {
                    ["step"] = step.Name,
                    ["connector"] = connector.Name,
                    ["operation"] = operation.Name,
                    ["operationId"] = call.Id,
                };
                action = AuditActions.ConnectorCallStaged;
                break;
            case RaiseEventStepModel raiseStep:
                if (!process.TryGetStep(raiseStep.Next, out var following))
                {
                    throw Failure($"The process '{process.Name}' has no step '{raiseStep.Next}'.", instance, input);
                }

                var raised = model.Events.FirstOrDefault(candidate => string.Equals(candidate.Name, raiseStep.Event, StringComparison.OrdinalIgnoreCase))
                    ?? throw Failure($"The release has no event '{raiseStep.Event}'.", instance, input);
                occurrence = new NewEvent(
                    Guid.CreateVersion7(),
                    instance.ApplicationId,
                    raised.Name,
                    instance.ReleaseId,
                    raised.Entity.Id,
                    instance.SubjectId!.Value,
                    await PayloadAsync(evaluate, raiseStep, instance, input),
                    instance.Id,
                    instance.AccountableUser);
                raisedEvent = raised;
                state = ProcessStarts.Running;
                nextStep = following.Name;
                decision = null;
                output = new JsonObject { ["next"] = following.Name, ["eventId"] = occurrence.Id };
                details = new JsonObject { ["step"] = step.Name, ["next"] = following.Name };
                action = AuditActions.ProcessStepCompleted;
                break;
            case NotifyStepModel notifyStep:
                if (!process.TryGetStep(notifyStep.Next, out var afterNotify))
                {
                    throw Failure($"The process '{process.Name}' has no step '{notifyStep.Next}'.", instance, input);
                }

                notification = await ProcessNotifications.EvaluateAsync(
                    notifyStep,
                    evaluate,
                    instance.ApplicationId,
                    instance.ReleaseId,
                    (part, error) => ExpressionFailure(part, notifyStep, error, instance, input),
                    (value, name) => ToJson(value, name, notifyStep, instance, input));
                notified = RunValues.Notified(model, entity, notifyStep, notification);
                state = ProcessStarts.Running;
                nextStep = afterNotify.Name;
                decision = null;
                output = new JsonObject { ["next"] = afterNotify.Name, ["notificationId"] = notification.Id };
                details = new JsonObject { ["step"] = step.Name, ["next"] = afterNotify.Name };
                action = AuditActions.ProcessStepCompleted;
                break;
            case PackageOperationStepModel packageStep:
                if (!process.TryGetStep(packageStep.Next, out _))
                {
                    throw Failure($"The process '{process.Name}' has no step '{packageStep.Next}'.", instance, input);
                }

                var failedPackageCallId = await ProcessSteps.ReachedByRetryAsync(context.Transaction, instance.Id, instance.Revision, cancellationToken)
                    ? await PackageCalls.FindFailedAsync(context.Transaction, instance.Id, step.Name, cancellationToken)
                    : null;
                restagesPackageCall = failedPackageCallId is not null;
                packageCallQueued = !packageStep.CustomerHosted;
                packageCall = new NewPackageCall(
                    failedPackageCallId ?? Guid.CreateVersion7(),
                    instance.Id,
                    step.Name,
                    instance.Revision,
                    instance.ReleaseId,
                    packageStep.Package,
                    packageStep.Version,
                    packageStep.Operation,
                    packageStep.Retry,
                    packageStep.Idempotent,
                    await StageAsync(
                        evaluate,
                        packageStep,
                        packageStep.Input,
                        null,
                        instance,
                        input));
                state = ProcessStarts.Waiting;
                nextStep = step.Name;
                decision = null;
                output = new JsonObject { ["state"] = ProcessStarts.Waiting, ["operationId"] = packageCall.Id };
                details = new JsonObject
                {
                    ["step"] = step.Name,
                    ["package"] = packageStep.Package,
                    ["version"] = packageStep.Version,
                    ["operation"] = packageStep.Operation,
                    ["operationId"] = packageCall.Id,
                };
                action = AuditActions.OperationStaged;
                break;
            case TimerStepModel timerStep:
                if (!TryFind(timerStep.Next, out _))
                {
                    throw Failure($"The process '{process.Name}' has no step '{timerStep.Next}'.", instance, input);
                }

                var due = timerStep.Wait is { } wait
                    ? instance.Now + wait
                    : await UntilAsync(evaluate, timerStep, instance, input);
                timerDueAt = due;
                state = ProcessStarts.Waiting;
                nextStep = step.Name;
                decision = null;
                output = new JsonObject
                {
                    ["state"] = ProcessStarts.Waiting,
                    ["dueAt"] = due.UtcDateTime.ToString(ProcessNotifications.DateTimeFormat, CultureInfo.InvariantCulture),
                };

                // Waiting for a time is not an audit action. The resume writes the step's completion.
                details = new JsonObject();
                action = null;
                break;
            case WaitEventStepModel waitStep:
                foreach (var waitEntry in waitStep.Events)
                {
                    if (!TryFind(waitEntry.Next, out _))
                    {
                        throw Failure($"The process '{process.Name}' has no step '{waitEntry.Next}'.", instance, input);
                    }
                }

                if (waitStep.Timeout is { } waitTimeout && !TryFind(waitTimeout.Next, out _))
                {
                    throw Failure($"The process '{process.Name}' has no step '{waitTimeout.Next}'.", instance, input);
                }

                var awaitedEvents = new List<EventModel>();
                foreach (var waitEntry in waitStep.Events)
                {
                    awaitedEvents.Add(model.Events.FirstOrDefault(candidate => string.Equals(candidate.Name, waitEntry.Event, StringComparison.OrdinalIgnoreCase))
                        ?? throw Failure($"The release has no event '{waitEntry.Event}'.", instance, input));
                }

                var matched = await FindMatchAsync(context, model, waitStep, awaitedEvents, instance, cancellationToken);
                decision = null;
                if (matched is { } found)
                {
                    TryFind(found.Entry.Next, out var afterWait);
                    matchedEventId = found.Occurrence.Id;
                    state = ProcessStarts.Running;
                    nextStep = afterWait!.Name;
                    output = new JsonObject { ["next"] = afterWait.Name, ["event"] = found.Entry.Event, ["eventId"] = found.Occurrence.Id };
                    details = new JsonObject { ["step"] = step.Name, ["next"] = afterWait.Name };
                    action = AuditActions.ProcessStepCompleted;
                    break;
                }

                if (waitStep.Timeout is { } waitFor)
                {
                    timerDueAt = instance.Now + waitFor.After;
                }

                state = ProcessStarts.Waiting;
                nextStep = step.Name;
                output = new JsonObject { ["state"] = ProcessStarts.Waiting };

                // Waiting for an event is not an audit action. The step's completion is written when it goes on.
                details = new JsonObject();
                action = null;
                break;
            case SubProcessStepModel subStep:
                if (!TryFind(subStep.Next, out _))
                {
                    throw Failure($"The process '{process.Name}' has no step '{subStep.Next}'.", instance, input);
                }

                child = await PrepareChildAsync(context, model, subStep, instance, record, evaluate, input, cancellationToken);
                state = ProcessStarts.Waiting;
                nextStep = step.Name;
                decision = null;
                output = new JsonObject { ["state"] = ProcessStarts.Waiting, ["childInstanceId"] = child.Id };
                details = new JsonObject { ["step"] = step.Name, ["childInstanceId"] = child.Id };

                // No audit record of its own: the child's process.started record names this instance.
                action = null;
                break;
            case ParallelStepModel block:
                if (!process.TryGetStep(block.Next, out _))
                {
                    throw Failure($"The process '{process.Name}' has no step '{block.Next}'.", instance, input);
                }

                startedBranches = await BranchesToRunAsync(evaluate, block, instance, input);
                decision = null;
                if (startedBranches.Count > 0)
                {
                    // The root path has no row, so the live paths plus the new branches are the paths that would run at once,
                    // see docs/reference/process-execution.md#paths. The step fails before it writes a path.
                    var live = await ProcessPaths.CountLiveAsync(context.Transaction, instance.Id, cancellationToken);
                    if (live + startedBranches.Count > limits.MaxPathsAtOnce)
                    {
                        throw Failure(
                            $"The block '{block.Name}' would pass the limit Worker:MaxPathsAtOnce of {limits.MaxPathsAtOnce} paths at once.",
                            instance,
                            input,
                            StepProblem.Limit);
                    }
                }

                if (startedBranches.Count == 0)
                {
                    // With no branch to run the block goes on at once, as a decision does.
                    state = ProcessStarts.Running;
                    nextStep = block.Next;
                    output = new JsonObject { ["next"] = block.Next };
                    details = new JsonObject { ["step"] = step.Name, ["next"] = block.Next };
                    action = AuditActions.ProcessStepCompleted;
                    break;
                }

                // The paths start after this move. Starting them writes no audit record, and the block's resume writes its completion.
                state = ProcessStarts.Waiting;
                nextStep = step.Name;
                output = new JsonObject { ["state"] = ProcessStarts.Waiting };
                details = new JsonObject();
                action = null;
                break;
            case RepeatStepModel repeat:
                // A repeat on a path never gets here, since RequirePathStep refuses it. The kinds and options the engine does not run were refused above.
                if (!process.TryGetStep(repeat.Next, out _))
                {
                    throw Failure($"The process '{process.Name}' has no step '{repeat.Next}'.", instance, input);
                }

                IReadOnlyList<Guid?> items;
                if (repeat.Kind is "while" or "until")
                {
                    // A while repeat checks its condition before its first pass, and null counts as false. An until repeat always runs one pass.
                    // See docs/reference/process-execution.md#paths.
                    var runsFirst = true;
                    if (repeat.Kind == "while")
                    {
                        var whileResult = await evaluate(repeat.While!);
                        runsFirst = whileResult.Error is { } whileError
                            ? throw ExpressionFailure("while", repeat, whileError, instance, input)
                            : whileResult.Value is true;
                    }

                    items = runsFirst ? [null] : [];
                }
                else
                {
                    items = await PassItemsAsync(context, model, evaluate, repeat, entity, stored, limits.MaxRepeatItems, instance, input, cancellationToken);
                }

                if (items.Count > limits.MaxRepeatPasses)
                {
                    // Checked after the items limit and before any path is written, see docs/reference/process-execution.md#paths.
                    throw RepeatLimit(repeat, "Worker:MaxRepeatPasses", limits.MaxRepeatPasses, "passes", instance, input);
                }

                decision = null;
                if (items.Count == 0)
                {
                    // With no pass to run the repeat goes on at once, as a parallel block with no branch does. A repeat that gathers
                    // writes an empty list, see docs/reference/process-blocks.md#repeat-step.
                    if (repeat.Gather is not null)
                    {
                        variablesJson = InstanceVariables.WithList(process, instance.Variables, GatherVariable(process, repeat, instance, input), []).ToJsonString();
                    }

                    state = ProcessStarts.Running;
                    nextStep = repeat.Next;
                    output = new JsonObject { ["next"] = repeat.Next };
                    details = new JsonObject { ["step"] = step.Name, ["next"] = repeat.Next };
                    action = AuditActions.ProcessStepCompleted;
                    break;
                }

                // Only the passes that start at once count against the limit, not the passes waiting for their turn,
                // see docs/reference/process-execution.md#paths.
                var startNow = Math.Min(repeat.AtOnce ?? 1, items.Count);
                var livePaths = await ProcessPaths.CountLiveAsync(context.Transaction, instance.Id, cancellationToken);
                if (livePaths + startNow > limits.MaxPathsAtOnce)
                {
                    throw Failure(
                        $"The repeat '{repeat.Name}' would pass the limit Worker:MaxPathsAtOnce of {limits.MaxPathsAtOnce} paths at once.",
                        instance,
                        input,
                        StepProblem.Limit);
                }

                startedPasses = items;
                startedRepeat = repeat;
                state = ProcessStarts.Waiting;
                nextStep = step.Name;
                output = new JsonObject { ["state"] = ProcessStarts.Waiting };
                if (repeat.Kind is not ("while" or "until"))
                {
                    // A while or until repeat does not know how many passes it runs, see docs/reference/process-tables.md#history-output.
                    output["totalPasses"] = items.Count;
                }

                details = new JsonObject();
                action = null;
                break;
            case SetVariablesStepModel setStep:
                if (!TryFind(setStep.Next, out var afterSet))
                {
                    throw Failure($"The process '{process.Name}' has no step '{setStep.Next}'.", instance, input);
                }

                // The values are written in this step's move, see docs/reference/process-tables.md#process-instances. None goes to the output, an audit record or a log.
                variablesJson = (await SetVariablesAsync(evaluate, process, setStep, instance, input)).ToJsonString();
                state = ProcessStarts.Running;
                nextStep = afterSet.Name;
                decision = null;
                output = new JsonObject
                {
                    ["next"] = afterSet.Name,
                    ["variables"] = new JsonArray([.. setStep.Set.Select(assignment => (JsonNode?)JsonValue.Create(assignment.Variable))]),
                };
                details = new JsonObject { ["step"] = step.Name, ["next"] = afterSet.Name };
                action = AuditActions.ProcessStepCompleted;
                break;
            default:
                throw Failure($"The engine cannot run the step '{step.Name}' of type '{step.GetType().Name}'.", instance, input);
        }

        // A step of a path writes the path's row and never the instance's, so two paths never fight over one revision.
        var advanced = path is null
            ? await ProcessSteps.TryAdvanceAsync(context.Transaction, instance.Id, instance.Revision, state, nextStep, endResult, variablesJson, cancellationToken)
            : await ProcessPaths.TryAdvanceAsync(context.Transaction, path.Id, path.Revision, state, nextStep, cancellationToken);
        if (!advanced)
        {
            // The newer revision owns the instance now, so this item is discarded with no other write.
            LogStaleRevision(instance.Id, step.Name, instance.Revision);
            return;
        }

        foreach (var branch in startedBranches)
        {
            var started = Guid.CreateVersion7();
            await ProcessPaths.InsertAsync(context.Transaction, started, instance.Id, null, step.Name, branch.Name, branch.Start, cancellationToken);
            await WorkItemQueue.EnqueueAsync(
                context.Connection,
                context.Transaction,
                context.Item.TenantId,
                ProcessStarts.StepWorkItemKind,
                DateTimeOffset.UtcNow,
                cancellationToken,
                processInstanceId: instance.Id,
                pathId: started);
        }

        if (startedRepeat is not null)
        {
            // All the pass rows are written now, and the first passes run. The others wait with no step for their turn.
            var running = await ProcessPaths.InsertPassesAsync(
                context.Transaction, instance.Id, step.Name, startedPasses, Math.Min(startedRepeat.AtOnce ?? 1, startedPasses.Count), startedRepeat.Start, cancellationToken);
            foreach (var started in running)
            {
                await WorkItemQueue.EnqueueAsync(
                    context.Connection,
                    context.Transaction,
                    context.Item.TenantId,
                    ProcessStarts.StepWorkItemKind,
                    DateTimeOffset.UtcNow,
                    cancellationToken,
                    processInstanceId: instance.Id,
                    pathId: started);
            }
        }

        if (matchedEventId is { } usedEventId)
        {
            await ProcessEvents.InsertMatchAsync(context.Transaction, instance.Id, usedEventId, step.Name, cancellationToken);
        }

        if (state == ProcessStarts.Completed)
        {
            AxisMetrics.RecordInstanceEnded(context.Item.TenantId, model.Manifest.Name, process.Name, ProcessStarts.Completed);
        }

        // The child starts only once the instance is known to be current, so a stale step starts no
        // stray child. A start that cannot happen throws, which rolls back the move to waiting too.
        if (child is not null)
        {
            await StartChildAsync(context, model, instance, path, step.Name, child, input, cancellationToken);
        }

        // The record is written only once the instance is known to be current, so a stale step
        // writes nothing. A rejected write throws, which rolls back the instance's move too.
        AuditEntry? recordAudit = null;
        Record? updated = null;
        IReadOnlyList<EffectRecord> effects = [];
        var write = new RecordWriteContext(instance.AccountableUser, instance.DecisionTask, AuditActors.System);
        if (assignments is not null)
        {
            var result = await RecordCommands.SetAsync(context.Connection, model, entity!, instance.ReleaseId, write, stored!, assignments, instance.Now, cipher: Cipher(context), cancellationToken: cancellationToken);
            if (result is not { Outcome: RecordWriteOutcome.Written, Record: { } written })
            {
                LogRefusal(result, entity!.Id, instance.SubjectId);
                throw Failure($"The record update was rejected: {Describe(result)}", instance, input, StepProblem.WriteRefused);
            }

            await ComputedBackfill.MarkStaleWriteAsync(context.Connection, context.Transaction, context.Item.TenantId, model, entity!, instance.ReleaseId, cancellationToken);
            updated = written;
            changes = RunValues.Changes(model, entity!, stored!, written);
            effects = result.Effects;
            output["subjectVersion"] = written.Version;
            recordAudit = new AuditEntry(
                AuditActors.System,
                AuditActions.RecordUpdated,
                instance.ApplicationId,
                instance.SubjectEntityId,
                instance.SubjectId,
                instance.Id,
                new JsonObject
                {
                    ["version"] = written.Version,
                    ["fields"] = new JsonArray([.. assignments.Select(assignment => JsonValue.Create(assignment.Key.Name))]),
                });
        }

        Record? createdRecord = null;
        if (creation is not null)
        {
            var result = await RecordCommands.CreateFromAsync(
                context.Connection, model, created!, instance.ReleaseId, write, creation, AuditActors.System, instance.Now, cipher: Cipher(context), cancellationToken: cancellationToken);
            if (result is not { Outcome: RecordWriteOutcome.Written, Record: { } written })
            {
                LogRefusal(result, created!.Id, null);
                throw Failure($"The record create was rejected: {Describe(result)}", instance, input, StepProblem.WriteRefused);
            }

            await ComputedBackfill.MarkStaleWriteAsync(context.Connection, context.Transaction, context.Item.TenantId, model, created!, instance.ReleaseId, cancellationToken);
            createdRecord = written;
            output["recordId"] = written.Id;
            recordAudit = new AuditEntry(
                AuditActors.System,
                AuditActions.RecordCreated,
                instance.ApplicationId,
                created!.Id,
                written.Id,
                instance.Id,
                new JsonObject { ["version"] = written.Version });
        }

        if (tasks.Count > 0)
        {
            foreach (var task in tasks)
            {
                await ProcessTasks.InsertAsync(context.Transaction, task, cancellationToken);

                // Escalations count from the step's time too. They are queued by their time, before the
                // deadline, so a scenario that runs items in queue order passes them in the order of time.
                // Each task of a group has its own.
                foreach (var (escalation, index) in taskEscalations
                    .Select((escalation, index) => (escalation, index))
                    .OrderBy(pair => pair.escalation.After))
                {
                    await WorkItemQueue.EnqueueAsync(
                        context.Connection,
                        context.Transaction,
                        context.Item.TenantId,
                        ProcessStarts.TaskEscalateWorkItemKind,
                        instance.Now + escalation.After,
                        cancellationToken,
                        processInstanceId: instance.Id,
                        taskId: task.Id,
                        escalation: index);
                }
            }

            if (taskDeadline is not null)
            {
                // The deadline counts from the step's time, as the due date does, so a scenario's clock decides it.
                // A group's deadline sits on its first task by id, see docs/reference/task-api.md#a-task-for-several-people.
                await WorkItemQueue.EnqueueAsync(
                    context.Connection,
                    context.Transaction,
                    context.Item.TenantId,
                    ProcessStarts.TaskDeadlineWorkItemKind,
                    instance.Now + taskDeadline.After,
                    cancellationToken,
                    processInstanceId: instance.Id,
                    taskId: tasks.MinBy(candidate => candidate.Id.ToString("D"), StringComparer.Ordinal)!.Id);
            }
        }

        if (call is not null)
        {
            if (restagesCall)
            {
                await ConnectorCalls.RestageAsync(context.Transaction, call, cancellationToken);
            }
            else
            {
                await ConnectorCalls.InsertAsync(context.Transaction, call, cancellationToken);
            }
        }

        if (packageCall is not null)
        {
            if (restagesPackageCall)
            {
                await PackageCalls.RestageAsync(context.Transaction, packageCall, cancellationToken);
            }
            else
            {
                await PackageCalls.InsertAsync(context.Transaction, packageCall, cancellationToken);
            }
        }

        if (occurrence is not null && raisedEvent is not null)
        {
            var activeRelease = await models.FindActiveAsync(context, instance.ApplicationId, cancellationToken);
            await EventRaiser.RaiseAsync(
                context.Transaction,
                context.Item.TenantId,
                model,
                instance.ReleaseId,
                raisedEvent,
                occurrence.Id,
                occurrence.SubjectId,
                occurrence.Payload,
                instance.Id,
                occurrence.AccountableUser,
                activeRelease,
                logger,
                cancellationToken);
        }

        // A notification with no recipient has no in-app row.
        if (notification is not null && step is NotifyStepModel { Channels: var channels } && ProcessNotifications.ShouldStore(notification, channels))
        {
            await ProcessNotifications.InsertAsync(context.Transaction, notification, cancellationToken);
        }

        if (notification is not null && step is NotifyStepModel emailStep && emailStep.Channels.Contains(ProcessNotifications.EmailChannel, StringComparer.Ordinal))
        {
            await ProcessEmails.StageAsync(
                context,
                model,
                tenants,
                instance.Id,
                emailStep.Name,
                notification,
                userId => LogNoEmailAddress(emailStep.Name, instance.Id, userId),
                cancellationToken);
        }

        await ProcessSteps.InsertHistoryAsync(
            context.Transaction,
            new StepOccurrence(instance.Id, step.Name, instance.Revision, input, output, decision, null, instance.Now, Read: read, Changes: changes, Notified: notified, PathId: path?.Id),
            cancellationToken);
        if (recordAudit is not null)
        {
            await AuditRecords.AppendAsync(context.Transaction, recordAudit, cancellationToken);
        }

        if (updated is not null && active is { } activeNow)
        {
            await DataChangeTriggerStarts.StartAfterUpdateAsync(
                context.Transaction,
                context.Item.TenantId,
                activeNow.Model,
                activeNow.ReleaseId,
                instance.ReleaseId,
                entity!,
                stored!,
                updated,
                [],
                write,
                logger,
                cancellationToken);
        }

        await EffectRecordWrites.AppendAsync(
            context.Transaction,
            context.Item.TenantId,
            active?.Model,
            active?.ReleaseId ?? instance.ReleaseId,
            instance.ReleaseId,
            instance.ApplicationId,
            instance.Id,
            AuditActors.System,
            effects,
            write,
            logger,
            cancellationToken);

        if (createdRecord is not null && active is { } activeAfterCreate)
        {
            await DataChangeTriggerStarts.StartAfterCreateAsync(
                context.Transaction,
                context.Item.TenantId,
                activeAfterCreate.Model,
                activeAfterCreate.ReleaseId,
                instance.ReleaseId,
                created!,
                createdRecord,
                write,
                logger,
                cancellationToken);
        }

        if (action is not null)
        {
            await AuditRecords.AppendAsync(
                context.Transaction,
                new AuditEntry(AuditActors.System, action, instance.ApplicationId, instance.SubjectEntityId, instance.SubjectId, instance.Id, details),
                cancellationToken);
        }

        if (state == ProcessStarts.Completed && instance.ParentInstanceId is not null)
        {
            // The parent waits on this child, so its resume item is queued with the end.
            await WorkItemQueue.EnqueueAsync(
                context.Connection,
                context.Transaction,
                context.Item.TenantId,
                ProcessStarts.ProcessResumeWorkItemKind,
                DateTimeOffset.UtcNow,
                cancellationToken,
                processInstanceId: instance.Id);
        }

        if (state == ProcessStarts.Running)
        {
            await WorkItemQueue.EnqueueAsync(
                context.Connection,
                context.Transaction,
                context.Item.TenantId,
                ProcessStarts.StepWorkItemKind,
                DateTimeOffset.UtcNow,
                cancellationToken,
                processInstanceId: instance.Id,
                pathId: path?.Id);
        }

        if (timerDueAt is { } timerDue)
        {
            // The item resumes the instance, or the path it names, only while it waits at the revision this step left.
            await WorkItemQueue.EnqueueAsync(
                context.Connection,
                context.Transaction,
                context.Item.TenantId,
                ProcessStarts.TimerWorkItemKind,
                timerDue,
                cancellationToken,
                processInstanceId: instance.Id,
                pathId: path?.Id,
                revision: instance.Revision + 1);
        }

        if (call is not null)
        {
            await WorkItemQueue.EnqueueAsync(
                context.Connection,
                context.Transaction,
                context.Item.TenantId,
                ProcessStarts.ConnectorCallWorkItemKind,
                DateTimeOffset.UtcNow,
                cancellationToken,
                processInstanceId: instance.Id,
                connectorCallId: call.Id);
        }

        // A customer-hosted runner takes the call, so no item is queued, see docs/reference/connector-and-package-calls.md#staging-a-package-call.
        if (packageCall is not null && packageCallQueued)
        {
            await WorkItemQueue.EnqueueAsync(
                context.Connection,
                context.Transaction,
                context.Item.TenantId,
                ProcessStarts.PackageCallWorkItemKind,
                DateTimeOffset.UtcNow,
                cancellationToken,
                processInstanceId: instance.Id,
                packageCallId: packageCall.Id);
        }
    }

    /// <summary>
    /// A <c>repeat</c> step on the main line runs only the kinds <c>forEach</c> over a child collection or a <c>references</c> field, <c>times</c>,
    /// <c>while</c> and <c>until</c>, with no <c>stopWhen</c> or <c>waitBetween</c>. Any other repeat fails the step with a fixed text that has no problem code, as a nested block does,
    /// see <c>docs/reference/process-blocks.md#repeat-step</c>.
    /// </summary>
    private static void RequireRunnableRepeat(RepeatStepModel repeat, LoadedInstance instance, JsonObject input)
    {
        if (repeat.Kind is not ("forEach" or "times" or "while" or "until"))
        {
            throw Failure($"The engine does not run the repeat '{repeat.Name}' of kind '{repeat.Kind}' yet.", instance, input);
        }

        if (repeat.ForEachDataSource is not null)
        {
            throw Failure($"The engine does not run the repeat '{repeat.Name}' over a data source yet.", instance, input);
        }

        if (repeat.StopWhen is not null)
        {
            throw Failure($"The engine does not run the option 'stopWhen' of the repeat '{repeat.Name}' yet.", instance, input);
        }

        if (repeat.WaitBetween is not null)
        {
            throw Failure($"The engine does not run the option 'waitBetween' of the repeat '{repeat.Name}' yet.", instance, input);
        }
    }

    /// <summary>
    /// The pass a step of a <c>repeat</c> body runs on, or null on the main line and in a branch. Its item is the id the path row holds, of a record
    /// of the child or referenced entity of the repeat's <c>forEach</c> field.
    /// </summary>
    private static ExpressionPass? PassOf(ApplicationModel model, ProcessModel process, LoadedPath? path, LoadedInstance instance)
    {
        if (path is not { Pass: { } number } || FindBlock(process, path) is not RepeatStepModel repeat)
        {
            return null;
        }

        EntityModel? itemEntity = null;
        if (repeat.ForEachField is { } fieldName
            && instance.SubjectEntityId is { } entityId
            && model.FindEntity(entityId) is { } subjectEntity
            && subjectEntity.TryGetField(fieldName, out var field)
            && field.Target is { } target)
        {
            itemEntity = model.FindEntity(target.Id);
        }

        return new ExpressionPass(repeat.As, number, itemEntity, path.Item);
    }

    /// <summary>
    /// Reads the items of a <c>repeat</c> step once, one for each pass: the ids of the rows of a child collection in position order, the ids of a
    /// <c>references</c> field in the order written, or null for each pass of <c>times</c>. A <c>times</c> expression that gives null or a number below 1
    /// gives no pass, and one that fails at run time fails the step. See <c>docs/reference/process-blocks.md#repeat-step</c>.
    /// </summary>
    private static async Task<IReadOnlyList<Guid?>> PassItemsAsync(
        WorkItemContext context,
        ApplicationModel model,
        Func<ExpressionModel, Task<ExpressionEvaluationResult>> evaluate,
        RepeatStepModel repeat,
        EntityModel? subjectEntity,
        Record? subject,
        int maxItems,
        LoadedInstance instance,
        JsonObject input,
        CancellationToken cancellationToken)
    {
        if (repeat.Kind == "times")
        {
            var result = await evaluate(repeat.Times!);
            if (result.Error is { } error)
            {
                throw ExpressionFailure("times", repeat, error, instance, input);
            }

            var number = result.Value is long count ? count : 0;

            // Checked before the list is built, so a huge number allocates nothing, see docs/reference/process-execution.md#paths.
            return number > maxItems
                ? throw RepeatLimit(repeat, "Worker:MaxRepeatItems", maxItems, "items", instance, input)
                : [.. Enumerable.Repeat<Guid?>(null, (int)Math.Max(number, 0))];
        }

        if (subjectEntity is null || subject is null)
        {
            throw Failure($"The repeat '{repeat.Name}' needs a subject.", instance, input);
        }

        if (repeat.ForEachField is not { } fieldName || !subjectEntity.TryGetField(fieldName, out var field) || field.Type is not (FieldType.ChildCollection or FieldType.References))
        {
            throw Failure($"The entity '{subjectEntity.Name}' has no child collection or references field '{repeat.ForEachField}'.", instance, input);
        }

        if (field.Type == FieldType.ChildCollection)
        {
            var child = model.FindEntity(field.Target!.Id)
                ?? throw Failure($"The release has no entity '{field.Target.Id}'.", instance, input);
            var rowIds = await RecordQueries.ReadRowIdsAsync(context.Connection, child, subject.Id, cancellationToken);
            return rowIds.Count > maxItems
                ? throw RepeatLimit(repeat, "Worker:MaxRepeatItems", maxItems, "items", instance, input)
                : [.. rowIds.Select(id => (Guid?)id)];
        }

        var ids = new List<Guid?>();
        foreach (var node in subject.Values.GetValueOrDefault(field.Name) as JsonArray ?? [])
        {
            ids.Add(node is JsonValue value && value.TryGetValue<string>(out var text) && Guid.TryParse(text, out var parsed)
                ? parsed
                : throw Failure($"The references field '{field.Name}' of the repeat '{repeat.Name}' holds a value that is no record id.", instance, input));
        }

        return ids.Count > maxItems
            ? throw RepeatLimit(repeat, "Worker:MaxRepeatItems", maxItems, "items", instance, input)
            : ids;
    }

    /// <summary>The failure of a <c>repeat</c> step that would pass a repeat limit, with the problem <c>limit</c> and a fixed text.</summary>
    private static ProcessStepException RepeatLimit(RepeatStepModel repeat, string setting, int value, string unit, LoadedInstance instance, JsonObject input) =>
        Failure($"The repeat '{repeat.Name}' would pass the limit {setting} of {value} {unit}.", instance, input, StepProblem.Limit);

    /// <summary>
    /// Works out what a <c>subProcess</c> step starts: the child process in the pinned release, the
    /// record it runs for and the parameter values of a child without a subject. A child with a subject
    /// runs for the record <c>subject</c> gives, or for the parent's own record when it is left out. A
    /// record other than the parent's is locked and read as a trigger start reads it, with its pending
    /// computed fields computed by the active release when the child has a start condition. A missing
    /// record fails the step with a fixed text that names no value.
    /// </summary>
    private async Task<PendingChild> PrepareChildAsync(
        WorkItemContext context,
        ApplicationModel model,
        SubProcessStepModel step,
        LoadedInstance instance,
        Record? parentRecord,
        Func<ExpressionModel, Task<ExpressionEvaluationResult>> evaluate,
        JsonObject input,
        CancellationToken cancellationToken)
    {
        var childProcess = model.Processes.FirstOrDefault(candidate => candidate.Id == step.ProcessId)
            ?? throw Failure($"The release has no process '{step.Process}'.", instance, input);
        var childId = Guid.CreateVersion7();
        if (childProcess.Entity is not { } reference)
        {
            var parameters = new JsonObject();
            foreach (var parameter in step.Parameters)
            {
                var result = await evaluate(parameter.Value);
                if (result.Error is { } error)
                {
                    throw ExpressionFailure($"parameter '{parameter.Parameter}'", step, error, instance, input);
                }

                parameters[parameter.Parameter] = ToJson(result.Value, $"parameter '{parameter.Parameter}'", step, instance, input);
            }

            return new PendingChild(childId, childProcess, null, null, null, parameters);
        }

        var childEntity = model.FindEntity(reference.Id)
            ?? throw Failure($"The release has no entity '{reference.Name}'.", instance, input);
        if (step.Subject is null)
        {
            // The child runs for the parent's own record, which the step has already read.
            if (instance.SubjectId is not { } ownId || instance.SubjectEntityId != childEntity.Id || parentRecord is null)
            {
                throw Failure($"The step '{step.Name}' needs a subject.", instance, input);
            }

            return new PendingChild(childId, childProcess, childEntity, ownId, parentRecord, null);
        }

        var given = await evaluate(step.Subject);
        if (given.Error is { } subjectError)
        {
            throw ExpressionFailure("subject", step, subjectError, instance, input);
        }

        if (given.Value is not Guid givenId)
        {
            throw Failure($"The subject of the step '{step.Name}' gave no record of '{childEntity.Name}'.", instance, input);
        }

        var subjectId = givenId;
        if (instance.SubjectId == subjectId && instance.SubjectEntityId == childEntity.Id && parentRecord is not null)
        {
            return new PendingChild(childId, childProcess, childEntity, subjectId, parentRecord, null);
        }

        // The lock makes the read below and the start condition see the latest version, as for a trigger start.
        var noRecord = $"The step '{step.Name}' found no record of '{childEntity.Name}' to start the process '{childProcess.Name}' for.";
        if (!await RecordCommands.LockAsync(context.Connection, childEntity, subjectId, cancellationToken)
            || await RecordQueries.GetAsync(context.Connection, model, childEntity, subjectId, Cipher(context), cancellationToken) is not { } stored)
        {
            throw Failure(noRecord, instance, input);
        }

        if (childProcess.StartCondition is not null
            && await models.FindActiveAsync(context, instance.ApplicationId, cancellationToken) is { } active)
        {
            stored = await PendingComputedReads.ApplyAsync(context.Connection, context.Transaction, active.Model, childEntity, stored, cancellationToken, model);
        }

        return new PendingChild(childId, childProcess, childEntity, subjectId, stored, null);
    }

    /// <summary>
    /// Starts the child of a <c>subProcess</c> step on the release the parent is pinned to. A child that
    /// already runs for the record, or whose start condition is not true, fails the step with a fixed
    /// text that names the step and the process, never a value.
    /// </summary>
    private static async Task StartChildAsync(
        WorkItemContext context,
        ApplicationModel model,
        LoadedInstance instance,
        LoadedPath? path,
        string stepName,
        PendingChild child,
        JsonObject input,
        CancellationToken cancellationToken)
    {
        var started = await ProcessStarter.StartChildAsync(
            context.Connection,
            context.Transaction,
            context.Item.TenantId,
            model,
            instance.ReleaseId,
            child.Process,
            child.Entity,
            child.SubjectId,
            child.Subject,
            child.Parameters,
            child.Id,
            instance.Id,
            stepName,
            path?.Id,
            model.Processes.First(parent => parent.Id == instance.ProcessId).Name,
            instance.AccountableUser,
            instance.DecisionTask,
            cancellationToken);
        if (started.Outcome == ProcessStartOutcome.AlreadyRunning)
        {
            throw Failure($"The step '{stepName}' cannot start the process '{child.Process.Name}': it already runs for the record.", instance, input);
        }

        if (started.Outcome == ProcessStartOutcome.ConditionFailed)
        {
            throw Failure($"The step '{stepName}' cannot start the process '{child.Process.Name}': its start condition is not true.", instance, input);
        }
    }

    /// <summary>
    /// Takes the first branch whose <c>when</c> is true, or <c>otherwise</c>. A <c>when</c> that
    /// gives null counts as false, and one that fails at run time fails the step.
    /// </summary>
    private static async Task<(string Decision, string Next)> DecideAsync(
        Func<ExpressionModel, Task<ExpressionEvaluationResult>> evaluate,
        DecisionStepModel step,
        LoadedInstance instance,
        JsonObject input)
    {
        for (var index = 0; index < step.Branches.Count; index++)
        {
            var branch = step.Branches[index];
            var result = await evaluate(branch.When);
            if (result.Error is { } error)
            {
                throw ExpressionFailure($"when of branch {index}", step, error, instance, input);
            }

            if (result.Value is true)
            {
                return (index.ToString(CultureInfo.InvariantCulture), branch.Next);
            }
        }

        return (Otherwise, step.Otherwise);
    }

    /// <summary>
    /// Finds the earliest unused occurrence of any of the step's events about the subject record whose
    /// entry's <c>when</c> is true, with that entry, or <see langword="null"/> when there is none. An
    /// occurrence whose <c>when</c> is false or fails on its payload is no match, as a trigger skips it, and
    /// does not fail the step. <paramref name="awaited"/> holds the release's event of each entry, in order.
    /// </summary>
    private static async Task<(StoredEvent Occurrence, WaitEventEntryModel Entry)?> FindMatchAsync(
        WorkItemContext context,
        ApplicationModel model,
        WaitEventStepModel step,
        List<EventModel> awaited,
        LoadedInstance instance,
        CancellationToken cancellationToken)
    {
        var candidates = await ProcessEvents.FindUnmatchedAsync(
            context.Transaction,
            instance.Id,
            instance.ApplicationId,
            awaited[0].Entity.Id,
            instance.SubjectId!.Value,
            step.Events.Select(entry => entry.Event).ToList(),
            cancellationToken);
        foreach (var candidate in candidates)
        {
            var index = step.Events
                .Select((entry, position) => (entry, position))
                .First(pair => string.Equals(pair.entry.Event, candidate.Event, StringComparison.OrdinalIgnoreCase))
                .position;
            var entry = step.Events[index];
            if (entry.When is not { } when
                || await EventTriggerStarts.EvaluateWhenAsync(context.Connection, model.TimeZone, awaited[index], candidate, when, cancellationToken) is null)
            {
                return (candidate, entry);
            }
        }

        return null;
    }

    /// <summary>
    /// Evaluates the <c>until</c> of a timer step. A time in the past is due at once. An <c>until</c>
    /// that fails at run time, or gives null, fails the step.
    /// </summary>
    private static async Task<DateTimeOffset> UntilAsync(
        Func<ExpressionModel, Task<ExpressionEvaluationResult>> evaluate,
        TimerStepModel step,
        LoadedInstance instance,
        JsonObject input)
    {
        var result = await evaluate(step.Until!);
        if (result.Error is { } error)
        {
            throw ExpressionFailure("until", step, error, instance, input);
        }

        return result.Value is DateTimeOffset time
            ? time
            : throw Failure($"The until of the timer step '{step.Name}' gave no time.", instance, input);
    }

    /// <summary>
    /// Evaluates the value of each field of <paramref name="target"/> that an <c>updateRecord</c> or
    /// <c>createRecord</c> operation sets, in the entity's declaration order. A value that fails at
    /// run time fails the step.
    /// </summary>
    private static async Task<List<KeyValuePair<FieldModel, object?>>> EvaluateAsync(
        Func<ExpressionModel, Task<ExpressionEvaluationResult>> evaluate,
        IReadOnlyList<RecordAssignmentModel> set,
        EntityModel target,
        ProcessStepModel step,
        LoadedInstance instance,
        JsonObject input)
    {
        var values = new List<KeyValuePair<FieldModel, object?>>();
        foreach (var assignment in set)
        {
            if (!target.TryGetField(assignment.Field, out var field))
            {
                throw Failure($"The entity '{target.Name}' has no field '{assignment.Field}'.", instance, input);
            }

            var result = await evaluate(assignment.Value);
            if (result.Error is { } error)
            {
                throw ExpressionFailure($"value of the field '{field.Name}'", step, error, instance, input);
            }

            values.Add(KeyValuePair.Create(field, result.Value));
        }

        return values;
    }

    /// <summary>The list variable a <c>repeat</c> with <c>gather</c> writes, found by its name ignoring letter case.</summary>
    private static ProcessVariableModel GatherVariable(ProcessModel process, RepeatStepModel repeat, LoadedInstance instance, JsonObject input)
    {
        var into = repeat.Gather!.Into;
        return process.Variables.FirstOrDefault(candidate => string.Equals(candidate.Name, into, StringComparison.OrdinalIgnoreCase))
            ?? throw Failure($"The process '{process.Name}' has no variable '{into}'.", instance, input);
    }

    /// <summary>
    /// Evaluates the value of each variable a <c>setVariables</c> step sets, in order, and returns the instance's variables with them
    /// written, see <see href="docs/reference/processes.md#variables">variables</see>. A value that fails at run time fails the step, and
    /// then no variable is written.
    /// </summary>
    private static async Task<JsonObject> SetVariablesAsync(
        Func<ExpressionModel, Task<ExpressionEvaluationResult>> evaluate,
        ProcessModel process,
        SetVariablesStepModel step,
        LoadedInstance instance,
        JsonObject input)
    {
        var values = new List<(ProcessVariableModel Variable, object? Value)>();
        foreach (var assignment in step.Set)
        {
            var variable = process.Variables.FirstOrDefault(candidate => string.Equals(candidate.Name, assignment.Variable, StringComparison.OrdinalIgnoreCase))
                ?? throw Failure($"The process '{process.Name}' has no variable '{assignment.Variable}'.", instance, input);
            var result = await evaluate(assignment.Value);
            if (result.Error is { } error)
            {
                throw ExpressionFailure($"value of the variable '{variable.Name}'", step, error, instance, input);
            }

            values.Add((variable, result.Value));
        }

        return InstanceVariables.Merge(process, instance.Variables, values)
            ?? throw Failure($"A value of the step '{step.Name}' does not fit its variable.", instance, input);
    }

    /// <summary>
    /// Resolves the assignee of a task step: the user id its <c>user</c> expression gives, or its role
    /// name. A <c>user</c> expression that fails at run time, or gives no non-blank text, fails the step.
    /// </summary>
    private static async Task<(string Kind, string Assignee)> AssignAsync(
        Func<ExpressionModel, Task<ExpressionEvaluationResult>> evaluate,
        TaskStepModel step,
        LoadedInstance instance,
        JsonObject input)
    {
        if (step.Assignee.User is not { } user)
        {
            return (ProcessTasks.RoleAssignee, step.Assignee.Role!);
        }

        var result = await evaluate(user);
        if (result.Error is { } error)
        {
            throw ExpressionFailure("assignee of the task step", step, error, instance, input);
        }

        if (result.Value is not string id || string.IsNullOrWhiteSpace(id))
        {
            throw Failure($"The assignee of the task step '{step.Name}' gave no user.", instance, input);
        }

        return (ProcessTasks.UserAssignee, id);
    }

    /// <summary>
    /// The distinct user ids of the people of a task for several people, in the order they first appear. It evaluates
    /// <c>users.user</c> over each row of the child collection, or over each record a <c>references</c> field
    /// links. A user id that is null or blank, a <c>users.user</c> that fails and an empty <c>from</c> fail the step,
    /// see <c>docs/reference/task-api.md#a-task-for-several-people</c>. Ids are compared exactly, letter case included.
    /// </summary>
    private async Task<IReadOnlyList<string>> PeopleAsync(
        WorkItemContext context,
        ApplicationModel model,
        EntityModel subjectEntity,
        Record subject,
        TaskStepModel step,
        TaskUsersModel users,
        RowSource rows,
        LoadedInstance instance,
        JsonObject input,
        CancellationToken cancellationToken)
    {
        if (!subjectEntity.TryGetField(users.From, out var field) || field.Type is not (FieldType.ChildCollection or FieldType.References))
        {
            throw Failure($"The entity '{subjectEntity.Name}' has no child collection or references field '{users.From}'.", instance, input);
        }

        var evaluators = new List<Func<ExpressionModel, Task<ExpressionEvaluationResult>>>();
        if (field.Type == FieldType.ChildCollection)
        {
            evaluators.AddRange(await rows(field.Name));
        }
        else
        {
            var target = model.FindEntity(field.Target!.Id)
                ?? throw Failure($"The release has no entity '{field.Target.Id}'.", instance, input);
            foreach (var node in subject.Values.GetValueOrDefault(field.Name) as JsonArray ?? [])
            {
                var linkedId = node is JsonValue value && value.TryGetValue<string>(out var text) && Guid.TryParse(text, out var parsed)
                    ? parsed
                    : throw Failure($"The references field '{field.Name}' of the step '{step.Name}' holds a value that is no record id.", instance, input);
                var linked = await RecordQueries.GetAsync(context.Connection, model, target, linkedId, Cipher(context), cancellationToken)
                    ?? throw Failure($"No record of '{target.Name}' has the id '{linkedId}'.", instance, input);
                evaluators.Add(expression => RecordExpressions.EvaluateAsync(context.Connection, model, target, linked, expression, instance.Now, cancellationToken));
            }
        }

        if (evaluators.Count == 0)
        {
            throw Failure($"The task step '{step.Name}' has no people, because '{field.Name}' is empty.", instance, input);
        }

        var seen = new HashSet<string>(StringComparer.Ordinal);
        var people = new List<string>();
        for (var index = 0; index < evaluators.Count; index++)
        {
            var result = await evaluators[index](users.User);
            if (result.Error is { } error)
            {
                throw ExpressionFailure("user of the people", step, error, instance, input);
            }

            if (result.Value is not string id || string.IsNullOrWhiteSpace(id))
            {
                throw Failure($"The people of the task step '{step.Name}' gave no user for item {index} of '{field.Name}'.", instance, input);
            }

            if (seen.Add(id))
            {
                people.Add(id);
            }
        }

        return people;
    }

    /// <summary>Finds the connector and the operation a <c>callConnector</c> step names, ignoring letter case.</summary>
    private static (ConnectorModel Connector, ConnectorOperationModel Operation) FindOperation(
        ApplicationModel model,
        CallConnectorStepModel step,
        LoadedInstance instance,
        JsonObject input)
    {
        var connector = model.Connectors.FirstOrDefault(candidate => string.Equals(candidate.Name, step.Connector, StringComparison.OrdinalIgnoreCase))
            ?? throw Failure($"The release has no connector '{step.Connector}'.", instance, input);
        var operation = connector.Operations.FirstOrDefault(candidate => string.Equals(candidate.Name, step.Operation, StringComparison.OrdinalIgnoreCase))
            ?? throw Failure($"The connector '{connector.Name}' has no operation '{step.Operation}'.", instance, input);
        return (connector, operation);
    }

    /// <summary>
    /// Evaluates each input of a <c>callConnector</c> or package operation step, in the step's
    /// order, into the body the call stores. Each input says whether the operation requires it. Dates and date-times take the record API's text forms, and an optional input
    /// that gives null is stored as null. An <c>object</c> input becomes a JSON object of its nested inputs.
    /// A <c>list</c> input becomes an array with one object for each stored row of its child collection, in position order,
    /// each evaluated over that row, which <paramref name="rows"/> reads. An input that fails at run time, or a required input that
    /// gives null, fails the step with the nested path of the input, such as <c>lines/1/sku</c>, and never its value.
    /// </summary>
    private static Task<JsonObject> StageAsync(
        Func<ExpressionModel, Task<ExpressionEvaluationResult>> evaluate,
        ProcessStepModel step,
        IReadOnlyList<ConnectorInputModel> inputs,
        RowSource? rows,
        LoadedInstance instance,
        JsonObject input) =>
        StageAsync(evaluate, step, inputs, rows, instance, input, null);

    private static async Task<JsonObject> StageAsync(
        Func<ExpressionModel, Task<ExpressionEvaluationResult>> evaluate,
        ProcessStepModel step,
        IReadOnlyList<ConnectorInputModel> inputs,
        RowSource? rows,
        LoadedInstance instance,
        JsonObject input,
        string? pointer)
    {
        var body = new JsonObject();
        foreach (var mapping in inputs)
        {
            var path = pointer is null ? mapping.Input : $"{pointer}/{mapping.Input}";
            if (mapping.Value is { } value)
            {
                var result = await evaluate(value);
                if (result.Error is { } error)
                {
                    throw ExpressionFailure($"input '{path}'", step, error, instance, input);
                }

                if (result.Value is null && mapping.Required)
                {
                    throw Failure($"The required input '{path}' of the step '{step.Name}' gave no value.", instance, input);
                }

                body[mapping.Input] = ToJson(result.Value, $"input '{path}'", step, instance, input);
            }
            else if (mapping.From is { } collection)
            {
                if (rows is null)
                {
                    throw Failure($"The input '{path}' of the step '{step.Name}' needs a subject.", instance, input);
                }

                var items = new JsonArray();
                var evaluators = await rows(collection);
                for (var index = 0; index < evaluators.Count; index++)
                {
                    items.Add(await StageAsync(evaluators[index], step, mapping.Fields, rows, instance, input, $"{path}/{index}"));
                }

                body[mapping.Input] = items;
            }
            else
            {
                body[mapping.Input] = await StageAsync(evaluate, step, mapping.Fields, rows, instance, input, path);
            }
        }

        return body;
    }

    /// <summary>
    /// The evaluators of the stored rows of a child collection of the subject, in position order. Each evaluates an
    /// expression over one row, whose values the step already read with the subject and which carry the pending
    /// computed values of the active release. The ids come from one more query, matched to the rows by position,
    /// as an expression may use <c>id</c>.
    /// </summary>
    private static async Task<IReadOnlyList<Func<ExpressionModel, Task<ExpressionEvaluationResult>>>> ReadRowsAsync(
        WorkItemContext context,
        ApplicationModel model,
        EntityModel subjectEntity,
        Record subject,
        string collection,
        LoadedInstance instance,
        ProcessStepModel step,
        JsonObject input,
        CancellationToken cancellationToken)
    {
        var field = subjectEntity.Fields.FirstOrDefault(candidate =>
            candidate.Type == FieldType.ChildCollection && string.Equals(candidate.Name, collection, StringComparison.OrdinalIgnoreCase))
            ?? throw Failure($"The entity '{subjectEntity.Name}' has no child collection '{collection}'.", instance, input);
        var child = model.FindEntity(field.Target!.Id)
            ?? throw Failure($"The release has no entity '{field.Target.Id}'.", instance, input);
        var rows = subject.Values.GetValueOrDefault(field.Name) as JsonArray ?? [];
        var ids = await RecordQueries.ReadRowIdsAsync(context.Connection, child, subject.Id, cancellationToken);
        if (ids.Count != rows.Count)
        {
            throw Failure($"The child collection '{collection}' changed while the step '{step.Name}' read it.", instance, input);
        }

        var evaluators = new List<Func<ExpressionModel, Task<ExpressionEvaluationResult>>>(rows.Count);
        for (var index = 0; index < rows.Count; index++)
        {
            var values = new Dictionary<string, JsonNode?>(StringComparer.Ordinal);
            foreach (var (name, value) in rows[index]!.AsObject())
            {
                values[name] = value?.DeepClone();
            }

            var row = new Record(ids[index], subject.Version, values, new Dictionary<string, JsonNode>());
            evaluators.Add(expression => RecordExpressions.EvaluateAsync(context.Connection, model, child, row, expression, instance.Now, cancellationToken));
        }

        return evaluators;
    }

    /// <summary>
    /// Evaluates each payload field of a <c>raiseEvent</c> step, in the event's declaration order,
    /// into the payload the occurrence stores. Dates and date-times take the record API's text
    /// forms, and a field that gives null is stored as null. A field that fails at run time fails
    /// the step.
    /// </summary>
    private static async Task<JsonObject> PayloadAsync(
        Func<ExpressionModel, Task<ExpressionEvaluationResult>> evaluate,
        RaiseEventStepModel step,
        LoadedInstance instance,
        JsonObject input)
    {
        var payload = new JsonObject();
        foreach (var field in step.Fields)
        {
            var result = await evaluate(field.Value);
            if (result.Error is { } error)
            {
                throw ExpressionFailure($"payload field '{field.Field}'", step, error, instance, input);
            }

            payload[field.Field] = ToJson(result.Value, $"field '{field.Field}'", step, instance, input);
        }

        return payload;
    }

    /// <summary>
    /// A value an expression gave, in the record API's JSON form. <paramref name="name"/> names
    /// what gave it, such as <c>input 'amount'</c>, for the error of a value with no JSON form.
    /// </summary>
    private static JsonValue? ToJson(object? value, string name, ProcessStepModel step, LoadedInstance instance, JsonObject input) =>
        ProcessNotifications.TryToJson(value, out var json)
            ? json
            : throw Failure($"The {name} of the step '{step.Name}' gave a value of type '{value!.GetType().Name}'.", instance, input);

    /// <summary>
    /// Each error of a rejected record write as its pointer and messages, such as <c>/values/amount: request.amountNegative</c>,
    /// or the outcome when it has none. A write that a module contract refused ends with its named point, such as
    /// <c>(named point Request/transitions/submit)</c>.
    /// </summary>
    internal static string Describe(RecordWriteResult result)
    {
        var text = result.Errors is { Count: > 0 } errors
            ? string.Join(", ", errors.Select(error => $"{error.Key}: {string.Join(" ", error.Value)}"))
            : result.Outcome.ToString();
        return result.Point is { } point ? $"{text} (named point {point})" : text;
    }

    /// <summary>Logs the refusal of a module contract with its named point and record, as a record API refusal is.</summary>
    private void LogRefusal(RecordWriteResult result, Guid entityId, Guid? recordId)
    {
        if (result.Outcome is RecordWriteOutcome.LifecycleRefused or RecordWriteOutcome.EffectRefused)
        {
            RecordLifecycleLog.Refused(logger, entityId, result.Point, recordId);
        }
    }

    private static ProcessStepException ExpressionFailure(string part, ProcessStepModel step, ExpressionRuntimeError error, LoadedInstance instance, JsonObject input) =>
        Failure($"The {part} of the step '{step.Name}' failed: {error.Kind}.", instance, input, StepProblem.ExpressionFailed);

    private static string TypeName(Exception exception) => exception.GetType().FullName ?? exception.GetType().Name;

    private static ProcessStepException Failure(string message, LoadedInstance instance, JsonObject input, StepProblem? problem = null, Exception? innerException = null) =>
        new(message, instance.Step, instance.Revision, instance.Now, input, problem, innerException);

    /// <summary>Reads the stored rows of a child collection of the subject, by its declared name, as one evaluator for each row.</summary>
    private delegate Task<IReadOnlyList<Func<ExpressionModel, Task<ExpressionEvaluationResult>>>> RowSource(string collection);

    /// <summary>The child a <c>subProcess</c> step starts: its new instance id, its process, and its record or parameter values.</summary>
    private sealed record PendingChild(Guid Id, ProcessModel Process, EntityModel? Entity, Guid? SubjectId, Record? Subject, JsonObject? Parameters);

    [LoggerMessage(LogLevel.Information, "Step {Step} of process instance {InstanceId} sends no email to user {UserId}, who has no profile or no email.")]
    private partial void LogNoEmailAddress(string step, Guid instanceId, string userId);

    [LoggerMessage(LogLevel.Warning, "Step work item {ItemId} names no process instance, so it was discarded.")]
    private partial void LogNoInstance(Guid itemId);

    [LoggerMessage(LogLevel.Warning, "Process instance {InstanceId} is missing or not running (state {State}), so its step work item was discarded.")]
    private partial void LogNotRunning(Guid instanceId, string? state);

    [LoggerMessage(LogLevel.Warning, "Path {PathId} of process instance {InstanceId} is missing or not running (state {State}), or its instance no longer waits on its block, so its step work item was discarded.")]
    private partial void LogPathNotRunning(Guid instanceId, Guid pathId, string? state);

    [LoggerMessage(LogLevel.Warning, "Step {Step} of process instance {InstanceId} failed: {Error}")]
    private partial void LogStepFailed(Guid instanceId, string step, string error);

    [LoggerMessage(LogLevel.Information, "Step {Step} of process instance {InstanceId} failed and took its {Error} error path to {Next}.")]
    private partial void LogErrorPathTaken(Guid instanceId, string step, string error, string next);

    [LoggerMessage(LogLevel.Warning, "Step {Step} of process instance {InstanceId} ran at revision {Revision}, but the instance changed since, so the step wrote nothing.")]
    private partial void LogStaleRevision(Guid instanceId, string step, long revision);
}
