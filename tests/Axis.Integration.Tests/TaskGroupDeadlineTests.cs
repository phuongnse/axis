using System.Text.Json.Nodes;
using Axis.Data.Audit;
using Axis.Processes.Instances;
using Axis.Processes.Storage;

namespace Axis.Integration.Tests;

/// <summary>
/// The deadline of a task for several people belongs to the group, see
/// <c>docs/reference/task-deadlines.md#escalations-and-deadline</c>. The <c>ReviewLines</c> process of
/// StepApp has a deadline to its <c>done</c> end step. The tests set the answered and decided states
/// of the tasks in the database and make the deadline item due themselves.
/// </summary>
public sealed class TaskGroupDeadlineTests(ProcessStepFixture fixture) : IClassFixture<ProcessStepFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_deadline_expires_every_open_task_of_the_group_even_when_its_own_task_was_answered()
    {
        var (instanceId, tasks) = await StartGroupAsync();
        var (first, second, third) = (tasks[0], tasks[1], tasks[2]);
        await fixture.ScalarAsync(
            "UPDATE axis.process_tasks SET state = 'completed', outcome = 'approve', completed_by = assignee, completed_at = now() WHERE id = @id",
            ("id", first.Id));
        await MakeDeadlineDueAsync(instanceId);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Dictionary<Guid, string> states;
        await using (var connection = await fixture.DataSource.OpenConnectionAsync(CancellationToken))
        {
            states = (await TaskQueries.ListByInstanceAsync(connection, instanceId, CancellationToken)).ToDictionary(task => task.Id, task => task.State);
        }

        Assert.Equal(ProcessTasks.Completed, states[first.Id]);
        Assert.Equal(ProcessTasks.Expired, states[second.Id]);
        Assert.Equal(ProcessTasks.Expired, states[third.Id]);
        Assert.Equal(
            2L,
            await fixture.CountAsync(
                "SELECT count(*) FROM axis.process_tasks WHERE process_instance_id = @id AND state = 'expired' AND expired_at IS NOT NULL",
                ("id", instanceId)));

        Assert.Equal((ProcessStarts.Completed, 4L, "done", true), await fixture.InstanceAsync(instanceId));
        var history = await fixture.HistoryAsync(instanceId);
        var row = Assert.Single(history, h => h.Decision == "deadline");
        Assert.Equal("review", row.Step);
        var output = JsonNode.Parse(row.Output!)!;
        Assert.Equal(first.GroupId, output["groupId"]!.GetValue<Guid>());
        Assert.Equal([second.Id, third.Id], output["taskIds"]!.AsArray().Select(node => node!.GetValue<Guid>()).ToArray());
        Assert.Equal("done", output["next"]!.GetValue<string>());
        Assert.Single(history, h => h.Step == "done");

        Assert.Equal([AuditActions.TaskCreated, AuditActions.TaskExpired, AuditActions.TaskExpired, AuditActions.ProcessCompleted], await fixture.SystemAuditActionsAsync(instanceId));
        var expired = new List<Guid>();
        await using (var command = fixture.DataSource.CreateCommand(
            "SELECT details->>'taskId' FROM axis.audit_records WHERE process_instance_id = @id AND action = @action ORDER BY id"))
        {
            command.Parameters.AddWithValue("id", instanceId);
            command.Parameters.AddWithValue("action", AuditActions.TaskExpired);
            await using var reader = await command.ExecuteReaderAsync(CancellationToken);
            while (await reader.ReadAsync(CancellationToken))
            {
                expired.Add(Guid.Parse(reader.GetString(0)));
            }
        }

        Assert.Equal(new[] { second.Id, third.Id }.Order().ToArray(), expired.Order().ToArray());
        Assert.Equal(
            0L,
            await fixture.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id", ("id", instanceId)));
    }

    [Fact]
    public async Task The_deadline_of_a_decided_group_is_discarded_and_nothing_expires()
    {
        var (instanceId, tasks) = await StartGroupAsync();
        await fixture.ScalarAsync(
            "UPDATE axis.process_tasks SET state = 'completed', outcome = 'approve', completed_by = assignee, completed_at = now() WHERE id = @id",
            ("id", tasks[0].Id));
        await fixture.ScalarAsync(
            "UPDATE axis.process_tasks SET state = 'closed' WHERE id = ANY(@ids)",
            ("ids", new[] { tasks[1].Id, tasks[2].Id }));
        await MakeDeadlineDueAsync(instanceId);
        var before = await fixture.InstanceAsync(instanceId);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(
            0L,
            await fixture.CountAsync(
                "SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id AND kind = 'task.deadline'",
                ("id", instanceId)));
        Assert.Equal(
            0L,
            await fixture.CountAsync(
                "SELECT count(*) FROM axis.process_tasks WHERE process_instance_id = @id AND state = 'expired'",
                ("id", instanceId)));
        Assert.Equal(
            0L,
            await fixture.CountAsync(
                "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
                ("id", instanceId),
                ("action", AuditActions.TaskExpired)));
        Assert.Equal(before, await fixture.InstanceAsync(instanceId));
    }

    private async Task<(Guid InstanceId, IReadOnlyList<ProcessTaskRow> Tasks)> StartGroupAsync()
    {
        var subjectId = await fixture.InsertShipmentAsync(("u1", 1), ("u2", 1), ("u3", 1));
        var instanceId = await fixture.StartOnSubjectAsync("ReviewLines", subjectId, fixture.FirstReleaseId);
        await fixture.RunUntilIdleAsync(CancellationToken);

        await using var connection = await fixture.DataSource.OpenConnectionAsync(CancellationToken);
        var tasks = (await TaskQueries.ListByInstanceAsync(connection, instanceId, CancellationToken))
            .OrderBy(task => task.Id.ToString(), StringComparer.Ordinal)
            .ToList();
        Assert.Equal(3, tasks.Count);
        Assert.Equal((ProcessStarts.Waiting, 2L, "review", false), await fixture.InstanceAsync(instanceId));
        return (instanceId, tasks);
    }

    private async Task MakeDeadlineDueAsync(Guid instanceId) =>
        await fixture.ScalarAsync(
            "UPDATE axis.process_work_items SET due_at = now() - interval '1 minute' WHERE process_instance_id = @id AND kind = 'task.deadline'",
            ("id", instanceId));
}
