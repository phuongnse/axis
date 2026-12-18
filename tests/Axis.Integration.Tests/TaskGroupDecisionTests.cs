using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Configuration.Tests;
using Axis.Data.Audit;
using Axis.Processes.Instances;

namespace Axis.Integration.Tests;

public sealed class TaskGroupDecisionTests(ProcessStepFixture fixture) : IClassFixture<ProcessStepFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Majority_of_three_is_decided_by_two_agreeing_answers_and_closes_the_third_task()
    {
        var subjectId = await fixture.InsertShipmentAsync(("u1", 1), ("u2", 1), ("u3", 1));
        var instanceId = await fixture.StartOnSubjectAsync("ReviewLines", subjectId, fixture.FirstReleaseId);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var tasks = await TasksByPersonAsync(instanceId);

        var denied = await fixture.AnswerAndCommitAsync(fixture.Model, fixture.FirstReleaseId, tasks["u3"], "u4", "approve", CancellationToken);
        Assert.Equal(TaskCompletionOutcome.Denied, denied.Outcome);

        var first = await fixture.AnswerAndCommitAsync(fixture.Model, fixture.FirstReleaseId, tasks["u1"], "u1", "approve", CancellationToken);

        Assert.Equal(TaskCompletionOutcome.Completed, first.Outcome);
        Assert.Equal((ProcessStarts.Waiting, 2L, "review", false), await fixture.InstanceAsync(instanceId));
        var answered = (await LastHistoryAsync(instanceId));
        Assert.Equal(("review", 2L, null), (answered.Step, answered.Revision, answered.Decision));
        AssertJson(
            $$"""{ "taskId": "{{tasks["u1"]}}", "outcome": "approve" }""",
            answered.Output!);
        Assert.Equal(1, await WorkItemsAsync(instanceId, ProcessStarts.TaskDeadlineWorkItemKind));
        Assert.Equal(2, await WorkItemsAsync(instanceId, ProcessStarts.TaskEscalateWorkItemKind));
        Assert.Equal(1, await AuditCountAsync(instanceId, AuditActions.TaskCompleted));

        var second = await fixture.AnswerAndCommitAsync(fixture.Model, fixture.FirstReleaseId, tasks["u2"], "u2", "approve", CancellationToken);

        Assert.Equal(TaskCompletionOutcome.Completed, second.Outcome);
        Assert.Equal((ProcessStarts.Running, 3L, "done", false), await fixture.InstanceAsync(instanceId));
        var decided = (await LastHistoryAsync(instanceId));
        Assert.Equal(("review", 2L, "approve", "done"), (decided.Step, decided.Revision, decided.Decision, decided.Next));
        AssertJson(
            $$"""{ "taskId": "{{tasks["u2"]}}", "outcome": "approve", "decided": true, "next": "done" }""",
            decided.Output!);
        var states = (await fixture.TasksAsync(instanceId)).ToDictionary(task => task.Assignee, task => task.State);
        Assert.Equal(
            new Dictionary<string, string> { ["u1"] = ProcessTasks.Completed, ["u2"] = ProcessTasks.Completed, ["u3"] = ProcessTasks.Closed },
            states);
        var closed = Assert.Single(await ClosedAuditAsync(instanceId));
        Assert.Equal("system", closed.Actor);
        AssertJson(
            $$"""{ "taskId": "{{tasks["u3"]}}", "decidingTaskId": "{{tasks["u2"]}}" }""",
            closed.Details);
        Assert.Equal(0, await WorkItemsAsync(instanceId, ProcessStarts.TaskDeadlineWorkItemKind));
        Assert.Equal(0, await WorkItemsAsync(instanceId, ProcessStarts.TaskEscalateWorkItemKind));

        var late = await fixture.AnswerAndCommitAsync(fixture.Model, fixture.FirstReleaseId, tasks["u3"], "u3", "approve", CancellationToken);
        Assert.Equal(TaskCompletionOutcome.AlreadyCompleted, late.Outcome);

        await fixture.RunUntilIdleAsync(CancellationToken);
        Assert.Equal(ProcessStarts.Completed, (await fixture.InstanceAsync(instanceId)).State);
    }

    [Fact]
    public async Task All_with_two_different_answers_takes_otherwise()
    {
        var (releaseId, model) = await ActivateCompletionAsync("""{ "rule": "all", "otherwise": "reject" }""");
        var subjectId = await fixture.InsertShipmentAsync(("u1", 1), ("u2", 1));
        var instanceId = await fixture.StartOnSubjectAsync("ReviewLines", subjectId, releaseId);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var tasks = await TasksByPersonAsync(instanceId);

        await fixture.AnswerAndCommitAsync(model, releaseId, tasks["u1"], "u1", "reject", CancellationToken);
        Assert.Equal((ProcessStarts.Waiting, 2L, "review", false), await fixture.InstanceAsync(instanceId));

        var result = await fixture.AnswerAndCommitAsync(model, releaseId, tasks["u2"], "u2", "approve", CancellationToken);

        Assert.Equal(TaskCompletionOutcome.Completed, result.Outcome);
        var decided = (await LastHistoryAsync(instanceId));
        Assert.Equal(("reject", "rejected"), (decided.Decision, decided.Next));
        var output = JsonNode.Parse(decided.Output!)!;
        Assert.Equal("approve", output["outcome"]!.GetValue<string>());
        Assert.True(output["decided"]!.GetValue<bool>());
        Assert.Equal((ProcessStarts.Running, 3L, "rejected", false), await fixture.InstanceAsync(instanceId));
        await fixture.RunUntilIdleAsync(CancellationToken);
        Assert.Equal(ProcessStarts.Completed, (await fixture.InstanceAsync(instanceId)).State);
    }

    [Fact]
    public async Task Count_of_two_is_decided_by_the_second_matching_answer()
    {
        var (releaseId, model) = await ActivateCompletionAsync("""{ "rule": "count", "count": 2, "otherwise": "reject" }""");
        var subjectId = await fixture.InsertShipmentAsync(("u1", 1), ("u2", 1), ("u3", 1));
        var instanceId = await fixture.StartOnSubjectAsync("ReviewLines", subjectId, releaseId);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var tasks = await TasksByPersonAsync(instanceId);

        await fixture.AnswerAndCommitAsync(model, releaseId, tasks["u1"], "u1", "approve", CancellationToken);
        await fixture.AnswerAndCommitAsync(model, releaseId, tasks["u2"], "u2", "reject", CancellationToken);
        Assert.Equal((ProcessStarts.Waiting, 2L, "review", false), await fixture.InstanceAsync(instanceId));

        var result = await fixture.AnswerAndCommitAsync(model, releaseId, tasks["u3"], "u3", "approve", CancellationToken);

        Assert.Equal(TaskCompletionOutcome.Completed, result.Outcome);
        var decided = (await LastHistoryAsync(instanceId));
        Assert.Equal(("approve", "done"), (decided.Decision, decided.Next));
        Assert.Equal((ProcessStarts.Running, 3L, "done", false), await fixture.InstanceAsync(instanceId));
        Assert.All(await fixture.TasksAsync(instanceId), task => Assert.Equal(ProcessTasks.Completed, task.State));
        Assert.Empty(await ClosedAuditAsync(instanceId));
    }

    [Fact]
    public async Task Two_answers_at_once_decide_the_task_exactly_once()
    {
        var subjectId = await fixture.InsertShipmentAsync(("u1", 1), ("u2", 1), ("u3", 1));
        var instanceId = await fixture.StartOnSubjectAsync("ReviewLines", subjectId, fixture.FirstReleaseId);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var tasks = await TasksByPersonAsync(instanceId);
        await fixture.AnswerAndCommitAsync(fixture.Model, fixture.FirstReleaseId, tasks["u1"], "u1", "approve", CancellationToken);

        await using var a = await fixture.DataSource.OpenConnectionAsync(CancellationToken);
        await using var transactionA = await a.BeginTransactionAsync(CancellationToken);
        var winner = await fixture.AnswerAsync(transactionA, fixture.Model, fixture.FirstReleaseId, tasks["u2"], "u2", "approve", CancellationToken);
        Assert.Equal(TaskCompletionOutcome.Completed, winner.Outcome);

        await using var b = await fixture.DataSource.OpenConnectionAsync(CancellationToken);
        await using var transactionB = await b.BeginTransactionAsync(CancellationToken);
        var second = Task.Run(
            () => fixture.AnswerAsync(transactionB, fixture.Model, fixture.FirstReleaseId, tasks["u3"], "u3", "approve", CancellationToken),
            CancellationToken);
        await fixture.WaitUntilBlockedOnLockAsync(second);

        await transactionA.CommitAsync(CancellationToken);
        var loser = await second;
        await transactionB.RollbackAsync(CancellationToken);

        Assert.Equal(TaskCompletionOutcome.AlreadyCompleted, loser.Outcome);
        var rows = await fixture.HistoryAsync(instanceId);
        var decided = Assert.Single(rows, row => row.Decision is not null);
        Assert.True(JsonNode.Parse(decided.Output!)!["decided"]!.GetValue<bool>());
        Assert.Single(await ClosedAuditAsync(instanceId));
        Assert.Equal((ProcessStarts.Running, 3L, "done", false), await fixture.InstanceAsync(instanceId));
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

    // jsonb keeps no key order, so compare the parsed values.
    private static void AssertJson(string expected, string actual) =>
        JsonAssert.Equal(JsonNode.Parse(expected), JsonNode.Parse(actual));

    private async Task<HistoryRow> LastHistoryAsync(Guid instanceId)
    {
        var rows = await fixture.HistoryAsync(instanceId);
        return rows[^1];
    }

    private async Task<Dictionary<string, Guid>> TasksByPersonAsync(Guid instanceId) =>
        (await fixture.TasksAsync(instanceId)).ToDictionary(task => task.Assignee, task => task.Id);

    private Task<long> WorkItemsAsync(Guid instanceId, string kind) =>
        fixture.CountAsync(
            """
            SELECT count(*) FROM axis.process_work_items
            WHERE kind = @kind AND task_id IN (SELECT id FROM axis.process_tasks WHERE process_instance_id = @id)
            """,
            ("kind", kind),
            ("id", instanceId));

    private Task<long> AuditCountAsync(Guid instanceId, string action) =>
        fixture.CountAsync("SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action", ("id", instanceId), ("action", action));

    private async Task<IReadOnlyList<(string Actor, string Details)>> ClosedAuditAsync(Guid instanceId)
    {
        await using var command = fixture.DataSource.CreateCommand(
            "SELECT actor, details::text FROM axis.audit_records WHERE process_instance_id = @id AND action = @action ORDER BY id");
        command.Parameters.AddWithValue("id", instanceId);
        command.Parameters.AddWithValue("action", AuditActions.TaskClosed);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var rows = new List<(string, string)>();
        while (await reader.ReadAsync(CancellationToken))
        {
            rows.Add((reader.GetString(0), reader.GetString(1)));
        }

        return rows;
    }
}
