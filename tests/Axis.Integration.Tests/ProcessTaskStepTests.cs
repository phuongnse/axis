using System.Text.Json.Nodes;
using Axis.Data.Audit;
using Axis.Processes.Instances;
using Npgsql;

namespace Axis.Integration.Tests;

public sealed class ProcessTaskStepTests(ProcessStepFixture fixture) : IClassFixture<ProcessStepFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Task_step_for_the_department_manager_creates_an_open_task_and_the_instance_waits()
    {
        var department = await fixture.InsertDepartmentAsync("maria");
        var subjectId = await fixture.InsertRequestAsync(500m, 1, department);
        var instanceId = await fixture.StartAsync("Approve", subjectId, fixture.FirstReleaseId);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Waiting, 2L, "approve", false), await fixture.InstanceAsync(instanceId));
        var task = Assert.Single(await fixture.TasksAsync(instanceId));
        Assert.Equal((ProcessTasks.Open, ProcessTasks.UserAssignee, "maria"), (task.State, task.AssigneeKind, task.Assignee));
        Assert.True(fixture.Model.TryGetForm("RequestReview", out var form));
        Assert.Equal(form.Id, task.FormId);
        Assert.Equal(task.CreatedAt + TimeSpan.FromDays(3), task.DueAt);
        Assert.Equal(TimeSpan.FromDays(3), task.DueIn);

        var row = Assert.Single(await fixture.HistoryAsync(instanceId));
        Assert.Equal(("approve", 1L, null), (row.Step, row.Revision, row.Error));
        var output = JsonNode.Parse(row.Output!)!;
        Assert.Equal(ProcessStarts.Waiting, output["state"]!.GetValue<string>());
        Assert.Equal(task.Id, output["taskId"]!.GetValue<Guid>());

        Assert.Equal([AuditActions.TaskCreated], await fixture.SystemAuditActionsAsync(instanceId));
        Assert.Equal(
            $$"""{"step": "approve", "taskId": "{{task.Id}}"}""",
            (string?)await fixture.ScalarAsync(
                "SELECT details::text FROM axis.audit_records WHERE process_instance_id = @id AND action = @action AND actor = 'system'",
                ("id", instanceId),
                ("action", AuditActions.TaskCreated)));
        Assert.Equal(0L, await WorkItemCountAsync(instanceId));
    }

    [Fact]
    public async Task Task_step_whose_user_expression_uses_now_assigns_the_task_with_the_step_time()
    {
        // The assignee is the manager only when now() has a time, so a step that evaluates the
        // expression without its transaction time fails instead.
        var department = await fixture.InsertDepartmentAsync("maria");
        var subjectId = await fixture.InsertRequestAsync(500m, 1, department);
        var instanceId = await fixture.StartAsync("TimedApprove", subjectId, fixture.FirstReleaseId);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Waiting, 2L, "approve", false), await fixture.InstanceAsync(instanceId));
        var task = Assert.Single(await fixture.TasksAsync(instanceId));
        Assert.Equal((ProcessTasks.Open, ProcessTasks.UserAssignee, "maria"), (task.State, task.AssigneeKind, task.Assignee));
        var row = Assert.Single(await fixture.HistoryAsync(instanceId));
        Assert.Equal(("approve", 1L, null), (row.Step, row.Revision, row.Error));
    }

    [Fact]
    public async Task Task_step_for_a_role_stores_the_role_name_and_no_due_date_without_due_in()
    {
        var subjectId = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("RoleApprove", subjectId, fixture.FirstReleaseId);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Waiting, 2L, "approve", false), await fixture.InstanceAsync(instanceId));
        var task = Assert.Single(await fixture.TasksAsync(instanceId));
        Assert.Equal((ProcessTasks.Open, ProcessTasks.RoleAssignee, "finance"), (task.State, task.AssigneeKind, task.Assignee));
        Assert.Null(task.DueAt);
        Assert.Equal(0L, await WorkItemCountAsync(instanceId));
    }

    [Fact]
    public async Task Task_step_whose_user_expression_gives_null_fails_the_instance_and_stores_no_task()
    {
        var department = await fixture.InsertDepartmentAsync(manager: null);
        var subjectId = await fixture.InsertRequestAsync(500m, 1, department);
        var instanceId = await fixture.StartAsync("Approve", subjectId, fixture.FirstReleaseId);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Failed, 2L, "approve", true), await fixture.InstanceAsync(instanceId));
        var row = Assert.Single(await fixture.HistoryAsync(instanceId));
        Assert.Equal("The assignee of the task step 'approve' gave no user.", row.Error);
        Assert.Null(row.Output);
        Assert.Empty(await fixture.TasksAsync(instanceId));
        Assert.Equal([AuditActions.ProcessFailed], await fixture.SystemAuditActionsAsync(instanceId));
    }

    [Fact]
    public async Task Task_step_for_several_people_creates_one_open_task_for_each_distinct_person_in_one_group()
    {
        var subjectId = await fixture.InsertShipmentAsync(("u1", 1), ("u2", 1), ("u1", 2));
        var instanceId = await fixture.StartOnSubjectAsync("ReviewLines", subjectId, fixture.FirstReleaseId);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Waiting, 2L, "review", false), await fixture.InstanceAsync(instanceId));
        await using var connection = await fixture.DataSource.OpenConnectionAsync(CancellationToken);
        var tasks = await TaskQueries.ListByInstanceAsync(connection, instanceId, CancellationToken);
        Assert.Equal(2, tasks.Count);
        Assert.All(tasks, task => Assert.Equal(ProcessTasks.Open, task.State));
        Assert.Equal(["u1", "u2"], tasks.Select(task => task.Assignee).Order().ToArray());
        Assert.All(tasks, task => Assert.Equal(ProcessTasks.UserAssignee, task.AssigneeKind));
        var groupId = Assert.Single(tasks.Select(task => task.GroupId).Distinct());
        Assert.NotNull(groupId);
        var dueAt = Assert.Single(tasks.Select(task => task.DueAt).Distinct());
        Assert.NotNull(dueAt);

        foreach (var task in tasks)
        {
            var inbox = await TaskQueries.ListOpenAsync(connection, fixture.Model.Manifest.Id, task.Assignee, [], 1, 100, CancellationToken);
            Assert.Equal(task.Id, Assert.Single(inbox.Items, item => item.ProcessInstanceId == instanceId).Id);
        }

        // The tasks are in the order their people first appear in the lines: u1, then u2.
        var row = Assert.Single(await fixture.HistoryAsync(instanceId));
        Assert.Null(row.Error);
        var output = JsonNode.Parse(row.Output!)!;
        Assert.Equal(ProcessStarts.Waiting, output["state"]!.GetValue<string>());
        Assert.Equal(groupId, output["groupId"]!.GetValue<Guid>());
        var taskIds = output["taskIds"]!.AsArray().Select(node => node!.GetValue<Guid>()).ToArray();
        Assert.Equal(["u1", "u2"], taskIds.Select(id => tasks.Single(task => task.Id == id).Assignee).ToArray());

        Assert.Equal([AuditActions.TaskCreated], await fixture.SystemAuditActionsAsync(instanceId));
        var details = JsonNode.Parse((string)(await fixture.ScalarAsync(
            "SELECT details::text FROM axis.audit_records WHERE process_instance_id = @id AND action = @action AND actor = 'system'",
            ("id", instanceId),
            ("action", AuditActions.TaskCreated)))!)!;
        Assert.Equal("review", details["step"]!.GetValue<string>());
        Assert.Equal(groupId, details["groupId"]!.GetValue<Guid>());
        Assert.Equal(taskIds, details["taskIds"]!.AsArray().Select(node => node!.GetValue<Guid>()).ToArray());

        foreach (var task in tasks)
        {
            Assert.Equal(1L, await fixture.CountAsync(
                "SELECT count(*) FROM axis.process_work_items WHERE task_id = @task AND kind = @kind",
                ("task", task.Id),
                ("kind", ProcessStarts.TaskEscalateWorkItemKind)));
        }

        var first = (Guid)(await fixture.ScalarAsync(
            "SELECT id FROM axis.process_tasks WHERE group_id = @group ORDER BY id LIMIT 1",
            ("group", groupId!.Value)))!;
        var deadline = (Guid)(await fixture.ScalarAsync(
            "SELECT task_id FROM axis.process_work_items WHERE process_instance_id = @id AND kind = @kind",
            ("id", instanceId),
            ("kind", ProcessStarts.TaskDeadlineWorkItemKind)))!;
        Assert.Equal(first, deadline);
    }

    [Fact]
    public async Task Task_step_for_several_people_fails_the_instance_for_a_blank_user_and_stores_no_task()
    {
        var subjectId = await fixture.InsertShipmentAsync(("u1", 1), ("  ", 1));
        var instanceId = await fixture.StartOnSubjectAsync("ReviewLines", subjectId, fixture.FirstReleaseId);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Failed, 2L, "review", true), await fixture.InstanceAsync(instanceId));
        var row = Assert.Single(await fixture.HistoryAsync(instanceId));
        Assert.Equal("The people of the task step 'review' gave no user for item 1 of 'lines'.", row.Error);
        Assert.Null(row.Output);
        Assert.Empty(await fixture.TasksAsync(instanceId));
        Assert.Equal([AuditActions.ProcessFailed], await fixture.SystemAuditActionsAsync(instanceId));
    }

    [Fact]
    public async Task Task_step_for_several_people_fails_the_instance_for_a_missing_user_and_stores_no_task()
    {
        var subjectId = await fixture.InsertShipmentAsync(("u1", 1), (null, 1));
        var instanceId = await fixture.StartOnSubjectAsync("ReviewLines", subjectId, fixture.FirstReleaseId);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Failed, 2L, "review", true), await fixture.InstanceAsync(instanceId));
        var row = Assert.Single(await fixture.HistoryAsync(instanceId));
        Assert.Equal("The people of the task step 'review' gave no user for item 1 of 'lines'.", row.Error);
        Assert.Empty(await fixture.TasksAsync(instanceId));
    }

    [Fact]
    public async Task Task_step_for_several_people_fails_the_instance_for_an_empty_collection_and_stores_no_task()
    {
        var subjectId = await fixture.InsertShipmentAsync();
        var instanceId = await fixture.StartOnSubjectAsync("ReviewLines", subjectId, fixture.FirstReleaseId);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Failed, 2L, "review", true), await fixture.InstanceAsync(instanceId));
        var row = Assert.Single(await fixture.HistoryAsync(instanceId));
        Assert.Equal("The task step 'review' has no people, because 'lines' is empty.", row.Error);
        Assert.Null(row.Output);
        Assert.Empty(await fixture.TasksAsync(instanceId));
        Assert.Equal([AuditActions.ProcessFailed], await fixture.SystemAuditActionsAsync(instanceId));
    }

    [Fact]
    public async Task Task_step_for_several_people_over_a_references_field_creates_one_task_for_each_distinct_manager()
    {
        var first = await fixture.InsertDepartmentAsync("maria");
        var second = await fixture.InsertDepartmentAsync("maria");
        var third = await fixture.InsertDepartmentAsync("omar");
        var subjectId = await fixture.InsertShipmentAsync(("u1", 1));
        await fixture.LinkDepartmentsAsync(subjectId, first, second, third);
        var instanceId = await fixture.StartOnSubjectAsync("ReviewDepartments", subjectId, fixture.FirstReleaseId);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Waiting, 2L, "review", false), await fixture.InstanceAsync(instanceId));
        await using var connection = await fixture.DataSource.OpenConnectionAsync(CancellationToken);
        var tasks = await TaskQueries.ListByInstanceAsync(connection, instanceId, CancellationToken);
        Assert.Equal(2, tasks.Count);
        Assert.All(tasks, task => Assert.Equal(ProcessTasks.Open, task.State));
        Assert.Equal(["maria", "omar"], tasks.Select(task => task.Assignee).Order().ToArray());
        Assert.NotNull(Assert.Single(tasks.Select(task => task.GroupId).Distinct()));
        Assert.Equal(0L, await WorkItemCountAsync(instanceId));
    }

    [Fact]
    public async Task Task_step_for_several_people_over_a_references_field_fails_the_instance_when_nothing_is_linked()
    {
        var subjectId = await fixture.InsertShipmentAsync(("u1", 1));
        var instanceId = await fixture.StartOnSubjectAsync("ReviewDepartments", subjectId, fixture.FirstReleaseId);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Failed, 2L, "review", true), await fixture.InstanceAsync(instanceId));
        var row = Assert.Single(await fixture.HistoryAsync(instanceId));
        Assert.Equal("The task step 'review' has no people, because 'departments' is empty.", row.Error);
        Assert.Empty(await fixture.TasksAsync(instanceId));
    }

    [Fact]
    public async Task Locking_one_task_of_a_group_locks_every_task_of_the_group()
    {
        var subjectId = await fixture.InsertShipmentAsync(("u1", 1), ("u2", 1), ("u3", 1));
        var instanceId = await fixture.StartOnSubjectAsync("ReviewLines", subjectId, fixture.FirstReleaseId);
        await fixture.RunUntilIdleAsync(CancellationToken);
        await using var setup = await fixture.DataSource.OpenConnectionAsync(CancellationToken);
        var tasks = (await TaskQueries.ListByInstanceAsync(setup, instanceId, CancellationToken)).OrderBy(task => task.Id).ToArray();
        Assert.Equal(3, tasks.Length);

        await using var holder = await fixture.DataSource.OpenConnectionAsync(CancellationToken);
        await using var holderTransaction = await holder.BeginTransactionAsync(CancellationToken);
        var locked = await TaskQueries.LockAsync(holderTransaction, tasks[1].Id, CancellationToken);
        Assert.Equal(tasks[1].Id, locked!.Id);

        await using var other = await fixture.DataSource.OpenConnectionAsync(CancellationToken);
        foreach (var sibling in new[] { tasks[0], tasks[2] })
        {
            await using var otherTransaction = await other.BeginTransactionAsync(CancellationToken);
            await using var command = new NpgsqlCommand("SELECT id FROM axis.process_tasks WHERE id = @id FOR UPDATE NOWAIT", other, otherTransaction);
            command.Parameters.AddWithValue("id", sibling.Id);
            var failure = await Assert.ThrowsAsync<PostgresException>(() => command.ExecuteScalarAsync(CancellationToken));
            Assert.Equal(PostgresErrorCodes.LockNotAvailable, failure.SqlState);
        }
    }

    [Fact]
    public async Task Locking_a_missing_task_gives_null()
    {
        await using var connection = await fixture.DataSource.OpenConnectionAsync(CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);

        Assert.Null(await TaskQueries.LockAsync(transaction, Guid.NewGuid(), CancellationToken));
    }

    private Task<long> WorkItemCountAsync(Guid instanceId) =>
        fixture.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id", ("id", instanceId));
}
