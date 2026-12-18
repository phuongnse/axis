using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Configuration.Resources;
using Axis.Data.Audit;
using Axis.Expressions.Evaluation;
using Axis.Processes.Work;

namespace Axis.Processes.Instances;

// The steps of the paths that a parallel block or a repeat step starts, see docs/reference/process-execution.md#paths.
internal sealed partial class ProcessStepHandler
{
    /// <summary>Finds the top-level <c>parallel</c> or <c>repeat</c> step that started a path, ignoring letter case.</summary>
    internal static ProcessStepModel? FindBlock(ProcessModel process, LoadedPath path) =>
        process.Steps.FirstOrDefault(candidate =>
            candidate is ParallelStepModel or RepeatStepModel && string.Equals(candidate.Name, path.Block, StringComparison.OrdinalIgnoreCase));

    /// <summary>The step a block goes on to when it ends.</summary>
    internal static string BlockNext(ProcessStepModel block) =>
        block switch
        {
            ParallelStepModel parallel => parallel.Next,
            RepeatStepModel repeat => repeat.Next,
            _ => throw new ArgumentException($"The step '{block.Name}' is not a block.", nameof(block)),
        };

    /// <summary>
    /// The steps a path of <paramref name="block"/> runs: the steps of the branch its row names for a <c>parallel</c> block, or the body of
    /// a <c>repeat</c> step. Null when a <c>parallel</c> block has no such branch.
    /// </summary>
    internal static IReadOnlyList<ProcessStepModel>? PathSteps(ProcessStepModel block, LoadedPath path) =>
        block switch
        {
            RepeatStepModel repeat => repeat.Steps,
            ParallelStepModel parallel => parallel.Branches
                .FirstOrDefault(candidate => string.Equals(candidate.Name, path.Branch, StringComparison.OrdinalIgnoreCase))?.Steps,
            _ => null,
        };

    /// <summary>
    /// Finds the steps a path runs, by the block and branch names its row holds. A release
    /// that has no such block or branch fails the step.
    /// </summary>
    private static IReadOnlyList<ProcessStepModel> FindPathSteps(ProcessModel process, LoadedPath path, LoadedInstance instance, JsonObject input)
    {
        var block = FindBlock(process, path)
            ?? throw Failure($"The process '{process.Name}' has no block '{path.Block}'.", instance, input);
        return PathSteps(block, path)
            ?? throw Failure($"The block '{block.Name}' has no branch '{path.Branch}'.", instance, input);
    }

    /// <summary>
    /// A path runs <c>decision</c>, <c>updateRecord</c>, <c>task</c>, <c>timer</c>, <c>waitEvent</c>, <c>subProcess</c>, <c>callConnector</c> and <c>end</c> steps only. Any other step,
    /// a nested block included, fails with a fixed text. This has no problem code, as the text for a task for several people has none.
    /// </summary>
    private static void RequirePathStep(ProcessStepModel step, LoadedInstance instance, JsonObject input)
    {
        if (step is not (DecisionStepModel or OperationStepModel or TaskStepModel or TimerStepModel or WaitEventStepModel or SubProcessStepModel or CallConnectorStepModel or EndStepModel))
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
    /// path of the block still runs, or, for a <c>parallel</c> block, when its rule (<c>any</c>, <c>count</c> or <c>condition</c>) holds, and the same
    /// transaction then cancels the block's live paths. The end of a pass of a <c>repeat</c> step starts the waiting pass with the lowest
    /// number first, or with <c>waitBetween</c> queues a <c>process.timer</c> item whose resume starts it, and the repeat goes on when its last pass ends. When a pass of a <c>repeat</c> ends, its <c>stopWhen</c> is checked first: when it is
    /// true, no pass starts, the live passes are cancelled as under Cancelling, and the repeat goes on with the values of its completed passes. A pass of a <c>repeat</c> with <c>gather</c> stores its gathered value
    /// on its path row, an <c>end</c> with <c>skip</c> stores none, and the repeat's last pass writes the stored values as the list variable
    /// in the move that resumes the instance. The caller has locked the instance, and this locks the block's paths before it
    /// writes, so two paths that end at once queue and exactly one sees the block end. The path's end writes no audit record. The
    /// block's resume writes the block step's history row <c>{ next }</c>, the audit record <c>process.stepCompleted</c> and the next
    /// item. See <c>docs/reference/process-execution.md#paths</c> and <c>docs/reference/process-blocks.md#repeat-step</c>.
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
        var next = BlockNext(block);
        if (!process.TryGetStep(next, out _))
        {
            throw Failure($"The process '{process.Name}' has no step '{next}'.", instance, input);
        }

        await ProcessPaths.LockBlockAsync(context.Transaction, instance.Id, path.ParentPathId, path.Block, cancellationToken);

        // A pass that ends without a skip stores its gathered value, null as JSON null. A skipping end stores none, so the list leaves its pass out.
        var skipped = step is EndStepModel { Skip: true };
        var gathering = block is RepeatStepModel { Gather: not null } ? (RepeatStepModel)block : null;
        var gatherVariable = gathering is null ? null : GatherVariable(process, gathering, instance, input);
        string? gathered = null;
        if (gathering is not null && !skipped)
        {
            var result = await evaluate(gathering.Gather!.Value);
            if (result.Error is { } error)
            {
                throw ExpressionFailure($"gather value of the repeat '{gathering.Name}'", step, error, instance, input);
            }

            if (result.Value is null)
            {
                gathered = "null";
            }
            else if (ProcessValues.TryToStored(gatherVariable!.Type, result.Value, out var node))
            {
                gathered = node!.ToJsonString();
            }
            else
            {
                throw Failure($"The gathered value of the repeat '{gathering.Name}' does not fit its variable '{gatherVariable.Name}'.", instance, input);
            }
        }

        if (!await ProcessPaths.TryAdvanceAsync(context.Transaction, path.Id, path.Revision, ProcessStarts.Completed, null, cancellationToken, gathered))
        {
            LogStaleRevision(instance.Id, step.Name, path.Revision);
            return;
        }

        var ended = new JsonObject { ["state"] = ProcessStarts.Completed };
        if (skipped)
        {
            ended["skipped"] = true;
        }

        await ProcessSteps.InsertHistoryAsync(
            context.Transaction,
            new StepOccurrence(instance.Id, step.Name, path.Revision, input, ended, null, null, instance.Now, PathId: path.Id),
            cancellationToken);

        // A repeat's stopWhen is checked first: when it is true, no pass starts and the live passes are cancelled below.
        var stopped = block is RepeatStepModel { StopWhen: not null } stopping && await StopsAsync(stopping, step, evaluate, instance, input);

        if (!stopped && block is RepeatStepModel repeat)
        {
            if (repeat.WaitBetween is { } wait)
            {
                // With waitBetween the next pass does not start here: the timer's resume starts it, see ProcessTimerHandler.
                if (await ProcessPaths.HasWaitingPassAsync(context.Transaction, instance.Id, path.ParentPathId, path.Block, cancellationToken))
                {
                    await QueuePassTimerAsync(context, instance, root, wait, cancellationToken);
                }
            }
            else if (await ProcessPaths.TryStartNextPassAsync(context.Transaction, instance.Id, path.ParentPathId, path.Block, repeat.Start, cancellationToken) is { } started)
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

        // A fresh read after the lock, so it sees the paths that ended before this one.
        var siblings = await ProcessPaths.LockBlockAsync(context.Transaction, instance.Id, path.ParentPathId, path.Block, cancellationToken);
        var live = siblings.Where(sibling => sibling.State is ProcessStarts.Running or ProcessStarts.Waiting).Select(sibling => sibling.Id).ToList();
        if (stopped)
        {
            await ProcessPaths.CancelAsync(context.Transaction, instance.Id, live, ProcessTasks.Closed, input, instance.Now, cancellationToken);
        }
        else if (block is ParallelStepModel parallel && live.Count > 0)
        {
            async Task<bool> Condition()
            {
                var result = await evaluate(parallel.Completion.Condition!);
                return result.Error is { } error
                    ? throw ExpressionFailure($"completion condition of the block '{parallel.Name}'", step, error, instance, input)
                    : result.Value is true;
            }

            var completed = siblings.Count(sibling => sibling.State == ProcessStarts.Completed);
            if (!await RuleHoldsAsync(parallel.Completion, completed, Condition, () => Failure($"The block '{parallel.Name}' has the unknown rule '{parallel.Completion.Rule}'.", instance, input)))
            {
                return;
            }

            await ProcessPaths.CancelAsync(context.Transaction, instance.Id, live, ProcessTasks.Closed, input, instance.Now, cancellationToken);
        }
        else if (live.Count > 0)
        {
            // A repeat goes on when its last pass ends.
            return;
        }

        if (!stopped
            && block is RepeatStepModel { Kind: "while" or "until" } loop
            && await NextPassDueAsync(loop, step, evaluate, instance, input))
        {
            await CheckRepeatLimitsAsync(context, loop, path, instance, input, cancellationToken);
            if (loop.WaitBetween is { } loopWait)
            {
                // The next pass waits for its turn with no step until the timer's resume starts it.
                await ProcessPaths.InsertPassesAsync(
                    context.Transaction, instance.Id, loop.Name, [null], 0, loop.Start, cancellationToken, firstPass: path.Pass!.Value + 1);
                await QueuePassTimerAsync(context, instance, root, loopWait, cancellationToken);
                return;
            }

            var nextPass = await ProcessPaths.InsertPassesAsync(
                context.Transaction, instance.Id, loop.Name, [null], 1, loop.Start, cancellationToken, firstPass: path.Pass!.Value + 1);
            await WorkItemQueue.EnqueueAsync(
                context.Connection,
                context.Transaction,
                context.Item.TenantId,
                ProcessStarts.StepWorkItemKind,
                DateTimeOffset.UtcNow,
                cancellationToken,
                processInstanceId: instance.Id,
                pathId: nextPass[0]);
            return;
        }

        // The list is written in the move that resumes the instance. It goes to no history row, audit record or log.
        string? variables = null;
        if (gatherVariable is not null)
        {
            var values = await ProcessPaths.ReadGatheredAsync(context.Transaction, instance.Id, path.ParentPathId, path.Block, cancellationToken);
            variables = InstanceVariables.WithList(process, instance.Variables, gatherVariable, values).ToJsonString();
        }

        await ResumeBlockAsync(context, instance, root, block.Name, next, input, cancellationToken, variables);
    }

    /// <summary>
    /// Queues the <c>process.timer</c> item of a <c>repeat</c> with <c>waitBetween</c>, due at the time the pass ended plus <paramref name="wait"/>. It names the
    /// instance at the revision it waits on the repeat and no path, and its resume starts the waiting pass with the lowest number, see
    /// <c>docs/reference/process-execution.md#paths</c>.
    /// </summary>
    private static async Task QueuePassTimerAsync(
        WorkItemContext context,
        LoadedInstance instance,
        (string State, string Step, long Revision) root,
        TimeSpan wait,
        CancellationToken cancellationToken)
    {
        await WorkItemQueue.EnqueueAsync(
            context.Connection,
            context.Transaction,
            context.Item.TenantId,
            ProcessStarts.TimerWorkItemKind,
            instance.Now + wait,
            cancellationToken,
            processInstanceId: instance.Id,
            revision: root.Revision);
    }

    /// <summary>
    /// Whether the <c>stopWhen</c> of a <c>repeat</c> is true after a pass ended. It gives false for null. One that fails at run time fails the pass's
    /// <c>end</c> step. See <c>docs/reference/process-blocks.md#repeat-step</c>.
    /// </summary>
    private static async Task<bool> StopsAsync(
        RepeatStepModel repeat,
        ProcessStepModel step,
        Func<ExpressionModel, Task<ExpressionEvaluationResult>> evaluate,
        LoadedInstance instance,
        JsonObject input)
    {
        var result = await evaluate(repeat.StopWhen!);
        return result.Error is { } error
            ? throw ExpressionFailure("stopWhen", step, error, instance, input)
            : result.Value is true;
    }

    /// <summary>
    /// Whether another pass of a <c>while</c> or <c>until</c> repeat is due after a pass ended: an <c>until</c> that is not true, or a <c>while</c> that is
    /// still true. A condition that gives null counts as false. One that fails at run time fails the pass's <c>end</c> step. See
    /// <c>docs/reference/process-execution.md#paths</c>.
    /// </summary>
    private static async Task<bool> NextPassDueAsync(
        RepeatStepModel loop,
        ProcessStepModel step,
        Func<ExpressionModel, Task<ExpressionEvaluationResult>> evaluate,
        LoadedInstance instance,
        JsonObject input)
    {
        var result = await evaluate(loop.Kind == "until" ? loop.Until! : loop.While!);
        if (result.Error is { } error)
        {
            throw ExpressionFailure(loop.Kind, step, error, instance, input);
        }

        return loop.Kind == "until" ? result.Value is not true : result.Value is true;
    }

    /// <summary>
    /// Fails the pass's <c>end</c> step with the problem <c>limit</c> when another pass of a <c>while</c> or <c>until</c> repeat would pass
    /// <c>maxPasses</c>, <c>maxTime</c> or <c>Worker:MaxRepeatPasses</c>, checked in that order. The failure rolls back the pass's completion,
    /// so the repeat's own <c>onError</c> entry for <c>limit</c> can take it. See <c>docs/reference/process-execution.md#paths</c>.
    /// </summary>
    private async Task CheckRepeatLimitsAsync(
        WorkItemContext context,
        RepeatStepModel loop,
        LoadedPath path,
        LoadedInstance instance,
        JsonObject input,
        CancellationToken cancellationToken)
    {
        if (loop.MaxPasses is { } maxPasses && path.Pass >= maxPasses)
        {
            throw Failure($"The repeat '{loop.Name}' would pass its maxPasses of {maxPasses} passes.", instance, input, StepProblem.Limit);
        }

        if (loop.MaxTime is { } maxTime
            && await ProcessPaths.PastAsync(context.Transaction, instance.Id, path.ParentPathId, path.Block, maxTime, cancellationToken))
        {
            throw Failure($"The repeat '{loop.Name}' has run past its maxTime.", instance, input, StepProblem.Limit);
        }

        if (path.Pass >= limits.MaxRepeatPasses)
        {
            throw RepeatLimit(loop, "Worker:MaxRepeatPasses", limits.MaxRepeatPasses, "passes", instance, input);
        }
    }

    /// <summary>
    /// Goes on from a block that has ended: the instance that waits on <paramref name="blockName"/> becomes <c>running</c> on <paramref name="next"/>,
    /// and the transaction writes the block step's history row <c>{ next }</c>, the audit record <c>process.stepCompleted</c> and the next item.
    /// The <paramref name="variables"/> JSON, when given, is written to the instance in the same move and to nothing else.
    /// </summary>
    private async Task ResumeBlockAsync(
        WorkItemContext context,
        LoadedInstance instance,
        (string State, string Step, long Revision) root,
        string blockName,
        string next,
        JsonObject input,
        CancellationToken cancellationToken,
        string? variables = null)
    {
        if (!await ProcessSteps.TryResumeCallAsync(context.Transaction, instance.Id, root.Step, root.Revision, next, cancellationToken, variables))
        {
            LogStaleRevision(instance.Id, blockName, root.Revision);
            return;
        }

        await ProcessSteps.InsertHistoryAsync(
            context.Transaction,
            new StepOccurrence(instance.Id, blockName, root.Revision, input, new JsonObject { ["next"] = next }, null, null, instance.Now),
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
                new JsonObject { ["step"] = blockName, ["next"] = next }),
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
    /// Records the failure of a step of a path, see <see cref="ProcessPathFailures.FailAsync"/>: the path goes on at the step's own <c>onError</c> entry,
    /// or becomes <c>failed</c> and its block goes on at the block's entry, or the instance that waits on the block fails with it. The transaction takes the locks of <see cref="EndPathAsync"/> in the same order.
    /// An item whose path or instance changed since writes nothing.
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

        var failure = exception as ProcessStepException;
        var revision = failure?.Revision ?? path.Revision;
        var step = failure?.Step ?? path.Step ?? path.Block;
        var error = failure?.Message ?? TypeName(exception);
        var problem = failure is null ? StepProblem.Exception : failure.Problem;
        var errorPaths = await ErrorPaths.FindOnPathAsync(models, context, instance, path, step, ErrorPaths.KindOf(problem), cancellationToken);
        var outcome = await ProcessPathFailures.FailAsync(
            models,
            context,
            instance,
            path,
            ProcessStarts.Running,
            revision,
            step,
            failure?.Input ?? new JsonObject(),
            error,
            problem,
            failure?.StartedAt ?? instance.Now,
            errorPaths,
            cancellationToken);
        switch (outcome)
        {
            case PathFailureOutcome.StalePath:
                LogStaleRevision(instanceId, step, revision);
                break;
            case PathFailureOutcome.StaleInstance:
                LogStaleRevision(instanceId, path.Block, instance.Revision);
                break;
            case PathFailureOutcome.Failed:
                // The same fixed text the history row stores. It holds names and the error kind, never a value.
                LogStepFailed(instanceId, step, error);
                break;
            case PathFailureOutcome.ErrorPathTaken:
                LogErrorPathTaken(instanceId, step, errorPaths.Step!.Error, errorPaths.Step.Next);
                break;
            case PathFailureOutcome.BlockErrorPathTaken:
                LogStepFailed(instanceId, step, error);
                LogErrorPathTaken(instanceId, path.Block, errorPaths.Block!.Error, errorPaths.Block.Next);
                break;
        }
    }
}
