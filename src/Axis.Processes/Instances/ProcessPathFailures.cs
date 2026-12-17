using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Data.Audit;
using Axis.Processes.Work;

namespace Axis.Processes.Instances;

/// <summary>What <see cref="ProcessPathFailures.FailAsync"/> did, so each caller logs it with its own message.</summary>
internal enum PathFailureOutcome
{
    /// <summary>The instance no longer waits on the path's block, so nothing was written.</summary>
    NotWaiting,

    /// <summary>The path changed since the revision given, so nothing was written.</summary>
    StalePath,

    /// <summary>The instance changed since it was locked, so nothing was written.</summary>
    StaleInstance,

    /// <summary>The path failed, its block's other live paths were cancelled, and the instance failed.</summary>
    Failed,

    /// <summary>The step's own <c>onError</c> entry was taken: the path goes on at its <c>next</c> and the other paths keep running.</summary>
    ErrorPathTaken,

    /// <summary>The path failed and its block's other live paths were cancelled. The block's <c>onError</c> entry was taken, so the instance goes on at its <c>next</c>.</summary>
    BlockErrorPathTaken,
}

/// <summary>
/// Records the failure of a path. With an <c>onError</c> entry on the step, the path goes on at the entry's <c>next</c> and the other paths keep
/// running. Without one, the path becomes <c>failed</c> and the block's other live paths are cancelled. Then the instance that waits on the block
/// goes on at its own <c>onError</c> entry, or fails. A step that throws on a path and a timer or an event wake of a path whose resume throws share
/// it, see <c>docs/reference/process-execution.md#paths</c>.
/// </summary>
internal static class ProcessPathFailures
{
    /// <summary>
    /// Fails <paramref name="path"/>, which must be in <paramref name="fromState"/> at <paramref name="revision"/>: <c>running</c> for a
    /// step that threw and <c>waiting</c> for a resume that threw. The transaction takes the locks of
    /// <see cref="ProcessPaths"/> in their order: the open tasks, the instance, then the paths of the block. It writes the failed
    /// path's history row with <paramref name="error"/> and <paramref name="problem"/>, and the <c>process.failed</c> audit record, or the
    /// error path's history row and its <c>process.errorPathTaken</c> record in their place. An item whose path or instance changed since writes
    /// nothing.
    /// </summary>
    /// <param name="errorPaths">The entry of the step and the entry of its block for the failure's kind, see <see cref="ErrorPaths.FindOnPathAsync"/>,
    /// or <see langword="default"/> for a failure that takes no error path, such as a timer resume that throws.</param>
    public static async Task<PathFailureOutcome> FailAsync(
        ReleaseModelCache models,
        WorkItemContext context,
        LoadedInstance instance,
        LoadedPath path,
        string fromState,
        long revision,
        string step,
        JsonObject input,
        string error,
        StepProblem? problem,
        DateTimeOffset startedAt,
        (StepErrorModel? Step, StepErrorModel? Block) errorPaths,
        CancellationToken cancellationToken)
    {
        // The open tasks come first, as an operator's cancel takes them, since a task completion locks its task and then the instance.
        await ProcessTasks.LockOpenAsync(context.Transaction, instance.Id, cancellationToken);
        var locked = await ProcessPaths.LockInstanceAsync(context.Transaction, instance.Id, cancellationToken);
        if (locked is not { State: ProcessStarts.Waiting } root || !string.Equals(root.Step, path.Block, StringComparison.OrdinalIgnoreCase))
        {
            return PathFailureOutcome.NotWaiting;
        }

        var siblings = await ProcessPaths.LockBlockAsync(context.Transaction, instance.Id, path.ParentPathId, path.Block, cancellationToken);
        var occurrence = new StepOccurrence(instance.Id, step, revision, input, null, null, error, startedAt, problem, PathId: path.Id);
        if (errorPaths.Step is { } entry && fromState == ProcessStarts.Running)
        {
            // The step's own entry: only this path goes on, so no sibling is touched.
            if (!await ProcessPaths.TryAdvanceAsync(context.Transaction, path.Id, revision, ProcessStarts.Running, entry.Next, cancellationToken))
            {
                return PathFailureOutcome.StalePath;
            }

            await ErrorPaths.WriteAsync(context.Connection, context.Transaction, context.Item.TenantId, instance, occurrence, entry, cancellationToken);
            return PathFailureOutcome.ErrorPathTaken;
        }

        if (!await ProcessPaths.TryFailAsync(context.Transaction, path.Id, revision, fromState, cancellationToken))
        {
            return PathFailureOutcome.StalePath;
        }

        if (!await ProcessPaths.FailBlockAsync(
            context.Transaction, instance.Id, path.Id, siblings, root.Step, root.Revision, input, startedAt, cancellationToken, errorPaths.Block?.Next))
        {
            return PathFailureOutcome.StaleInstance;
        }

        if (errorPaths.Block is { } blockEntry)
        {
            // The block's entry: the failed path keeps its own failed row, and the block's row and the one audit record name the block.
            await ProcessSteps.InsertHistoryAsync(context.Transaction, occurrence, cancellationToken);
            await ErrorPaths.WriteAsync(
                context.Connection,
                context.Transaction,
                context.Item.TenantId,
                instance,
                new StepOccurrence(instance.Id, root.Step, root.Revision, input, null, null, error, startedAt, problem),
                blockEntry,
                cancellationToken);
            return PathFailureOutcome.BlockErrorPathTaken;
        }

        await InstanceMetrics.RecordEndedAsync(models, context, instance, ProcessStarts.Failed, cancellationToken);
        await ProcessSteps.InsertHistoryAsync(context.Transaction, occurrence, cancellationToken);
        await AuditRecords.AppendAsync(
            context.Transaction,
            new AuditEntry(
                AuditActors.System,
                AuditActions.ProcessFailed,
                instance.ApplicationId,
                instance.SubjectEntityId,
                instance.SubjectId,
                instance.Id,
                new JsonObject { ["step"] = step }),
            cancellationToken);
        return PathFailureOutcome.Failed;
    }
}
