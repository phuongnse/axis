using System.Net;
using System.Text.Json;
using Axis.Configuration.Diagnostics;
using Axis.Data.Naming;
using Axis.Hosting.Problems;
using Axis.Processes.Instances;
using Axis.Server.Tests;
using Microsoft.AspNetCore.Mvc.Testing;
using static Axis.Integration.Tests.TaskApiFixture;

namespace Axis.Integration.Tests;

public sealed class ProcessInstanceDetailTests(TaskApiFixture fixture) : IClassFixture<TaskApiFixture>
{
    private const string NotFoundTitle = "No instance of this process exists with this id.";

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_failed_instance_shows_its_path_up_to_the_failed_step_with_the_stored_error()
    {
        var instance = await StartAndRunAsync(TenantA, "Break");

        using var body = await GetOkAsync(TenantA, "Break", instance);

        var root = body.RootElement;
        Assert.Equal(
            ["id", "process", "processTitleKey", "subjectEntity", "subjectId", "subjectLabel", "releaseId", "releaseNumber", "state", "step", "revision", "createdAt", "endedAt", "timerDueAt", "startedBy", "input", "result", "variables", "parent", "subProcesses", "graph", "path", "paths", "tasks", "calls", "commands", "studio"],
            root.EnumerateObject().Select(property => property.Name));
        Assert.Equal(instance, root.GetProperty("id").GetGuid());
        Assert.Equal("Break", root.GetProperty("process").GetString());
        Assert.Equal("processes.break.title", root.GetProperty("processTitleKey").GetString());
        Assert.Equal("failed", root.GetProperty("state").GetString());
        Assert.Equal(JsonValueKind.Null, root.GetProperty("timerDueAt").ValueKind);
        Assert.Equal(JsonValueKind.Null, root.GetProperty("parent").ValueKind);
        Assert.Empty(root.GetProperty("subProcesses").EnumerateArray());
        Assert.Equal(DateTimeKind.Utc, root.GetProperty("createdAt").GetDateTime().Kind);
        var path = Assert.Single(root.GetProperty("path").EnumerateArray());
        Assert.Equal(
            ["step", "startedAt", "finishedAt", "decision", "output", "error", "problem", "traceId", "read", "made", "pathId", "pass"],
            path.EnumerateObject().Select(property => property.Name));
        Assert.Equal(JsonValueKind.Null, path.GetProperty("read").ValueKind);
        var made = path.GetProperty("made");
        Assert.Equal(["changes", "event", "notified", "created"], made.EnumerateObject().Select(property => property.Name));
        Assert.All(made.EnumerateObject(), part => Assert.Equal(JsonValueKind.Null, part.Value.ValueKind));
        Assert.Equal("lower", path.GetProperty("step").GetString());
        Assert.Equal("The record update was rejected: /values/amount: request.amountNegative", path.GetProperty("error").GetString());
        Assert.Equal(("writeRefused", 0), (path.GetProperty("problem").GetProperty("code").GetString(), path.GetProperty("problem").GetProperty("values").EnumerateObject().Count()));
        Assert.Equal(JsonValueKind.Null, path.GetProperty("output").ValueKind);
        Assert.Equal(JsonValueKind.Null, path.GetProperty("decision").ValueKind);
        Assert.Empty(root.GetProperty("tasks").EnumerateArray());
        Assert.Empty(root.GetProperty("calls").EnumerateArray());
    }

    [Fact]
    public async Task A_waiting_instance_shows_its_open_task_with_the_assignee_kind_and_assignee()
    {
        var instance = await StartAndRunAsync(TenantA, "RoleApprove");
        var taskId = await fixture.TaskIdAsync(TenantA, instance);
        // PostgreSQL keeps microseconds.
        var due = DateTime.UtcNow.AddDays(2);
        var dueAt = new DateTime(due.Ticks - (due.Ticks % 10), DateTimeKind.Utc);
        await fixture.ExecuteAsync(
            TenantA,
            "UPDATE axis.process_tasks SET due_at = @due, claimed_by = 'lena', claimed_at = now() WHERE id = @id",
            ("due", dueAt),
            ("id", taskId));

        using var body = await GetOkAsync(TenantA, "RoleApprove", instance);

        var root = body.RootElement;
        Assert.Equal("waiting", root.GetProperty("state").GetString());
        Assert.Equal("approve", root.GetProperty("step").GetString());
        Assert.Equal(JsonValueKind.Null, root.GetProperty("timerDueAt").ValueKind);
        var task = Assert.Single(root.GetProperty("tasks").EnumerateArray());
        Assert.Equal(
            ["id", "step", "assigneeKind", "assignee", "assigneeId", "state", "outcome", "completedBy", "completedById", "createdAt", "dueAt", "completedAt", "commands", "pathId", "pass"],
            task.EnumerateObject().Select(property => property.Name));
        Assert.Equal(taskId, task.GetProperty("id").GetGuid());
        Assert.Equal("approve", task.GetProperty("step").GetString());
        Assert.Equal("role", task.GetProperty("assigneeKind").GetString());
        Assert.Equal("finance", task.GetProperty("assignee").GetString());
        Assert.Equal("lena", task.GetProperty("assigneeId").GetString());
        Assert.Equal(DateTimeKind.Utc, task.GetProperty("dueAt").GetDateTime().Kind);
        Assert.Equal(dueAt, task.GetProperty("dueAt").GetDateTime());
        Assert.Equal("open", task.GetProperty("state").GetString());
        Assert.Equal(JsonValueKind.Null, task.GetProperty("outcome").ValueKind);
        Assert.Equal(JsonValueKind.Null, task.GetProperty("completedBy").ValueKind);
        Assert.Equal(JsonValueKind.Null, task.GetProperty("completedById").ValueKind);
        Assert.Equal(JsonValueKind.Null, task.GetProperty("completedAt").ValueKind);
        Assert.Empty(task.GetProperty("commands").EnumerateArray());

        var path = Assert.Single(root.GetProperty("path").EnumerateArray());
        Assert.Equal("approve", path.GetProperty("step").GetString());
        Assert.Equal("waiting", path.GetProperty("output").GetProperty("state").GetString());
        Assert.Equal(taskId, path.GetProperty("output").GetProperty("taskId").GetGuid());

        var graph = root.GetProperty("graph");
        Assert.Equal("approve", graph.GetProperty("start").GetString());
        var steps = graph.GetProperty("steps").EnumerateArray().ToList();
        Assert.Equal(["approve", "done"], steps.Select(step => step.GetProperty("name").GetString()));
        Assert.Equal(["name", "type", "labelKey", "event", "eventLabelKey", "transitions", "block", "branch", "completion"], steps[0].EnumerateObject().Select(property => property.Name));
        Assert.Equal("task", steps[0].GetProperty("type").GetString());
        Assert.Equal("request.approve", steps[0].GetProperty("labelKey").GetString());
        Assert.Equal([("done", "approve")], Transitions(steps[0]));
        var outcome = Assert.Single(steps[0].GetProperty("transitions").EnumerateArray());
        Assert.Equal(["next", "on", "branch", "labelKey", "after"], outcome.EnumerateObject().Select(property => property.Name));
        Assert.Equal("task.approve", outcome.GetProperty("labelKey").GetString());
        Assert.Equal(JsonValueKind.Null, outcome.GetProperty("branch").ValueKind);
        Assert.Equal(JsonValueKind.Null, outcome.GetProperty("after").ValueKind);
        Assert.Equal(JsonValueKind.Null, steps[0].GetProperty("event").ValueKind);
        Assert.Equal(JsonValueKind.Null, steps[0].GetProperty("eventLabelKey").ValueKind);
        Assert.Equal("end", steps[1].GetProperty("type").GetString());
        Assert.Equal(JsonValueKind.Null, steps[1].GetProperty("labelKey").ValueKind);
        Assert.Empty(steps[1].GetProperty("transitions").EnumerateArray());
    }

    [Fact]
    public async Task A_completed_instance_gives_its_end_step_and_the_values_its_steps_wrote_and_a_waiting_one_gives_none()
    {
        var subject = await fixture.InsertRequestAsync(TenantA, null);
        var instance = await fixture.StartAsync(TenantA, "Submit", subject);
        await fixture.RunUntilIdleAsync(TenantA, CancellationToken);
        using var record = await GetRecordAsync(TenantA, subject);
        var recorded = record.RootElement.GetProperty("values");

        using var body = await GetOkAsync(TenantA, "Submit", instance);

        Assert.Equal("completed", body.RootElement.GetProperty("state").GetString());
        Assert.Equal(JsonValueKind.Null, body.RootElement.GetProperty("input").ValueKind);
        Assert.Equal("processes.submit.title", body.RootElement.GetProperty("processTitleKey").GetString());
        var result = body.RootElement.GetProperty("result");
        Assert.Equal(["step", "values"], result.EnumerateObject().Select(property => property.Name));
        Assert.Equal("done", result.GetProperty("step").GetString());
        var values = result.GetProperty("values").EnumerateArray().ToList();
        Assert.Equal(["status", "submittedAt"], values.Select(value => value.GetProperty("name").GetString()));
        Assert.All(values, value =>
        {
            Assert.Equal(["name", "value", "hidden"], value.EnumerateObject().Select(property => property.Name));
            Assert.False(value.GetProperty("hidden").GetBoolean());
        });
        Assert.Equal("submitted", values[0].GetProperty("value").GetString());
        Assert.Equal(recorded.GetProperty("submittedAt").GetString(), values[1].GetProperty("value").GetString());

        // The record changes later, but the instance keeps the values it completed with.
        Assert.True(fixture.Model.TryGetEntity("Request", out var request));
        await fixture.ExecuteAsync(
            TenantA,
            $"UPDATE {EntityNaming.QualifiedTable(EntityNaming.Table(request.Id))} SET {EntityNaming.Column("status")} = 'draft' WHERE {EntityNaming.IdColumn} = @id",
            ("id", subject));
        using var later = await GetOkAsync(TenantA, "Submit", instance);
        Assert.Equal("submitted", later.RootElement.GetProperty("result").GetProperty("values")[0].GetProperty("value").GetString());

        var waiting = await StartAndRunAsync(TenantA, "RoleApprove");
        using var waitingBody = await GetOkAsync(TenantA, "RoleApprove", waiting);
        Assert.Equal("waiting", waitingBody.RootElement.GetProperty("state").GetString());
        Assert.Equal(JsonValueKind.Null, waitingBody.RootElement.GetProperty("result").ValueKind);
    }

    [Fact]
    public async Task A_user_who_may_not_read_a_written_field_gets_that_value_as_null_and_hidden()
    {
        var instance = await StartAndRunAsync(TenantA, "Submit");

        using var body = await GetOkAsync(TenantA, "Submit", instance, "carl");

        var values = body.RootElement.GetProperty("result").GetProperty("values").EnumerateArray().ToList();
        Assert.Equal(["status", "submittedAt"], values.Select(value => value.GetProperty("name").GetString()));
        Assert.All(values, value =>
        {
            Assert.Equal(JsonValueKind.Null, value.GetProperty("value").ValueKind);
            Assert.True(value.GetProperty("hidden").GetBoolean());
        });
        Assert.DoesNotContain("\"submitted\"", body.RootElement.GetProperty("result").ToString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_values_of_a_result_follow_the_subjects_field_order_and_a_field_the_entity_no_longer_has_comes_last()
    {
        var instance = await StartAndRunAsync(TenantA, "Submit");
        // jsonb sorts keys by length and then by bytes, which is status, comment, divisor, legacy. Request declares divisor, status, comment.
        await fixture.ExecuteAsync(
            TenantA,
            "UPDATE axis.process_instances SET result = '{\"comment\": \"c\", \"status\": \"submitted\", \"divisor\": 3, \"legacy\": 1}'::jsonb WHERE id = @id",
            ("id", instance));

        using var body = await GetOkAsync(TenantA, "Submit", instance);

        var values = body.RootElement.GetProperty("result").GetProperty("values").EnumerateArray().ToList();
        Assert.Equal(["divisor", "status", "comment", "legacy"], values.Select(value => value.GetProperty("name").GetString()));
        Assert.Equal(3, values[0].GetProperty("value").GetInt32());
        Assert.False(values[2].GetProperty("hidden").GetBoolean());
        Assert.True(values[3].GetProperty("hidden").GetBoolean());
    }

    [Fact]
    public async Task An_instance_that_completed_before_the_result_was_kept_has_values_null()
    {
        var instance = await StartAndRunAsync(TenantA, "Submit");
        await fixture.ExecuteAsync(TenantA, "UPDATE axis.process_instances SET result = NULL WHERE id = @id", ("id", instance));

        using var body = await GetOkAsync(TenantA, "Submit", instance);

        var result = body.RootElement.GetProperty("result");
        Assert.Equal("done", result.GetProperty("step").GetString());
        Assert.Equal(JsonValueKind.Null, result.GetProperty("values").ValueKind);
    }

    [Fact]
    public async Task A_completed_task_shows_the_name_and_the_id_of_the_person_who_completed_it()
    {
        var instance = await StartAndRunAsync(TenantA, "RoleApprove");
        var taskId = await fixture.TaskIdAsync(TenantA, instance);
        await fixture.InsertProfileAsync(TenantA, "maria", "Maria Manager");
        await fixture.ExecuteAsync(
            TenantA,
            "UPDATE axis.process_tasks SET state = 'completed', outcome = 'approve', completed_by = 'maria', completed_at = now() WHERE id = @id",
            ("id", taskId));

        using var body = await GetOkAsync(TenantA, "RoleApprove", instance);

        var task = Assert.Single(body.RootElement.GetProperty("tasks").EnumerateArray());
        Assert.Equal("completed", task.GetProperty("state").GetString());
        Assert.Equal("Maria Manager", task.GetProperty("completedBy").GetString());
        Assert.Equal("maria", task.GetProperty("completedById").GetString());
        Assert.Equal("finance", task.GetProperty("assignee").GetString());
        Assert.Equal(JsonValueKind.Null, task.GetProperty("assigneeId").ValueKind);
        Assert.Equal(JsonValueKind.Null, task.GetProperty("dueAt").ValueKind);
    }

    [Fact]
    public async Task A_user_assignee_shows_by_name_and_a_user_without_a_profile_shows_by_id()
    {
        var instance = await StartAndRunAsync(TenantA, "RoleApprove");
        var taskId = await fixture.TaskIdAsync(TenantA, instance);
        await fixture.InsertProfileAsync(TenantA, "fiona", "Fiona Finance");
        await fixture.ExecuteAsync(
            TenantA,
            "UPDATE axis.process_tasks SET assignee_kind = 'user', assignee = 'fiona', state = 'completed', outcome = 'approve', completed_by = 'nobody-with-a-profile', completed_at = now() WHERE id = @id",
            ("id", taskId));

        using var body = await GetOkAsync(TenantA, "RoleApprove", instance);

        var task = Assert.Single(body.RootElement.GetProperty("tasks").EnumerateArray());
        Assert.Equal("user", task.GetProperty("assigneeKind").GetString());
        Assert.Equal("Fiona Finance", task.GetProperty("assignee").GetString());
        Assert.Equal("fiona", task.GetProperty("assigneeId").GetString());
        Assert.Equal("nobody-with-a-profile", task.GetProperty("completedBy").GetString());
        Assert.Equal("nobody-with-a-profile", task.GetProperty("completedById").GetString());
    }

    [Fact]
    public async Task A_reader_with_the_author_role_gets_the_studio_address_and_one_without_it_gets_null()
    {
        var instance = await StartAndRunAsync(TenantA, "RoleApprove");
        Assert.True(fixture.Model.TryGetProcess("RoleApprove", out var process));
        var folder = Directory.CreateTempSubdirectory("axis-studio-detail-");
        try
        {
            await using var factory = fixture.Factory.WithWebHostBuilder(builder =>
            {
                builder.UseSetting("Studio:AuthorRole", "finance");
                builder.UseSetting("Studio:Folders:0", folder.FullName);
            });

            using var author = await GetOkAsync(factory, "lena", TenantA, "RoleApprove", instance);
            using var reader = await GetOkAsync(factory, "ines", TenantA, "RoleApprove", instance);

            var studio = author.RootElement.GetProperty("studio");
            Assert.Equal(["app", "resource"], studio.EnumerateObject().Select(property => property.Name));
            Assert.Equal("StepApp", studio.GetProperty("app").GetString());
            Assert.Equal(process.Id, studio.GetProperty("resource").GetGuid());
            Assert.Equal(JsonValueKind.Null, reader.RootElement.GetProperty("studio").ValueKind);
        }
        finally
        {
            folder.Delete(recursive: true);
        }

        // Studio is off in the default host, so even the user who holds the role has no address.
        using var off = await GetOkAsync(TenantA, "RoleApprove", instance, "lena");
        Assert.Equal(JsonValueKind.Null, off.RootElement.GetProperty("studio").ValueKind);
    }

    [Fact]
    public async Task A_waiting_timer_shows_its_due_time()
    {
        var instance = await StartAndRunAsync(TenantA, "TimerWait");
        var dueAt = Assert.IsType<DateTime>(await fixture.ScalarAsync(
            TenantA,
            "SELECT due_at FROM axis.process_work_items WHERE process_instance_id = @id AND kind = 'process.timer'",
            ("id", instance)));

        using var body = await GetOkAsync(TenantA, "TimerWait", instance);

        var root = body.RootElement;
        Assert.Equal("waiting", root.GetProperty("state").GetString());
        Assert.Equal("pause", root.GetProperty("step").GetString());
        Assert.Equal("Request", root.GetProperty("subjectEntity").GetString());
        var timerDueAt = root.GetProperty("timerDueAt").GetDateTime();
        Assert.Equal(DateTimeKind.Utc, timerDueAt.Kind);
        Assert.Equal(dueAt.ToUniversalTime(), timerDueAt);
    }

    [Fact]
    public async Task A_timer_item_from_an_older_revision_is_not_shown()
    {
        var instance = await StartAndRunAsync(TenantA, "TimerWait");
        await fixture.ExecuteAsync(
            TenantA,
            "UPDATE axis.process_work_items SET revision = revision - 1 WHERE process_instance_id = @id AND kind = 'process.timer'",
            ("id", instance));

        using var body = await GetOkAsync(TenantA, "TimerWait", instance);

        var root = body.RootElement;
        Assert.Equal("waiting", root.GetProperty("state").GetString());
        Assert.Equal(JsonValueKind.Null, root.GetProperty("timerDueAt").ValueKind);
    }

    [Fact]
    public async Task After_a_newer_release_is_activated_the_graph_is_still_the_pinned_releases()
    {
        var instance = await StartAndRunAsync(TenantB, "RoleApprove");
        await fixture.ActivateEditedAsync(
            TenantB,
            (path, content) => path == Path.Combine("processes", "role-approve.json") ? content.Replace("\"done\"", "\"closed\"", StringComparison.Ordinal) : content);

        using var body = await GetOkAsync(TenantB, "RoleApprove", instance);

        var root = body.RootElement;
        Assert.Equal(fixture.ReleaseId(TenantB), root.GetProperty("releaseId").GetGuid());
        var steps = root.GetProperty("graph").GetProperty("steps").EnumerateArray().ToList();
        Assert.Equal(["approve", "done"], steps.Select(step => step.GetProperty("name").GetString()));
        Assert.Equal([("done", "approve")], Transitions(steps[0]));
    }

    [Fact]
    public async Task A_decision_graph_names_each_branch_by_its_index_and_the_fallback_otherwise()
    {
        var subject = await fixture.InsertRequestAsync(TenantA, null);
        var instance = await fixture.StartAsync(TenantA, "Divide", subject);

        using var body = await GetOkAsync(TenantA, "Divide", instance);

        var root = body.RootElement;
        var steps = root.GetProperty("graph").GetProperty("steps").EnumerateArray().ToList();
        Assert.Equal("check", root.GetProperty("graph").GetProperty("start").GetString());
        Assert.Equal("decision", steps[0].GetProperty("type").GetString());
        Assert.Equal([("done", "0"), ("done", "otherwise")], Transitions(steps[0]));
        Assert.Equal("request.check", steps[0].GetProperty("labelKey").GetString());
        var transitions = steps[0].GetProperty("transitions").EnumerateArray().ToList();
        Assert.Equal("branch1", transitions[0].GetProperty("branch").GetString());
        Assert.Equal("request.check.divided", transitions[0].GetProperty("labelKey").GetString());
        Assert.Equal(JsonValueKind.Null, transitions[1].GetProperty("branch").ValueKind);
        Assert.Equal(JsonValueKind.Null, transitions[1].GetProperty("labelKey").ValueKind);
        Assert.Equal("end", steps[1].GetProperty("type").GetString());
        Assert.Empty(steps[1].GetProperty("transitions").EnumerateArray());
        Assert.Empty(root.GetProperty("path").EnumerateArray());
        Assert.Empty(root.GetProperty("tasks").EnumerateArray());
    }

    [Fact]
    public async Task A_decision_run_gives_the_fields_its_condition_read_with_the_values_it_saw()
    {
        var subject = await fixture.InsertRequestAsync(TenantA, null, divisor: 2, amount: 10);
        var instance = await fixture.StartAsync(TenantA, "Divide", subject);
        await fixture.RunUntilIdleAsync(TenantA, CancellationToken);

        using var body = await GetOkAsync(TenantA, "Divide", instance);

        var check = body.RootElement.GetProperty("path").EnumerateArray().Single(entry => entry.GetProperty("step").GetString() == "check");
        var read = check.GetProperty("read").EnumerateArray().ToList();
        Assert.Equal(["amount", "divisor"], read.Select(value => value.GetProperty("name").GetString()));
        Assert.All(read, value =>
        {
            Assert.Equal(["name", "value", "hidden"], value.EnumerateObject().Select(property => property.Name));
            Assert.False(value.GetProperty("hidden").GetBoolean());
        });
        Assert.Equal(10m, read[0].GetProperty("value").GetDecimal());
        Assert.Equal(2, read[1].GetProperty("value").GetInt64());
        Assert.Equal(JsonValueKind.Null, check.GetProperty("made").GetProperty("changes").ValueKind);
        var done = body.RootElement.GetProperty("path").EnumerateArray().Single(entry => entry.GetProperty("step").GetString() == "done");
        Assert.Equal(JsonValueKind.Null, done.GetProperty("read").ValueKind);
    }

    [Fact]
    public async Task A_decision_run_hides_only_the_value_of_a_field_the_user_may_not_read()
    {
        var subject = await fixture.InsertRequestAsync(TenantA, null, divisor: 2, amount: 10);
        var instance = await fixture.StartAsync(TenantA, "Divide", subject);
        await fixture.RunUntilIdleAsync(TenantA, CancellationToken);

        using var body = await GetOkAsync(TenantA, "Divide", instance, "carl");

        var check = body.RootElement.GetProperty("path").EnumerateArray().Single(entry => entry.GetProperty("step").GetString() == "check");
        var read = check.GetProperty("read").EnumerateArray().ToList();
        Assert.Equal(["amount", "divisor"], read.Select(value => value.GetProperty("name").GetString()));
        Assert.Equal((10m, false), (read[0].GetProperty("value").GetDecimal(), read[0].GetProperty("hidden").GetBoolean()));
        Assert.Equal((JsonValueKind.Null, true), (read[1].GetProperty("value").ValueKind, read[1].GetProperty("hidden").GetBoolean()));
    }

    [Fact]
    public async Task A_task_completion_that_saves_values_gives_the_field_it_changed_with_the_value_before_and_after()
    {
        var department = await fixture.InsertDepartmentAsync(TenantA, "maria");
        var subject = await fixture.InsertRequestAsync(TenantA, department);
        var instance = await fixture.StartAsync(TenantA, "Decide", subject);
        await fixture.RunUntilIdleAsync(TenantA, CancellationToken);
        var task = await fixture.TaskIdAsync(TenantA, instance);
        using (var maria = fixture.CreateClient().SignedInAs("maria"))
        using (var request = RecordApiFixture.Request(
            HttpMethod.Post,
            $"/api/apps/StepApp/tasks/{task:D}/complete",
            Host(TenantA),
            """{ "outcome": "approve", "values": { "comment": "Fine" }, "version": 1 }"""))
        {
            using var response = await maria.SendAsync(request, CancellationToken);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        }

        await fixture.RunUntilIdleAsync(TenantA, CancellationToken);
        using var body = await GetOkAsync(TenantA, "Decide", instance, "maria");

        var path = body.RootElement.GetProperty("path").EnumerateArray().ToList();
        var completed = Assert.Single(path, entry => entry.GetProperty("step").GetString() == "decide" && entry.GetProperty("decision").ValueKind == JsonValueKind.String);
        Assert.Equal("approve", completed.GetProperty("decision").GetString());
        var change = Assert.Single(completed.GetProperty("made").GetProperty("changes").EnumerateArray());
        Assert.Equal("comment", change.GetProperty("field").GetString());
        Assert.Equal(JsonValueKind.Null, change.GetProperty("before").ValueKind);
        Assert.Equal("Fine", change.GetProperty("after").GetString());
        Assert.False(change.GetProperty("hidden").GetBoolean());
        var waiting = Assert.Single(path, entry => entry.GetProperty("step").GetString() == "decide" && entry.GetProperty("decision").ValueKind == JsonValueKind.Null);
        Assert.Equal(JsonValueKind.Null, waiting.GetProperty("made").GetProperty("changes").ValueKind);
    }

    [Fact]
    public async Task An_update_record_run_gives_each_field_it_changed_with_the_value_before_and_after()
    {
        var subject = await fixture.InsertRequestAsync(TenantA, null);
        var instance = await fixture.StartAsync(TenantA, "Submit", subject);
        await fixture.RunUntilIdleAsync(TenantA, CancellationToken);
        using var record = await GetRecordAsync(TenantA, subject);
        var recorded = record.RootElement.GetProperty("values");

        using var body = await GetOkAsync(TenantA, "Submit", instance);

        var path = body.RootElement.GetProperty("path").EnumerateArray().ToList();
        var made = path.Single(entry => entry.GetProperty("step").GetString() == "submit").GetProperty("made");
        Assert.Equal(["changes", "event", "notified", "created"], made.EnumerateObject().Select(property => property.Name));
        var changes = made.GetProperty("changes").EnumerateArray().ToList();
        Assert.Equal(["status", "submittedAt"], changes.Select(change => change.GetProperty("field").GetString()));
        Assert.All(changes, change =>
        {
            Assert.Equal(["field", "before", "after", "hidden"], change.EnumerateObject().Select(property => property.Name));
            Assert.Equal(JsonValueKind.Null, change.GetProperty("before").ValueKind);
            Assert.False(change.GetProperty("hidden").GetBoolean());
        });
        Assert.Equal("submitted", changes[0].GetProperty("after").GetString());
        Assert.Equal(recorded.GetProperty("submittedAt").GetString(), changes[1].GetProperty("after").GetString());
        Assert.Equal(JsonValueKind.Null, made.GetProperty("event").ValueKind);
        Assert.Equal(JsonValueKind.Null, made.GetProperty("notified").ValueKind);
        Assert.Equal(JsonValueKind.Null, made.GetProperty("created").ValueKind);
        var done = path.Single(entry => entry.GetProperty("step").GetString() == "done");
        Assert.Equal(JsonValueKind.Null, done.GetProperty("made").GetProperty("changes").ValueKind);
    }

    [Fact]
    public async Task A_raise_event_run_gives_the_event_and_each_payload_field_hidden_over_the_fields_its_expression_reads()
    {
        var subject = await fixture.InsertRequestAsync(TenantA, null, divisor: 2, amount: 10);
        var instance = await fixture.StartAsync(TenantA, "Announce", subject);
        await fixture.RunUntilIdleAsync(TenantA, CancellationToken);

        using var allowed = await GetOkAsync(TenantA, "Announce", instance);
        using var denied = await GetOkAsync(TenantA, "Announce", instance, "carl");

        var announce = allowed.RootElement.GetProperty("path").EnumerateArray().Single(entry => entry.GetProperty("step").GetString() == "announce");
        var made = announce.GetProperty("made");
        var raised = made.GetProperty("event");
        Assert.Equal(["name", "fields"], raised.EnumerateObject().Select(property => property.Name));
        Assert.Equal("RequestNoted", raised.GetProperty("name").GetString());
        var fields = raised.GetProperty("fields").EnumerateArray().ToList();
        Assert.Equal(["title", "ratio"], fields.Select(field => field.GetProperty("name").GetString()));
        Assert.All(fields, field =>
        {
            Assert.Equal(["name", "value", "hidden"], field.EnumerateObject().Select(property => property.Name));
            Assert.False(field.GetProperty("hidden").GetBoolean());
        });
        Assert.Equal(RequestTitle(subject), fields[0].GetProperty("value").GetString());
        Assert.Equal(5m, fields[1].GetProperty("value").GetDecimal());
        Assert.Equal(JsonValueKind.Null, made.GetProperty("changes").ValueKind);
        Assert.Equal(JsonValueKind.Null, made.GetProperty("notified").ValueKind);
        Assert.Equal(JsonValueKind.Null, made.GetProperty("created").ValueKind);
        var done = allowed.RootElement.GetProperty("path").EnumerateArray().Single(entry => entry.GetProperty("step").GetString() == "done");
        Assert.Equal(JsonValueKind.Null, done.GetProperty("made").GetProperty("event").ValueKind);

        // The clerk reads the title and the amount, not the divisor, so only the ratio is hidden.
        var clerkFields = denied.RootElement.GetProperty("path").EnumerateArray()
            .Single(entry => entry.GetProperty("step").GetString() == "announce")
            .GetProperty("made").GetProperty("event").GetProperty("fields").EnumerateArray().ToList();
        Assert.Equal((false, fields[0].GetProperty("value").GetString()), (clerkFields[0].GetProperty("hidden").GetBoolean(), clerkFields[0].GetProperty("value").GetString()));
        Assert.Equal((true, JsonValueKind.Null), (clerkFields[1].GetProperty("hidden").GetBoolean(), clerkFields[1].GetProperty("value").ValueKind));
    }

    [Fact]
    public async Task An_in_app_notify_run_gives_its_user_and_role_recipients_the_channels_and_the_subject()
    {
        await fixture.InsertProfileAsync(TenantA, "nora", "Nora Notified");
        var subject = await fixture.InsertRequestAsync(TenantA, null, title: "nora");
        var instance = await fixture.StartAsync(TenantA, "Notify", subject);
        await fixture.RunUntilIdleAsync(TenantA, CancellationToken);

        using var body = await GetOkAsync(TenantA, "Notify", instance);

        var tell = body.RootElement.GetProperty("path").EnumerateArray().Single(entry => entry.GetProperty("step").GetString() == "tell");
        var notified = tell.GetProperty("made").GetProperty("notified");
        Assert.Equal(["to", "channels", "subject"], notified.EnumerateObject().Select(property => property.Name));
        var to = notified.GetProperty("to").EnumerateArray().ToList();
        Assert.All(to, recipient => Assert.Equal(["kind", "name", "id", "hidden"], recipient.EnumerateObject().Select(property => property.Name)));
        Assert.Equal(
            [("user", "Nora Notified", "nora", false), ("role", "reviewer", null, false)],
            to.Select(recipient => (recipient.GetProperty("kind").GetString(), recipient.GetProperty("name").GetString(), recipient.GetProperty("id").GetString(), recipient.GetProperty("hidden").GetBoolean())));
        Assert.Equal(["inApp"], notified.GetProperty("channels").EnumerateArray().Select(channel => channel.GetString()));
        Assert.Equal("request.notice.subject", notified.GetProperty("subject").GetString());
        var done = body.RootElement.GetProperty("path").EnumerateArray().Single(entry => entry.GetProperty("step").GetString() == "done");
        Assert.Equal(JsonValueKind.Null, done.GetProperty("made").GetProperty("notified").ValueKind);
    }

    [Fact]
    public async Task An_email_only_notify_run_gives_its_recipients_without_an_in_app_row_and_hides_an_address_the_user_may_not_read()
    {
        var (release, model) = await fixture.ActivateEditedWithModelAsync(
            TenantB,
            (path, content) => path == Path.Combine("processes", "notify-email.json")
                ? content.Replace("\"to\": [{ \"user\": \"title\" }]", "\"to\": [{ \"user\": \"title\" }, { \"email\": \"comment\" }]", StringComparison.Ordinal)
                : content);
        await fixture.InsertProfileAsync(TenantB, "nora", "Nora Notified");
        var subject = await fixture.InsertRequestAsync(TenantB, null, title: "nora");
        Assert.True(fixture.Model.TryGetEntity("Request", out var request));
        await fixture.ExecuteAsync(
            TenantB,
            $"UPDATE {EntityNaming.QualifiedTable(EntityNaming.Table(request.Id))} SET {EntityNaming.Column("comment")} = 'nora@example.com' WHERE {EntityNaming.IdColumn} = @id",
            ("id", subject));
        var instance = await fixture.StartAsync(TenantB, "NotifyByEmail", subject, release, model);
        await fixture.RunUntilIdleAsync(TenantB, CancellationToken);

        using var allowed = await GetOkAsync(TenantB, "NotifyByEmail", instance);
        using var denied = await GetOkAsync(TenantB, "NotifyByEmail", instance, "carl");

        var notified = allowed.RootElement.GetProperty("path").EnumerateArray()
            .Single(entry => entry.GetProperty("step").GetString() == "tell").GetProperty("made").GetProperty("notified");
        Assert.Equal(["email"], notified.GetProperty("channels").EnumerateArray().Select(channel => channel.GetString()));
        Assert.Equal(
            [("user", "Nora Notified", "nora", false), ("email", "nora@example.com", null, false)],
            notified.GetProperty("to").EnumerateArray().Select(recipient => (recipient.GetProperty("kind").GetString(), recipient.GetProperty("name").GetString(), recipient.GetProperty("id").GetString(), recipient.GetProperty("hidden").GetBoolean())));
        var clerkTo = denied.RootElement.GetProperty("path").EnumerateArray()
            .Single(entry => entry.GetProperty("step").GetString() == "tell").GetProperty("made").GetProperty("notified").GetProperty("to").EnumerateArray().ToList();
        Assert.Equal(("user", "Nora Notified", false), (clerkTo[0].GetProperty("kind").GetString(), clerkTo[0].GetProperty("name").GetString(), clerkTo[0].GetProperty("hidden").GetBoolean()));
        Assert.Equal(("email", JsonValueKind.Null, true), (clerkTo[1].GetProperty("kind").GetString(), clerkTo[1].GetProperty("name").ValueKind, clerkTo[1].GetProperty("hidden").GetBoolean()));

        // An email-only run stores no in-app row, so the recipients come from the step history.
        var notificationId = Guid.Parse((string)(await fixture.ScalarAsync(
            TenantB, "SELECT output->>'notificationId' FROM axis.process_step_history WHERE process_instance_id = @id AND step = 'tell'", ("id", instance)))!);
        Assert.Equal(0L, await fixture.ScalarAsync(TenantB, "SELECT count(*) FROM axis.notifications WHERE id = @id", ("id", notificationId)));
    }

    [Fact]
    public async Task A_create_record_run_gives_the_entity_and_the_id_of_the_record_it_created()
    {
        var (release, model) = await fixture.ActivateEditedWithModelAsync(
            TenantB,
            (path, content) => path == Path.Combine("policies", "inspector-access.json")
                ? content.Replace(
                    "{ \"name\": \"submitInspect\"",
                    "{ \"name\": \"logDepartmentInspect\", \"process\": \"LogDepartment\", \"actions\": [\"inspect\"] },\n    { \"name\": \"submitInspect\"",
                    StringComparison.Ordinal)
                : content,
            added: new Dictionary<string, string>
            {
                ["processes/log-department.json"] =
                    """
                    {
                      "id": "5b0e7f3a-91c4-4d28-a6e5-0c8d2f4b7a19",
                      "kind": "process",
                      "title": { "textKey": "processes.submit.title" },
                      "name": "LogDepartment",
                      "formatVersion": 1,
                      "entity": "Request",
                      "start": "log",
                      "steps": [
                        { "name": "log", "type": "operation", "operation": "createRecord", "entity": "Department", "set": { "name": "title" }, "next": "done" },
                        { "name": "done", "type": "end" }
                      ]
                    }
                    """,
            });
        var subject = await fixture.InsertRequestAsync(TenantB, null);
        var instance = await fixture.StartAsync(TenantB, "LogDepartment", subject, release, model);
        await fixture.RunUntilIdleAsync(TenantB, CancellationToken);

        using var body = await GetOkAsync(TenantB, "LogDepartment", instance);

        var path = body.RootElement.GetProperty("path").EnumerateArray().ToList();
        var log = path.Single(entry => entry.GetProperty("step").GetString() == "log");
        var created = log.GetProperty("made").GetProperty("created");
        Assert.Equal(["entity", "id"], created.EnumerateObject().Select(property => property.Name));
        Assert.Equal("Department", created.GetProperty("entity").GetString());
        Assert.Equal(log.GetProperty("output").GetProperty("recordId").GetGuid(), created.GetProperty("id").GetGuid());
        Assert.Equal(JsonValueKind.Null, log.GetProperty("made").GetProperty("event").ValueKind);
        Assert.Equal(JsonValueKind.Null, path.Single(entry => entry.GetProperty("step").GetString() == "done").GetProperty("made").GetProperty("created").ValueKind);
    }

    [Fact]
    public async Task A_wait_event_graph_gives_its_event_and_the_timeout_after()
    {
        var instance = await StartAndRunAsync(TenantA, "WaitEvent");

        using var body = await GetOkAsync(TenantA, "WaitEvent", instance);

        var steps = body.RootElement.GetProperty("graph").GetProperty("steps").EnumerateArray().ToList();
        var wait = steps[0];
        Assert.Equal("waitEvent", wait.GetProperty("type").GetString());
        Assert.Equal("request.await", wait.GetProperty("labelKey").GetString());
        Assert.Equal("RequestNoted", wait.GetProperty("event").GetString());
        Assert.Equal(JsonValueKind.Null, wait.GetProperty("eventLabelKey").ValueKind);
        Assert.Equal([("done", (string?)null), ("timedOut", "timeout")], Transitions(wait));
        var transitions = wait.GetProperty("transitions").EnumerateArray().ToList();
        Assert.Equal(JsonValueKind.Null, transitions[0].GetProperty("after").ValueKind);
        Assert.Equal("PT1H", transitions[1].GetProperty("after").GetString());
        Assert.Equal(JsonValueKind.Null, steps[1].GetProperty("event").ValueKind);
    }

    [Fact]
    public async Task A_parent_lists_its_sub_processes_and_each_sub_process_names_its_parent()
    {
        var parent = await StartAndRunAsync(TenantA, "RoleApprove");
        var first = await StartChildAsync(TenantA, "Decide", parent, "fulfil");
        var second = await StartChildAsync(TenantA, "Decide", parent, "fulfil");
        await fixture.ExecuteAsync(
            TenantA,
            "UPDATE axis.process_instances SET state = 'failed', ended_at = now() WHERE id = @id",
            ("id", second));

        using var body = await GetOkAsync(TenantA, "RoleApprove", parent);

        var items = body.RootElement.GetProperty("subProcesses").EnumerateArray().ToList();
        Assert.Equal([first, second], items.Select(item => item.GetProperty("id").GetGuid()));
        Assert.All(
            items,
            item =>
            {
                Assert.Equal(
                    ["id", "process", "processTitleKey", "step", "state", "createdAt", "endedAt"],
                    item.EnumerateObject().Select(property => property.Name));
                Assert.Equal("Decide", item.GetProperty("process").GetString());
                Assert.Equal("processes.decide.title", item.GetProperty("processTitleKey").GetString());
                Assert.Equal("fulfil", item.GetProperty("step").GetString());
                Assert.Equal(DateTimeKind.Utc, item.GetProperty("createdAt").GetDateTime().Kind);
            });
        Assert.Equal(["running", "failed"], items.Select(item => item.GetProperty("state").GetString()));
        Assert.Equal(JsonValueKind.Null, items.Single(item => item.GetProperty("id").GetGuid() == first).GetProperty("endedAt").ValueKind);
        Assert.Equal(JsonValueKind.String, items.Single(item => item.GetProperty("id").GetGuid() == second).GetProperty("endedAt").ValueKind);

        using var child = await GetOkAsync(TenantA, "Decide", first);
        var named = child.RootElement.GetProperty("parent");
        Assert.Equal(["id", "process", "processTitleKey", "step"], named.EnumerateObject().Select(property => property.Name));
        Assert.Equal(parent, named.GetProperty("id").GetGuid());
        Assert.Equal("RoleApprove", named.GetProperty("process").GetString());
        Assert.Equal("processes.roleApprove.title", named.GetProperty("processTitleKey").GetString());
        Assert.Equal("fulfil", named.GetProperty("step").GetString());
        Assert.Empty(child.RootElement.GetProperty("subProcesses").EnumerateArray());

        // The child names its parent as its starter, with no action. An instance with no stored starter has none.
        var startedBy = child.RootElement.GetProperty("startedBy");
        Assert.Equal(["kind", "name", "id", "via"], startedBy.EnumerateObject().Select(property => property.Name));
        Assert.Equal("parent", startedBy.GetProperty("kind").GetString());
        Assert.Equal("RoleApprove", startedBy.GetProperty("name").GetString());
        Assert.Equal(parent.ToString(), startedBy.GetProperty("id").GetString());
        Assert.Equal(JsonValueKind.Null, startedBy.GetProperty("via").ValueKind);
        using var root = await GetOkAsync(TenantA, "RoleApprove", parent);
        Assert.Equal(JsonValueKind.Null, root.RootElement.GetProperty("startedBy").ValueKind);
        Assert.Equal("processes.roleApprove.title", root.RootElement.GetProperty("processTitleKey").GetString());
    }

    [Fact]
    public async Task A_sub_process_of_a_process_the_user_may_not_inspect_is_left_out()
    {
        var parent = await StartAndRunAsync(TenantA, "RoleApprove");
        var child = await StartChildAsync(TenantA, "Rework", parent, "fulfil");

        using var hidden = await GetOkAsync(TenantA, "RoleApprove", parent, "ines");
        using var shown = await GetOkAsync(TenantA, "RoleApprove", parent, "lena");

        Assert.Empty(hidden.RootElement.GetProperty("subProcesses").EnumerateArray());
        var item = Assert.Single(shown.RootElement.GetProperty("subProcesses").EnumerateArray());
        Assert.Equal(child, item.GetProperty("id").GetGuid());
        Assert.Equal("Rework", item.GetProperty("process").GetString());
    }

    [Fact]
    public async Task A_parent_of_a_process_the_user_may_not_inspect_shows_as_null()
    {
        var parent = await fixture.StartAsync(TenantA, "Rework", await fixture.InsertRequestAsync(TenantA, null));
        var child = await StartChildAsync(TenantA, "Decide", parent, "fulfil");

        using var hidden = await GetOkAsync(TenantA, "Decide", child, "ines");
        using var shown = await GetOkAsync(TenantA, "Decide", child, "lena");

        Assert.Equal(JsonValueKind.Null, hidden.RootElement.GetProperty("parent").ValueKind);
        var hiddenStartedBy = hidden.RootElement.GetProperty("startedBy");
        Assert.Equal("parent", hiddenStartedBy.GetProperty("kind").GetString());
        Assert.Equal(JsonValueKind.Null, hiddenStartedBy.GetProperty("name").ValueKind);
        Assert.Equal(JsonValueKind.Null, hiddenStartedBy.GetProperty("id").ValueKind);
        var shownStartedBy = shown.RootElement.GetProperty("startedBy");
        Assert.Equal("RoleApprove", shownStartedBy.GetProperty("name").GetString()); // the name StartChildAsync stores
        Assert.Equal(parent.ToString("D"), shownStartedBy.GetProperty("id").GetString());
        Assert.Equal(parent, shown.RootElement.GetProperty("parent").GetProperty("id").GetGuid());
        Assert.Equal("Rework", shown.RootElement.GetProperty("parent").GetProperty("process").GetString());
    }

    [Fact]
    public async Task An_instance_the_user_cannot_see_is_one_404_whatever_the_reason()
    {
        var breakInstance = await StartAndRunAsync(TenantA, "Break");
        var department = await fixture.InsertDepartmentAsync(TenantA, "maria");
        var hiddenSubject = await fixture.InsertRequestAsync(TenantA, department);
        var hidden = await fixture.StartAsync(TenantA, "RoleApprove", hiddenSubject);
        var deletedSubject = await fixture.InsertRequestAsync(TenantA, null);
        var deleted = await fixture.StartAsync(TenantA, "RoleApprove", deletedSubject);
        await fixture.DeleteRequestAsync(TenantA, deletedSubject);

        var requests = new[]
        {
            ("RoleApprove", breakInstance.ToString("D")),
            ("RoleApprove", hidden.ToString("D")),
            ("RoleApprove", deleted.ToString("D")),
            ("RoleApprove", Guid.NewGuid().ToString("D")),
            ("RoleApprove", "abc"),
            ("RoleApprove", breakInstance.ToString("N")),
        };
        foreach (var (process, id) in requests)
        {
            using var response = await GetAsync("ines", TenantA, process, id);
            // Wording check on purpose: a hidden, deleted or unknown instance must give the same title, so the title shows
            // no reason, see docs/testing.md#rules-for-tests.
            using var problem = await RecordApiFixture.ReadProblemAsync(response, ProblemTypes.NotFound);
            Assert.Equal(NotFoundTitle, problem.RootElement.GetProperty("title").GetString());
        }
    }

    [Fact]
    public async Task A_user_with_no_inspect_grant_gets_403_even_when_they_may_read_the_subject()
    {
        var instance = await StartAndRunAsync(TenantA, "Break");

        using var response = await GetAsync("rita", TenantA, "Break", instance.ToString("D"));

        using var _ = await RecordApiFixture.ReadProblemAsync(response, ProblemTypes.NoGrant);
    }

    [Fact]
    public async Task Without_a_session_the_detail_is_401()
    {
        var instance = await StartAndRunAsync(TenantA, "Break");
        using var client = fixture.CreateClient();

        using var request = RecordApiFixture.Request($"/api/apps/StepApp/processes/Break/instances/{instance:D}", Host(TenantA));
        using var response = await client.SendAsync(request, CancellationToken);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task A_connector_call_lists_its_attempts_and_lookups_in_start_order()
    {
        var (instance, call) = await StartWithCallAsync(TenantA, """{"reference":"Sales","amount":500}""");
        var start = DateTimeOffset.UtcNow.AddMinutes(-5);
        await fixture.InsertCallAttemptAsync(TenantA, call, "attempt", 2, start.AddSeconds(4), "succeeded", 200);
        await fixture.InsertCallAttemptAsync(
            TenantA,
            call,
            "attempt",
            1,
            start,
            "retryable",
            503,
            "The operation 'createOrder' of the connector 'Purchasing' answered with the status 503.",
            """{"code":"serverError","values":{}}""");
        await fixture.InsertCallAttemptAsync(TenantA, call, "lookup", 1, start.AddSeconds(2), "notFound", 404);

        using var body = await GetOkAsync(TenantA, "DepartmentOrder", instance);

        var calls = body.RootElement.GetProperty("calls").EnumerateArray().ToList();
        var item = Assert.Single(calls);
        Assert.Equal(
            ["id", "kind", "step", "connector", "operation", "state", "attempts", "input", "inputHidden", "request", "returned", "resolvable", "pathId", "pass"],
            item.EnumerateObject().Select(property => property.Name));
        Assert.Equal(call, item.GetProperty("id").GetGuid());
        Assert.Equal("connector", item.GetProperty("kind").GetString());
        Assert.Equal("createOrder", item.GetProperty("step").GetString());
        Assert.Equal("Purchasing", item.GetProperty("connector").GetString());
        Assert.Equal("createOrder", item.GetProperty("operation").GetString());
        Assert.Equal("pending", item.GetProperty("state").GetString());
        var attempts = item.GetProperty("attempts").EnumerateArray().ToList();
        Assert.Equal(
            [("attempt", 1, "retryable", 503), ("lookup", 1, "notFound", 404), ("attempt", 2, "succeeded", 200)],
            attempts.Select(attempt => (
                attempt.GetProperty("kind").GetString()!,
                attempt.GetProperty("number").GetInt32(),
                attempt.GetProperty("outcome").GetString()!,
                attempt.GetProperty("httpStatus").GetInt32())));
        Assert.Equal(
            ["kind", "number", "startedAt", "finishedAt", "outcome", "httpStatus", "error", "problem", "traceId", "response"],
            attempts[0].EnumerateObject().Select(property => property.Name));

        // A failed attempt returns the stored code beside its fixed error, and an attempt with no error has no code.
        Assert.Equal("The operation 'createOrder' of the connector 'Purchasing' answered with the status 503.", attempts[0].GetProperty("error").GetString());
        Assert.Equal(("serverError", 0), (attempts[0].GetProperty("problem").GetProperty("code").GetString(), attempts[0].GetProperty("problem").GetProperty("values").EnumerateObject().Count()));
        Assert.Equal(JsonValueKind.Null, attempts[1].GetProperty("problem").ValueKind);
        Assert.Equal(JsonValueKind.Null, attempts[2].GetProperty("error").ValueKind);
        Assert.Equal(JsonValueKind.Null, attempts[2].GetProperty("problem").ValueKind);
        Assert.Equal(JsonValueKind.Null, attempts[0].GetProperty("traceId").ValueKind);
        Assert.Equal(DateTimeKind.Utc, attempts[0].GetProperty("startedAt").GetDateTime().Kind);
        Assert.True(attempts[0].GetProperty("startedAt").GetDateTime() < attempts[1].GetProperty("startedAt").GetDateTime());
    }

    [Fact]
    public async Task A_user_who_may_not_read_a_field_on_a_reference_path_gets_the_input_hidden()
    {
        var (instance, _) = await StartWithCallAsync(TenantA, """{"reference":"Sales","amount":500}""");

        using var body = await GetOkAsync(TenantA, "DepartmentOrder", instance);

        var call = Assert.Single(body.RootElement.GetProperty("calls").EnumerateArray());
        Assert.Equal(JsonValueKind.Null, call.GetProperty("input").ValueKind);
        Assert.True(call.GetProperty("inputHidden").GetBoolean());
        Assert.DoesNotContain("Sales", call.ToString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_user_who_may_read_every_mapped_field_including_the_output_target_sees_the_input()
    {
        var (instance, _) = await StartWithCallAsync(TenantA, """{"reference":"Sales","amount":500}""");

        using var body = await GetOkAsync(TenantA, "DepartmentOrder", instance, "ada");

        var call = Assert.Single(body.RootElement.GetProperty("calls").EnumerateArray());
        Assert.Equal("Sales", call.GetProperty("input").GetProperty("reference").GetString());
        Assert.Equal(500, call.GetProperty("input").GetProperty("amount").GetDecimal());
        Assert.False(call.GetProperty("inputHidden").GetBoolean());
    }

    [Fact]
    public async Task A_user_who_may_not_read_the_output_target_field_gets_the_input_hidden()
    {
        var (instance, _) = await StartWithCallAsync(TenantA, """{"reference":"Sales","amount":500}""");

        using var body = await GetOkAsync(TenantA, "DepartmentOrder", instance, "carl");

        var call = Assert.Single(body.RootElement.GetProperty("calls").EnumerateArray());
        Assert.Equal(JsonValueKind.Null, call.GetProperty("input").ValueKind);
        Assert.True(call.GetProperty("inputHidden").GetBoolean());
    }

    [Fact]
    public async Task Marking_an_existing_field_sensitive_without_data_keys_fails_and_changes_no_table()
    {
        Assert.True(fixture.Model.TryGetEntity("Request", out var request));
        var before = await fixture.ReadTableAsync(TenantB, request.Id);

        var error = await Assert.ThrowsAsync<InvalidOperationException>(
            () => fixture.TryActivateEditedAsync(TenantB, MarkSensitive("amount")));

        Assert.Contains("data keys", error.Message, StringComparison.Ordinal);
        var after = await fixture.ReadTableAsync(TenantB, request.Id);
        Assert.Equal(before.Columns, after.Columns);
    }

    // Edits the Request entity so that each of the named fields declares "sensitive": true. A notify step may not
    // read a sensitive field, so the notify processes and the notify escalation of the app give the same values a literal instead.
    // A filter may not read one either, so the inspector policy's filter becomes "true".
    private static Func<string, string, string?> MarkSensitive(params string[] fields) =>
        (path, content) =>
        {
            if (path == Path.Combine("processes", "notify.json")
                || path == Path.Combine("processes", "notify-email.json")
                || path == Path.Combine("processes", "escalate-notify.json"))
            {
                return fields.Aggregate(content, (text, field) => text.Replace($"\"{field}\": \"{field}\"", $"\"{field}\": \"0\"", StringComparison.Ordinal));
            }

            if (path == Path.Combine("policies", "inspector-access.json"))
            {
                return content.Replace("\"filter\": \"department is null\"", "\"filter\": \"true\"", StringComparison.Ordinal);
            }

            if (path != Path.Combine("entities", "request.json"))
            {
                return content;
            }

            foreach (var field in fields)
            {
                var start = content.IndexOf($"{{ \"name\": \"{field}\"", StringComparison.Ordinal);
                Assert.True(start >= 0, $"The Request entity has no field {field}.");
                var end = content.IndexOf(" }", start, StringComparison.Ordinal);
                content = content.Insert(end, ", \"sensitive\": true");
            }

            return content;
        };

    private async Task<(Guid Instance, Guid Call)> StartWithCallAsync(string tenant, string inputJson)
    {
        var subject = await fixture.InsertRequestAsync(tenant, null);
        var instance = await fixture.StartAsync(tenant, "DepartmentOrder", subject);
        var call = await fixture.InsertConnectorCallAsync(tenant, instance, "createOrder", inputJson);
        return (instance, call);
    }

    [Fact]
    public async Task A_times_repeat_run_by_the_engine_gives_its_passes_and_the_path_and_pass_of_the_rows_that_ran_on_one()
    {
        var (release, model) = await fixture.ActivateEditedWithModelAsync(
            TenantB,
            (path, content) => path == Path.Combine("policies", "inspector-access.json")
                ? content.Replace(
                    "{ \"name\": \"submitInspect\"",
                    "{ \"name\": \"repeatRoundsInspect\", \"process\": \"RepeatRounds\", \"actions\": [\"inspect\"] },\n    { \"name\": \"submitInspect\"",
                    StringComparison.Ordinal)
                : content,
            added: new Dictionary<string, string>
            {
                ["processes/repeat-rounds.json"] =
                    """
                    {
                      "id": "8e41c7d2-5b09-4a63-9f1e-72d0a3c6b845",
                      "kind": "process",
                      "title": { "textKey": "processes.submit.title" },
                      "name": "RepeatRounds",
                      "formatVersion": 1,
                      "entity": "Request",
                      "start": "rounds",
                      "steps": [
                        {
                          "name": "rounds",
                          "type": "repeat",
                          "times": "2",
                          "start": "check",
                          "next": "done",
                          "steps": [
                            {
                              "name": "check",
                              "type": "task",
                              "label": { "textKey": "request.approve" },
                              "assignee": { "role": "finance" },
                              "form": "RequestReview",
                              "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "passEnd" }]
                            },
                            { "name": "passEnd", "type": "end" }
                          ]
                        },
                        { "name": "done", "type": "end" }
                      ]
                    }
                    """,
            });
        var subject = await fixture.InsertRequestAsync(TenantB, null);
        var instance = await fixture.StartAsync(TenantB, "RepeatRounds", subject, release, model);
        await fixture.RunUntilIdleAsync(TenantB, CancellationToken);

        using var body = await GetOkAsync(TenantB, "RepeatRounds", instance);

        var root = body.RootElement;
        var revision = (long)(await fixture.ScalarAsync(TenantB, "SELECT revision FROM axis.process_instances WHERE id = @id", ("id", instance)))!;
        Assert.Equal(revision, root.GetProperty("revision").GetInt64());
        // The engine inserts both passes in one statement, so they share a time and their ids sort at random: the test orders them by pass.
        var passes = root.GetProperty("paths").EnumerateArray().OrderBy(pass => pass.GetProperty("pass").GetInt32()).ToList();
        Assert.Equal([1, 2], passes.Select(pass => pass.GetProperty("pass").GetInt32()));
        Assert.All(
            passes,
            pass =>
            {
                Assert.Equal(JsonValueKind.Null, pass.GetProperty("parentPathId").ValueKind);
                Assert.Equal("rounds", pass.GetProperty("block").GetString());
                Assert.Equal(JsonValueKind.Null, pass.GetProperty("branch").ValueKind);
            });
        var first = passes[0].GetProperty("id").GetGuid();

        var path = root.GetProperty("path").EnumerateArray().ToList();
        var rounds = path.Single(entry => entry.GetProperty("step").GetString() == "rounds");
        Assert.Equal(2, rounds.GetProperty("output").GetProperty("totalPasses").GetInt32());
        Assert.Equal(JsonValueKind.Null, rounds.GetProperty("pathId").ValueKind);
        Assert.Equal(JsonValueKind.Null, rounds.GetProperty("pass").ValueKind);
        var check = path.Single(entry => entry.GetProperty("step").GetString() == "check");
        Assert.Equal((first, 1), (check.GetProperty("pathId").GetGuid(), check.GetProperty("pass").GetInt32()));
        var task = Assert.Single(root.GetProperty("tasks").EnumerateArray());
        Assert.Equal("check", task.GetProperty("step").GetString());
        Assert.Equal((first, 1), (task.GetProperty("pathId").GetGuid(), task.GetProperty("pass").GetInt32()));
    }

    [Fact]
    public async Task An_instance_in_a_repeat_inside_a_parallel_branch_gives_each_path_with_its_parent_its_rows_and_its_completion()
    {
        var (release, model) = await fixture.ActivateEditedWithModelAsync(
            TenantB,
            (path, content) => Path.GetFileName(path) switch
            {
                "inspector-access.json" => content.Replace(
                    "{ \"name\": \"submitInspect\"",
                    "{ \"name\": \"reviewPathsInspect\", \"process\": \"ReviewPaths\", \"actions\": [\"inspect\"] },\n    { \"name\": \"shipmentRead\", \"entity\": \"Shipment\", \"actions\": [\"read\"] },\n    { \"name\": \"submitInspect\"",
                    StringComparison.Ordinal),
                "clerk-access.json" => content.Replace(
                    "{ \"name\": \"submitInspect\"",
                    "{ \"name\": \"reviewPathsInspect\", \"process\": \"ReviewPaths\", \"actions\": [\"inspect\"] },\n    { \"name\": \"shipmentRead\", \"entity\": \"Shipment\", \"actions\": [\"read\"], \"fields\": [\"title\"] },\n    { \"name\": \"submitInspect\"",
                    StringComparison.Ordinal),
                _ => content,
            },
            added: new Dictionary<string, string>
            {
                ["processes/review-paths.json"] =
                    """
                    {
                      "id": "2f6a9d13-c8e4-4b75-a0d2-5e91b7c3f640",
                      "kind": "process",
                      "title": { "textKey": "processes.reviewDepartments.title" },
                      "name": "ReviewPaths",
                      "formatVersion": 1,
                      "entity": "Shipment",
                      "start": "reviews",
                      "steps": [
                        {
                          "name": "reviews",
                          "type": "parallel",
                          "completion": { "rule": "count", "count": 1 },
                          "next": "done",
                          "branches": [
                            {
                              "name": "legal",
                              "start": "rounds",
                              "steps": [
                                {
                                  "name": "rounds",
                                  "type": "repeat",
                                  "times": "2",
                                  "start": "review",
                                  "next": "legalEnd",
                                  "steps": [
                                    {
                                      "name": "review",
                                      "type": "task",
                                      "label": { "textKey": "shipment.review" },
                                      "assignee": { "users": { "from": "departments", "user": "manager" } },
                                      "completion": { "rule": "majority", "otherwise": "approve" },
                                      "form": "ShipmentReview",
                                      "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "passEnd" }]
                                    },
                                    { "name": "passEnd", "type": "end" }
                                  ]
                                },
                                { "name": "legalEnd", "type": "end" }
                              ]
                            },
                            {
                              "name": "finance",
                              "start": "financeCheck",
                              "steps": [
                                {
                                  "name": "financeCheck",
                                  "type": "task",
                                  "label": { "textKey": "request.approve" },
                                  "assignee": { "role": "finance" },
                                  "form": "ShipmentReview",
                                  "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "financeEnd" }]
                                },
                                { "name": "financeEnd", "type": "end" }
                              ]
                            }
                          ]
                        },
                        { "name": "done", "type": "end" }
                      ]
                    }
                    """,
            });
        var subject = await fixture.InsertShipmentAsync(TenantB);
        var instance = await fixture.StartAsync(TenantB, "ReviewPaths", subject, release, model, "Shipment");

        // The engine does not run a block inside a block yet, so the paths and the rows on them are written as it would write them.
        // The finance branch and the legal branch share a time, and the passes follow one second apart, so the ids break the first tie.
        // Both branch ids are fixed, because two version 7 ids made in one millisecond sort at random.
        var legal = new Guid("01a28445-0000-7000-8000-000000000001");
        var finance = new Guid("01a28445-0000-7000-8000-000000000002");
        var passOne = Guid.CreateVersion7();
        var passTwo = Guid.CreateVersion7();
        var started = new DateTime(2026, 12, 8, 9, 0, 0, DateTimeKind.Utc);
        async Task InsertPathAsync(Guid id, Guid? parent, string block, string? branch, int? pass, string state, string? step, long revision, DateTime createdAt, DateTime? endedAt) =>
            await fixture.ExecuteAsync(
                TenantB,
                """
                INSERT INTO axis.process_paths (id, process_instance_id, parent_path_id, block, branch, pass, item, gathered, state, step, revision, created_at, ended_at)
                VALUES (@id, @instance, @parent, @block, @branch, @pass, '"secret-item"'::jsonb, '"secret-gathered"'::jsonb, @state, @step, @revision, @createdAt, @endedAt)
                """,
                ("id", id),
                ("instance", instance),
                ("parent", (object?)parent ?? DBNull.Value),
                ("block", block),
                ("branch", (object?)branch ?? DBNull.Value),
                ("pass", (object?)pass ?? DBNull.Value),
                ("state", state),
                ("step", (object?)step ?? DBNull.Value),
                ("revision", revision),
                ("createdAt", createdAt),
                ("endedAt", (object?)endedAt ?? DBNull.Value));
        await InsertPathAsync(finance, null, "reviews", "finance", null, "completed", null, 4, started, started.AddMinutes(5));
        await InsertPathAsync(legal, null, "reviews", "legal", null, "waiting", "rounds", 3, started, null);
        await InsertPathAsync(passTwo, legal, "rounds", null, 2, "waiting", null, 1, started.AddSeconds(2), null);
        await InsertPathAsync(passOne, legal, "rounds", null, 1, "running", "review", 2, started.AddSeconds(1), null);

        await fixture.ExecuteAsync(
            TenantB,
            """
            INSERT INTO axis.process_step_history (id, process_instance_id, path_id, pass, step, revision, input, output, started_at, finished_at)
            VALUES (@id, @instance, @path, (SELECT pass FROM axis.process_paths WHERE id = @path), 'review', 2, '{}'::jsonb, '{"state":"waiting"}'::jsonb, now(), now())
            """,
            ("id", Guid.CreateVersion7()),
            ("instance", instance),
            ("path", passOne));
        await fixture.ExecuteAsync(
            TenantB,
            """
            INSERT INTO axis.process_tasks
                (id, process_instance_id, process_id, release_id, application_id, step, subject_entity_id, subject_id, assignee_kind, assignee, form_id, state, path_id, pass, created_at)
            SELECT @id, i.id, i.process_id, i.release_id, i.application_id, 'review', i.subject_entity_id, i.subject_id, 'user', 'carl', @form, 'open', @path,
                   (SELECT pass FROM axis.process_paths WHERE id = @path), now()
            FROM axis.process_instances i WHERE i.id = @instance
            """,
            ("id", Guid.CreateVersion7()),
            ("form", Guid.CreateVersion7()),
            ("path", passOne),
            ("instance", instance));
        var callOnPass = await fixture.InsertConnectorCallAsync(TenantB, instance, "review", "{}");
        await fixture.ExecuteAsync(
            TenantB,
            "UPDATE axis.connector_calls SET path_id = @path, pass = (SELECT pass FROM axis.process_paths WHERE id = @path) WHERE id = @id",
            ("path", passOne),
            ("id", callOnPass));
        var callOnRoot = await fixture.InsertConnectorCallAsync(TenantB, instance, "reviews", "{}");

        string[] pathKeys = ["id", "parentPathId", "block", "branch", "pass", "state", "step", "revision", "createdAt", "endedAt", "commands"];
        foreach (var user in new[] { "ines", "carl" })
        {
            using var body = await GetOkAsync(TenantB, "ReviewPaths", instance, user);

            var root = body.RootElement;
            var paths = root.GetProperty("paths").EnumerateArray().ToList();
            Assert.Equal([legal, finance, passOne, passTwo], paths.Select(entry => entry.GetProperty("id").GetGuid()));
            Assert.All(paths, entry =>
            {
                Assert.Equal(pathKeys, entry.EnumerateObject().Select(property => property.Name));
                Assert.Empty(entry.GetProperty("commands").EnumerateArray());
            });
            Assert.Equal([null, null, legal, legal], paths.Select(entry => entry.GetProperty("parentPathId").ValueKind == JsonValueKind.Null ? (Guid?)null : entry.GetProperty("parentPathId").GetGuid()));
            Assert.Equal(["reviews", "reviews", "rounds", "rounds"], paths.Select(entry => entry.GetProperty("block").GetString()));
            Assert.Equal(["legal", "finance", null, null], paths.Select(entry => entry.GetProperty("branch").GetString()));
            Assert.Equal([null, null, 1, 2], paths.Select(entry => entry.GetProperty("pass").ValueKind == JsonValueKind.Null ? (int?)null : entry.GetProperty("pass").GetInt32()));
            Assert.Equal(["waiting", "completed", "running", "waiting"], paths.Select(entry => entry.GetProperty("state").GetString()));
            Assert.Equal(["rounds", null, "review", null], paths.Select(entry => entry.GetProperty("step").GetString()));
            Assert.Equal([3L, 4L, 2L, 1L], paths.Select(entry => entry.GetProperty("revision").GetInt64()));
            Assert.Equal(started.AddMinutes(5), paths[1].GetProperty("endedAt").GetDateTime());
            Assert.Equal(JsonValueKind.Null, paths[0].GetProperty("endedAt").ValueKind);
            Assert.DoesNotContain("secret-item", root.GetRawText(), StringComparison.Ordinal);
            Assert.DoesNotContain("secret-gathered", root.GetRawText(), StringComparison.Ordinal);

            var row = Assert.Single(root.GetProperty("path").EnumerateArray());
            Assert.Equal((passOne, 1), (row.GetProperty("pathId").GetGuid(), row.GetProperty("pass").GetInt32()));
            var task = Assert.Single(root.GetProperty("tasks").EnumerateArray());
            Assert.Equal((passOne, 1), (task.GetProperty("pathId").GetGuid(), task.GetProperty("pass").GetInt32()));
            var calls = root.GetProperty("calls").EnumerateArray().ToList();
            var onPass = calls.Single(call => call.GetProperty("id").GetGuid() == callOnPass);
            Assert.Equal((passOne, 1), (onPass.GetProperty("pathId").GetGuid(), onPass.GetProperty("pass").GetInt32()));
            var onRoot = calls.Single(call => call.GetProperty("id").GetGuid() == callOnRoot);
            Assert.Equal(JsonValueKind.Null, onRoot.GetProperty("pathId").ValueKind);
            Assert.Equal(JsonValueKind.Null, onRoot.GetProperty("pass").ValueKind);

            // The parallel block names a rule and the task for several people names its own, which has no count.
            var steps = root.GetProperty("graph").GetProperty("steps").EnumerateArray().ToList();
            Assert.Equal(["reviews", "rounds", "review", "passEnd", "legalEnd", "financeCheck", "financeEnd", "done"], steps.Select(step => step.GetProperty("name").GetString()));
            Assert.Equal(["parallel", "repeat", "task", "end", "end", "task", "end", "end"], steps.Select(step => step.GetProperty("type").GetString()));
            Assert.Equal([null, "reviews", "rounds", "rounds", "reviews", "reviews", "reviews", null], steps.Select(step => step.GetProperty("block").GetString()));
            Assert.Equal([null, "legal", null, null, "legal", "finance", "finance", null], steps.Select(step => step.GetProperty("branch").GetString()));
            var parallelCompletion = steps[0].GetProperty("completion");
            Assert.Equal(["rule", "count"], parallelCompletion.EnumerateObject().Select(property => property.Name));
            Assert.Equal(("count", 1), (parallelCompletion.GetProperty("rule").GetString(), parallelCompletion.GetProperty("count").GetInt32()));
            var taskCompletion = steps[2].GetProperty("completion");
            Assert.Equal(["rule"], taskCompletion.EnumerateObject().Select(property => property.Name));
            Assert.Equal("majority", taskCompletion.GetProperty("rule").GetString());
            Assert.Equal(JsonValueKind.Null, steps[1].GetProperty("completion").ValueKind);
            Assert.Equal(JsonValueKind.Null, steps[5].GetProperty("completion").ValueKind);
        }
    }

    private static List<(string? Next, string? On)> Transitions(JsonElement step) =>
        step.GetProperty("transitions").EnumerateArray()
            .Select(transition => (transition.GetProperty("next").GetString(), transition.GetProperty("on").GetString()))
            .ToList();

    // Starts an instance of the process on a new request and links it as a sub-process of the parent instance.
    // StepApp has no sub-process step, so the link is written as the engine would write it.
    private async Task<Guid> StartChildAsync(string tenant, string process, Guid parent, string step)
    {
        var subject = await fixture.InsertRequestAsync(tenant, null);
        var child = await fixture.StartAsync(tenant, process, subject);
        await fixture.ExecuteAsync(
            tenant,
            "UPDATE axis.process_instances SET parent_instance_id = @parent, parent_step = @step, started_by = @startedBy::jsonb WHERE id = @id",
            ("parent", parent),
            ("step", step),
            ("startedBy", ProcessStartedBy.Parent("RoleApprove", parent).ToJson()),
            ("id", child));
        return child;
    }

    private async Task<JsonDocument> GetRecordAsync(string tenant, Guid id)
    {
        using var client = fixture.CreateClient().SignedInAs("ines");
        using var request = RecordApiFixture.Request($"/api/apps/StepApp/entities/Request/records/{id:D}", Host(tenant));
        using var response = await client.SendAsync(request, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));
    }

    private async Task<Guid> StartAndRunAsync(string tenant, string process)
    {
        var subject = await fixture.InsertRequestAsync(tenant, null);
        var instance = await fixture.StartAsync(tenant, process, subject);
        await fixture.RunUntilIdleAsync(tenant, CancellationToken);
        return instance;
    }

    private async Task<JsonDocument> GetOkAsync(string tenant, string process, Guid instance, string user = "ines")
    {
        using var response = await GetAsync(user, tenant, process, instance.ToString("D"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));
    }

    private static async Task<JsonDocument> GetOkAsync(WebApplicationFactory<Program> factory, string user, string tenant, string process, Guid instance)
    {
        using var client = factory.CreateClient().SignedInAs(user);
        using var request = RecordApiFixture.Request($"/api/apps/StepApp/processes/{process}/instances/{instance:D}", Host(tenant));
        using var response = await client.SendAsync(request, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));
    }

    private async Task<HttpResponseMessage> GetAsync(string user, string tenant, string process, string id)
    {
        using var client = fixture.CreateClient().SignedInAs(user);
        using var request = RecordApiFixture.Request($"/api/apps/StepApp/processes/{process}/instances/{id}", Host(tenant));
        return await client.SendAsync(request, CancellationToken);
    }
}
