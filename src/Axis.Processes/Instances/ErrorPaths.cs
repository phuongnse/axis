using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Configuration.Resources;
using Axis.Data.Audit;
using Axis.Processes.Work;
using Npgsql;

namespace Axis.Processes.Instances;

/// <summary>
/// The one place that matches a failure to a step's <c>onError</c> entry and writes the error path a step takes, see
/// <c>docs/reference/process-execution.md#when-a-step-fails</c>. The failure transactions of a step, a connector call and a
/// package call each find the entry, make the state move that suits their guard, and then call <see cref="WriteAsync"/>.
/// </summary>
internal static class ErrorPaths
{
    /// <summary>
    /// The kind of an entry that names <paramref name="problem"/>, or <see langword="null"/> for a failure that has no kind of its own and
    /// matches only <c>any</c>.
    /// </summary>
    internal static string? KindOf(StepProblem? problem)
    {
        var code = problem?.Code;
        if (code == StepProblem.ExpressionFailed.Code)
        {
            return StepErrorDefinition.Expression;
        }

        if (code == StepProblem.WriteRefused.Code)
        {
            return StepErrorDefinition.Record;
        }

        return code == StepProblem.Limit.Code ? StepErrorDefinition.Limit : null;
    }

    /// <summary>
    /// The entry of <paramref name="step"/> that names <paramref name="kind"/> exactly, else its <c>any</c> entry wherever it is in the list, else
    /// <see langword="null"/>. With a <see langword="null"/> kind only <c>any</c> matches.
    /// </summary>
    internal static StepErrorModel? Find(ProcessStepModel step, string? kind)
    {
        ArgumentNullException.ThrowIfNull(step);
        StepErrorModel? any = null;
        foreach (var entry in step.OnError)
        {
            if (kind is not null && string.Equals(entry.Error, kind, StringComparison.Ordinal))
            {
                return entry;
            }

            if (string.Equals(entry.Error, StepErrorDefinition.Any, StringComparison.Ordinal))
            {
                any = entry;
            }
        }

        return any;
    }

    /// <summary>The entry of the main-line step <paramref name="step"/> of the process <paramref name="processId"/> for <paramref name="kind"/>, see <see cref="Find(ProcessStepModel, string?)"/>.</summary>
    internal static StepErrorModel? Find(ApplicationModel model, Guid processId, string step, string? kind)
    {
        ArgumentNullException.ThrowIfNull(model);
        var process = model.Processes.FirstOrDefault(candidate => candidate.Id == processId);
        return process is not null && process.TryGetStep(step, out var found) ? Find(found, kind) : null;
    }

    /// <summary>
    /// Finds the entry for a failure of the main-line step <paramref name="step"/> on the release the instance is pinned to. When the release cannot be
    /// read, it returns <see langword="null"/>, so the instance fails as it did before error paths, and an operator's retry stays possible.
    /// </summary>
    internal static async Task<StepErrorModel?> FindAsync(
        ReleaseModelCache models,
        WorkItemContext context,
        Guid releaseId,
        Guid processId,
        string step,
        string? kind,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(models);
        try
        {
            return Find(await models.GetAsync(context, releaseId, cancellationToken), processId, step, kind);
        }
        catch (InvalidOperationException)
        {
            // The release is gone or does not compile, so the failure takes no error path.
            return null;
        }
    }

    /// <summary>
    /// Writes the error path <paramref name="entry"/> that the failed step <paramref name="failed"/> takes: its history row with the error and its code
    /// and the output <c>{ error, next }</c>, the <c>system</c> audit record <c>process.errorPathTaken</c> and the <c>process.step</c> item for the
    /// next step. The caller has moved the instance to <c>running</c> on <see cref="StepErrorModel.Next"/> and skips <c>process.failed</c>.
    /// </summary>
    internal static async Task WriteAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        string tenantId,
        LoadedInstance instance,
        StepOccurrence failed,
        StepErrorModel entry,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(instance);
        ArgumentNullException.ThrowIfNull(failed);
        ArgumentNullException.ThrowIfNull(entry);
        await ProcessSteps.InsertHistoryAsync(
            transaction,
            failed with { Output = new JsonObject { ["error"] = entry.Error, ["next"] = entry.Next } },
            cancellationToken);
        await AuditRecords.AppendAsync(
            transaction,
            new AuditEntry(
                AuditActors.System,
                AuditActions.ProcessErrorPathTaken,
                instance.ApplicationId,
                instance.SubjectEntityId,
                instance.SubjectId,
                instance.Id,
                new JsonObject { ["step"] = failed.Step, ["error"] = entry.Error, ["next"] = entry.Next }),
            cancellationToken);
        await WorkItemQueue.EnqueueAsync(
            connection,
            transaction,
            tenantId,
            ProcessStarts.StepWorkItemKind,
            DateTimeOffset.UtcNow,
            cancellationToken,
            processInstanceId: instance.Id);
    }
}
