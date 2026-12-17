using System.Text.Json.Nodes;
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
}

/// <summary>
/// Records the failure of a path: the path becomes <c>failed</c>, the block's other live paths are cancelled, and the instance that
/// waits on the block fails with it. A step that throws on a path and a timer or an event wake of a path whose resume throws share it,
/// see <c>docs/reference/process-execution.md#paths</c>.
/// </summary>
internal static class ProcessPathFailures
{
    /// <summary>
    /// Fails <paramref name="path"/>, which must be in <paramref name="fromState"/> at <paramref name="revision"/>: <c>running</c> for a
    /// step that threw and <c>waiting</c> for a resume that threw. The transaction takes the locks of
    /// <see cref="ProcessPaths"/> in their order: the open tasks, the instance, then the paths of the block. It writes the failed
    /// path's history row with <paramref name="error"/> and <paramref name="problem"/>, and the <c>process.failed</c> audit record. An
    /// item whose path or instance changed since writes nothing.
    /// </summary>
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
        if (!await ProcessPaths.TryFailAsync(context.Transaction, path.Id, revision, fromState, cancellationToken))
        {
            return PathFailureOutcome.StalePath;
        }

        // The failed branch fails its block, so the branches still running stop first, before the instance fails.
        var live = siblings.Where(sibling => sibling.Id != path.Id && sibling.State is (ProcessStarts.Running or ProcessStarts.Waiting)).Select(sibling => sibling.Id).ToList();
        await ProcessPaths.CancelAsync(context.Transaction, instance.Id, live, ProcessTasks.Closed, input, startedAt, cancellationToken);

        if (!await ProcessSteps.TryFailWaitingAsync(context.Transaction, instance.Id, root.Step, root.Revision, cancellationToken))
        {
            return PathFailureOutcome.StaleInstance;
        }

        await InstanceMetrics.RecordEndedAsync(models, context, instance, ProcessStarts.Failed, cancellationToken);
        await ProcessSteps.InsertHistoryAsync(
            context.Transaction,
            new StepOccurrence(instance.Id, step, revision, input, null, null, error, startedAt, problem, PathId: path.Id),
            cancellationToken);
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
