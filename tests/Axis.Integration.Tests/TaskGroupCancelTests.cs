using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Configuration.Tests;
using Axis.Data.Audit;
using Axis.Processes.Instances;

namespace Axis.Integration.Tests;

/// <summary>
/// The cancel of one task of a task for several people, see
/// <c>docs/reference/process-operator-commands.md#cancel-one-path-or-one-task</c>. The tests run the command on the
/// <c>ReviewLines</c> process of StepApp as the operator <c>maria</c>.
/// </summary>
public sealed class TaskGroupCancelTests(ProcessStepFixture fixture) : IClassFixture<ProcessStepFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Cancelling_the_one_missing_person_of_an_all_task_decides_it_on_the_agreeing_answers()
    {
        var (releaseId, model) = await ActivateCompletionAsync("""{ "rule": "all", "otherwise": "reject" }""");
        var subjectId = await fixture.InsertShipmentAsync(("u1", 1), ("u2", 1), ("u3", 1));
        var instanceId = await fixture.StartOnSubjectAsync("ReviewLines", subjectId, releaseId);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var tasks = await TasksByPersonAsync(instanceId);
        await fixture.AnswerAndCommitAsync(model, releaseId, tasks["u1"], "u1", "approve", CancellationToken);
        await fixture.AnswerAndCommitAsync(model, releaseId, tasks["u2"], "u2", "approve", CancellationToken);
        Assert.Equal((ProcessStarts.Waiting, 2L, "review", false), await fixture.InstanceAsync(instanceId));

        var result = await fixture.CancelTaskAsync(instanceId, tasks["u3"], model, CancellationToken);

        Assert.Equal(TaskCancelOutcome.Cancelled, result.Outcome);
        Assert.Equal(ProcessStarts.Running, result.State);
        Assert.Equal((ProcessStarts.Running, 3L, "done", false), await fixture.InstanceAsync(instanceId));
        var decided = (await fixture.HistoryAsync(instanceId))[^1];
        Assert.Equal(("review", 2L, "approve", "done"), (decided.Step, decided.Revision, decided.Decision, decided.Next));
        JsonAssert.Equal(
            JsonNode.Parse($$"""{ "command": "cancel", "taskId": "{{tasks["u3"]}}", "decided": true, "next": "done" }"""),
            JsonNode.Parse(decided.Output!));
        var states = (await fixture.TasksAsync(instanceId)).ToDictionary(task => task.Assignee, task => task.State);
        Assert.Equal(
            new Dictionary<string, string>
            {
                ["u1"] = ProcessTasks.Completed,
                ["u2"] = ProcessTasks.Completed,
                ["u3"] = ProcessTasks.Cancelled,
            },
            states);
        var cancelled = Assert.Single(await AuditAsync(instanceId, AuditActions.TaskCancelled));
        Assert.Equal("maria", cancelled.Actor);
        JsonAssert.Equal(
            JsonNode.Parse($$"""{ "taskId": "{{tasks["u3"]}}", "step": "review", "reason": "Fixed" }"""),
            JsonNode.Parse(cancelled.Details));
        Assert.Equal(0, await WorkItemsAsync(instanceId, ProcessStarts.TaskDeadlineWorkItemKind));
        Assert.Equal(0, await WorkItemsAsync(instanceId, ProcessStarts.TaskEscalateWorkItemKind));

        // The deciding task and the accountable user are the latest completed task and its person.
        Assert.Equal(tasks["u2"], await fixture.ScalarAsync("SELECT decision_task FROM axis.process_instances WHERE id = @id", ("id", instanceId)));
        Assert.Equal("u2", await fixture.ScalarAsync("SELECT accountable_user FROM axis.process_instances WHERE id = @id", ("id", instanceId)));

        await fixture.RunUntilIdleAsync(CancellationToken);
        Assert.Equal(ProcessStarts.Completed, (await fixture.InstanceAsync(instanceId)).State);
    }

    [Fact]
    public async Task Cancelling_a_task_that_does_not_decide_the_group_keeps_the_instance_waiting_and_the_deadline()
    {
        var subjectId = await fixture.InsertShipmentAsync(("u1", 1), ("u2", 1), ("u3", 1));
        var instanceId = await fixture.StartOnSubjectAsync("ReviewLines", subjectId, fixture.FirstReleaseId);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var first = (await fixture.TasksAsync(instanceId)).OrderBy(task => task.Id).First();
        Assert.Equal(1, await WorkItemsAsync(instanceId, ProcessStarts.TaskDeadlineWorkItemKind));

        var result = await fixture.CancelTaskAsync(instanceId, first.Id, fixture.Model, CancellationToken);

        Assert.Equal(TaskCancelOutcome.Cancelled, result.Outcome);
        Assert.Equal(ProcessStarts.Waiting, result.State);
        Assert.Equal((ProcessStarts.Waiting, 2L, "review", false), await fixture.InstanceAsync(instanceId));
        var tasks = await fixture.TasksAsync(instanceId);
        Assert.Equal(1, tasks.Count(task => task.State == ProcessTasks.Cancelled));
        Assert.Equal(2, tasks.Count(task => task.State == ProcessTasks.Open));
        Assert.Equal(ProcessTasks.Cancelled, tasks.Single(task => task.Id == first.Id).State);

        // The group's deadline stays, also when it hangs on the cancelled task. Only the task's own escalation goes.
        Assert.Equal(1, await WorkItemsAsync(instanceId, ProcessStarts.TaskDeadlineWorkItemKind));
        Assert.Equal(2, await WorkItemsAsync(instanceId, ProcessStarts.TaskEscalateWorkItemKind));
        var row = (await fixture.HistoryAsync(instanceId))[^1];
        Assert.Equal(("review", 2L, null), (row.Step, row.Revision, row.Decision));
        JsonAssert.Equal(JsonNode.Parse($$"""{ "command": "cancel", "taskId": "{{first.Id}}" }"""), JsonNode.Parse(row.Output!));
        var cancelled = Assert.Single(await AuditAsync(instanceId, AuditActions.TaskCancelled));
        Assert.Equal("maria", cancelled.Actor);
        Assert.Equal("Fixed", JsonNode.Parse(cancelled.Details)!["reason"]!.GetValue<string>());
        Assert.Empty(await AuditAsync(instanceId, AuditActions.TaskClosed));
    }

    [Fact]
    public async Task A_deciding_cancel_with_no_completed_task_keeps_the_deciding_task_and_the_accountable_user()
    {
        var (releaseId, model) = await ActivateCompletionAsync("""{ "rule": "count", "count": 2, "otherwise": "reject" }""");
        var subjectId = await fixture.InsertShipmentAsync(("u1", 1), ("u2", 1));
        var instanceId = await fixture.StartOnSubjectAsync("ReviewLines", subjectId, releaseId);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var tasks = await TasksByPersonAsync(instanceId);
        var before = await DecidingAsync(instanceId);

        var result = await fixture.CancelTaskAsync(instanceId, tasks["u1"], model, CancellationToken);

        Assert.Equal(TaskCancelOutcome.Cancelled, result.Outcome);
        Assert.Equal((ProcessStarts.Running, 3L, "rejected", false), await fixture.InstanceAsync(instanceId));
        Assert.Equal(before, await DecidingAsync(instanceId));
        var decided = (await fixture.HistoryAsync(instanceId))[^1];
        Assert.Equal(("reject", "rejected"), (decided.Decision, decided.Next));

        // The other task is closed, and its record names the cancelled task as the one that decided.
        var states = (await fixture.TasksAsync(instanceId)).ToDictionary(task => task.Assignee, task => task.State);
        Assert.Equal(
            new Dictionary<string, string> { ["u1"] = ProcessTasks.Cancelled, ["u2"] = ProcessTasks.Closed },
            states);
        var closed = Assert.Single(await AuditAsync(instanceId, AuditActions.TaskClosed));
        Assert.Equal("system", closed.Actor);
        JsonAssert.Equal(
            JsonNode.Parse($$"""{ "taskId": "{{tasks["u2"]}}", "decidingTaskId": "{{tasks["u1"]}}" }"""),
            JsonNode.Parse(closed.Details));
    }

    [Fact]
    public async Task The_last_task_of_a_group_that_can_still_be_answered_is_not_cancelled()
    {
        var (releaseId, model) = await ActivateCompletionAsync("""{ "rule": "all", "otherwise": "reject" }""");
        var subjectId = await fixture.InsertShipmentAsync(("u1", 1), ("u2", 1));
        var instanceId = await fixture.StartOnSubjectAsync("ReviewLines", subjectId, releaseId);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var tasks = (await fixture.TasksAsync(instanceId)).OrderBy(task => task.Id).ToList();
        Assert.Equal(TaskCancelOutcome.Cancelled, (await fixture.CancelTaskAsync(instanceId, tasks[0].Id, model, CancellationToken)).Outcome);
        var history = (await fixture.HistoryAsync(instanceId)).Count;

        var refused = await fixture.CancelTaskAsync(instanceId, tasks[1].Id, model, CancellationToken);

        Assert.Equal(TaskCancelOutcome.LastTask, refused.Outcome);
        Assert.Equal(ProcessTasks.Open, (await fixture.TasksAsync(instanceId)).Single(task => task.Id == tasks[1].Id).State);
        Assert.Equal((ProcessStarts.Waiting, 2L, "review", false), await fixture.InstanceAsync(instanceId));
        Assert.Equal(history, (await fixture.HistoryAsync(instanceId)).Count);
        Assert.Single(await AuditAsync(instanceId, AuditActions.TaskCancelled));

        var again = await fixture.CancelTaskAsync(instanceId, tasks[0].Id, model, CancellationToken);
        Assert.Equal(TaskCancelOutcome.NotOpen, again.Outcome);
    }

    // A copy of StepApp whose ReviewLines has the given completion.
    private async Task<(Guid ReleaseId, ApplicationModel Model)> ActivateCompletionAsync(string completion)
    {
        var path = Path.Combine(ProcessStepFixture.StepAppFolder, "processes", "review-lines.json");
        var edited = (await File.ReadAllTextAsync(path, CancellationToken))
            .Replace("""{ "rule": "majority", "otherwise": "approve" }""", completion, StringComparison.Ordinal);
        Assert.Contains(completion, edited, StringComparison.Ordinal);
        return await fixture.ActivateCopyWithFilesAsync(("processes/review-lines.json", edited));
    }

    private async Task<Dictionary<string, Guid>> TasksByPersonAsync(Guid instanceId) =>
        (await fixture.TasksAsync(instanceId)).ToDictionary(task => task.Assignee, task => task.Id);

    private async Task<(object? Task, object? User)> DecidingAsync(Guid instanceId) =>
        (await fixture.ScalarAsync("SELECT decision_task FROM axis.process_instances WHERE id = @id", ("id", instanceId)),
            await fixture.ScalarAsync("SELECT accountable_user FROM axis.process_instances WHERE id = @id", ("id", instanceId)));

    private Task<long> WorkItemsAsync(Guid instanceId, string kind) =>
        fixture.CountAsync(
            """
            SELECT count(*) FROM axis.process_work_items
            WHERE kind = @kind AND task_id IN (SELECT id FROM axis.process_tasks WHERE process_instance_id = @id)
            """,
            ("kind", kind),
            ("id", instanceId));

    private async Task<IReadOnlyList<(string Actor, string Details)>> AuditAsync(Guid instanceId, string action)
    {
        await using var command = fixture.DataSource.CreateCommand(
            "SELECT actor, details::text FROM axis.audit_records WHERE process_instance_id = @id AND action = @action ORDER BY id");
        command.Parameters.AddWithValue("id", instanceId);
        command.Parameters.AddWithValue("action", action);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var rows = new List<(string, string)>();
        while (await reader.ReadAsync(CancellationToken))
        {
            rows.Add((reader.GetString(0), reader.GetString(1)));
        }

        return rows;
    }
}
