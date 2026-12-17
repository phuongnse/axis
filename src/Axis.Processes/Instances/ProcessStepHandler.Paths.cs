using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Configuration.Resources;
using Axis.Data.Audit;
using Axis.Expressions.Evaluation;
using Axis.Processes.Work;

namespace Axis.Processes.Instances;

// The steps of the paths that a parallel block starts, see docs/reference/process-execution.md#paths.
internal sealed partial class ProcessStepHandler
{
    /// <summary>Finds the top-level <c>parallel</c> step that started a path, ignoring letter case.</summary>
    private static ParallelStepModel? FindBlock(ProcessModel process, LoadedPath path) =>
        process.Steps.OfType<ParallelStepModel>().FirstOrDefault(candidate => string.Equals(candidate.Name, path.Block, StringComparison.OrdinalIgnoreCase));

    /// <summary>
    /// Finds the steps of the branch a path runs, by the block and branch names its row holds. A release
    /// that has no such block or branch fails the step.
    /// </summary>
    private static IReadOnlyList<ProcessStepModel> FindBranchSteps(ProcessModel process, LoadedPath path, LoadedInstance instance, JsonObject input)
    {
        var block = FindBlock(process, path)
            ?? throw Failure($"The process '{process.Name}' has no block '{path.Block}'.", instance, input);
        var branch = block.Branches.FirstOrDefault(candidate => string.Equals(candidate.Name, path.Branch, StringComparison.OrdinalIgnoreCase))
            ?? throw Failure($"The block '{block.Name}' has no branch '{path.Branch}'.", instance, input);
        return branch.Steps;
    }

    /// <summary>
    /// A path runs <c>decision</c>, <c>updateRecord</c>, <c>task</c> and <c>end</c> steps only. Any other step, a nested block
    /// included, fails with a fixed text. This has no problem code, as the text for a task for several people has none.
    /// </summary>
    private static void RequirePathStep(ProcessStepModel step, LoadedInstance instance, JsonObject input)
    {
        if (step is not (DecisionStepModel or OperationStepModel or TaskStepModel or EndStepModel))
        {
            throw Failure($"The engine does not run the step '{step.Name}' of type '{step.GetType().Name}' on a path yet.", instance, input);
        }
    }

    /// <summary>
    /// Evaluates the <c>when</c> of each branch of a block once, in order, and returns the branches that run. A branch with no
    /// <c>when</c> runs, a <c>when</c> that gives null counts as false, and one that fails at run time fails the step.
    /// </summary>
    private static async Task<IReadOnlyList<ParallelBranchModel>> BranchesToRunAsync(
        Func<ExpressionModel, Task<ExpressionEvaluationResult>> evaluate,
        ParallelStepModel block,
        LoadedInstance instance,
        JsonObject input)
    {
        var running = new List<ParallelBranchModel>();
        foreach (var branch in block.Branches)
        {
            if (branch.When is { } when)
            {
                var result = await evaluate(when);
                if (result.Error is { } error)
                {
                    throw ExpressionFailure($"when of branch '{branch.Name}'", block, error, instance, input);
                }

                if (result.Value is not true)
                {
                    continue;
                }
            }

            running.Add(branch);
        }

        return running;
    }

    /// <summary>
    /// Whether the rule of a block holds with <paramref name="completed"/> branches <c>completed</c>, while some branch still runs.
    /// Only a branch that completed counts. The rule <c>all</c> never holds here, since the block then goes on only when no
    /// branch runs. With fewer branches than <c>count</c>, the block waits for all of them. The <paramref name="condition"/> is
    /// checked only under the rule <c>condition</c>.
    /// </summary>
    private static async Task<bool> RuleHoldsAsync(ParallelCompletionModel completion, int completed, Func<Task<bool>> condition, Func<ProcessStepException> unknown) =>
        completion.Rule switch
        {
            StepCompletionDefinition.All => false,
            StepCompletionDefinition.Any => completed >= 1,
            StepCompletionDefinition.CountRule => completed >= completion.Count,
            StepCompletionDefinition.ConditionRule => await condition(),
            _ => throw unknown(),
        };

    /// <summary>
    /// Runs an <c>end</c> step on a path: the path becomes <c>completed</c>. The instance goes on to the block's <c>next</c> when no
    /// path of the block still runs, or when the block's rule (<c>any</c>, <c>count</c> or <c>condition</c>) holds, and the same
    /// transaction then cancels the block's live paths. The caller has locked the instance, and this locks the block's paths before it
    /// writes, so two paths that end at once queue and exactly one sees the rule hold. The path's end writes no audit record. The
    /// block's resume writes the block step's history row <c>{ next }</c>, the audit record <c>process.stepCompleted</c> and the next
    /// item. See <c>docs/reference/process-execution.md#paths</c>.
    /// </summary>
    /// <param name="root">The instance as the caller locked it: waiting on the block of the path.</param>
    private async Task EndPathAsync(
        WorkItemContext context,
        ProcessModel process,
        LoadedPath path,
        ProcessStepModel step,
        LoadedInstance instance,
        (string State, string Step, long Revision) root,
        JsonObject input,
        Func<ExpressionModel, Task<ExpressionEvaluationResult>> evaluate,
        CancellationToken cancellationToken)
    {
        var block = FindBlock(process, path)!;
        if (!process.TryGetStep(block.Next, out _))
        {
            throw Failure($"The process '{process.Name}' has no step '{block.Next}'.", instance, input);
        }

        await ProcessPaths.LockBlockAsync(context.Transaction, instance.Id, path.ParentPathId, path.Block, cancellationToken);
        if (!await ProcessPaths.TryAdvanceAsync(context.Transaction, path.Id, path.Revision, ProcessStarts.Completed, null, cancellationToken))
        {
            LogStaleRevision(instance.Id, step.Name, path.Revision);
            return;
        }

        await ProcessSteps.InsertHistoryAsync(
            context.Transaction,
            new StepOccurrence(instance.Id, step.Name, path.Revision, input, new JsonObject { ["state"] = ProcessStarts.Completed }, null, null, instance.Now, PathId: path.Id),
            cancellationToken);

        // A fresh read after the lock, so it sees the paths that ended before this one.
        var siblings = await ProcessPaths.LockBlockAsync(context.Transaction, instance.Id, path.ParentPathId, path.Block, cancellationToken);
        async Task<bool> Condition()
        {
            var result = await evaluate(block.Completion.Condition!);
            return result.Error is { } error
                ? throw ExpressionFailure($"completion condition of the block '{block.Name}'", step, error, instance, input)
                : result.Value is true;
        }

        var live = siblings.Where(sibling => sibling.State is ProcessStarts.Running or ProcessStarts.Waiting).Select(sibling => sibling.Id).ToList();
        if (live.Count > 0)
        {
            var completed = siblings.Count(sibling => sibling.State == ProcessStarts.Completed);
            if (!await RuleHoldsAsync(block.Completion, completed, Condition, () => Failure($"The block '{block.Name}' has the unknown rule '{block.Completion.Rule}'.", instance, input)))
            {
                return;
            }

            await ProcessPaths.CancelAsync(context.Transaction, instance.Id, live, ProcessTasks.Closed, input, instance.Now, cancellationToken);
        }

        if (!await ProcessSteps.TryResumeCallAsync(context.Transaction, instance.Id, root.Step, root.Revision, block.Next, cancellationToken))
        {
            LogStaleRevision(instance.Id, block.Name, root.Revision);
            return;
        }

        await ProcessSteps.InsertHistoryAsync(
            context.Transaction,
            new StepOccurrence(instance.Id, block.Name, root.Revision, input, new JsonObject { ["next"] = block.Next }, null, null, instance.Now),
            cancellationToken);
        await AuditRecords.AppendAsync(
            context.Transaction,
            new AuditEntry(
                AuditActors.System,
                AuditActions.ProcessStepCompleted,
                instance.ApplicationId,
                instance.SubjectEntityId,
                instance.SubjectId,
                instance.Id,
                new JsonObject { ["step"] = block.Name, ["next"] = block.Next }),
            cancellationToken);
        await WorkItemQueue.EnqueueAsync(
            context.Connection,
            context.Transaction,
            context.Item.TenantId,
            ProcessStarts.StepWorkItemKind,
            DateTimeOffset.UtcNow,
            cancellationToken,
            processInstanceId: instance.Id);
    }

    /// <summary>
    /// Records the failure of a step of a path: the path becomes <c>failed</c> and the instance that waits on its block
    /// fails with it, with the step's history row on the path and the <c>process.failed</c> audit record. The block's other live
    /// paths are cancelled first. The transaction takes the locks of <see cref="EndPathAsync"/> in the same order. An item whose path or instance changed since writes nothing.
    /// </summary>
    private async Task OnPathFailedAsync(WorkItemContext context, Exception exception, CancellationToken cancellationToken)
    {
        if (context.Item.ProcessInstanceId is not { } instanceId
            || context.Item.PathId is not { } pathId
            || await ProcessPaths.LoadAsync(context.Transaction, pathId, cancellationToken) is not { } path
            || await ProcessSteps.LoadAsync(context.Transaction, instanceId, cancellationToken) is not { } instance)
        {
            return;
        }

        // The open tasks come first, as an operator's cancel takes them, since a task completion locks its task and then the instance.
        await ProcessTasks.LockOpenAsync(context.Transaction, instanceId, cancellationToken);
        var locked = await ProcessPaths.LockInstanceAsync(context.Transaction, instanceId, cancellationToken);
        if (locked is not { State: ProcessStarts.Waiting } root || !string.Equals(root.Step, path.Block, StringComparison.OrdinalIgnoreCase))
        {
            return;
        }

        var siblings = await ProcessPaths.LockBlockAsync(context.Transaction, instanceId, path.ParentPathId, path.Block, cancellationToken);
        var failure = exception as ProcessStepException;
        var revision = failure?.Revision ?? path.Revision;
        var step = failure?.Step ?? path.Step ?? path.Block;
        if (!await ProcessPaths.TryFailAsync(context.Transaction, pathId, revision, cancellationToken))
        {
            LogStaleRevision(instanceId, step, revision);
            return;
        }

        // The failed branch fails its block, so the branches still running stop first, before the instance fails.
        var live = siblings.Where(sibling => sibling.Id != pathId && sibling.State is (ProcessStarts.Running or ProcessStarts.Waiting)).Select(sibling => sibling.Id).ToList();
        await ProcessPaths.CancelAsync(context.Transaction, instanceId, live, ProcessTasks.Closed, failure?.Input ?? new JsonObject(), failure?.StartedAt ?? instance.Now, cancellationToken);

        if (!await ProcessSteps.TryFailWaitingAsync(context.Transaction, instanceId, root.Step, root.Revision, cancellationToken))
        {
            LogStaleRevision(instanceId, root.Step, root.Revision);
            return;
        }

        await InstanceMetrics.RecordEndedAsync(models, context, instance, ProcessStarts.Failed, cancellationToken);
        await ProcessSteps.InsertHistoryAsync(
            context.Transaction,
            new StepOccurrence(instanceId, step, revision, failure?.Input ?? new JsonObject(), null, null, failure?.Message ?? TypeName(exception), failure?.StartedAt ?? instance.Now, failure is null ? StepProblem.Exception : failure.Problem, PathId: pathId),
            cancellationToken);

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
}
