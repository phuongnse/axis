using System.Net;
using System.Text.Json;
using Axis.Configuration.Modules;
using Axis.Data.Naming;
using Axis.Server.Tests;
using static Axis.Integration.Tests.SampleAppFixture;

namespace Axis.Integration.Tests;

/// <summary>
/// The process instance detail lists the operator commands the signed-in user may take, and marks a call
/// resolvable, from the user's grants and the states. The sample gives <c>inspect</c> to the <c>operator</c>
/// role, here the <c>operator</c> user, and <c>cancel</c>, <c>retry</c> and <c>resolve</c> to the finance reviewers.
/// <c>khanh</c> holds both roles. <c>requester</c> starts the approvals and <c>manager-2</c> is the head of
/// Operations. Each test leaves no due work item behind, so the next one finds only its own.
/// </summary>
public sealed class ProcessInstanceCommandsTests(SampleAppFixture fixture) : IClassFixture<SampleAppFixture>
{
    private const string App = "/api/apps/PurchaseRequests";

    private static readonly string _departments = EntityNaming.QualifiedTable(EntityNaming.Table(ModuleResourceIds.Derive(
        Guid.Parse("219102bc-864f-42ed-874a-c19eaee0d1ba"), // PurchaseRequests application id
        Guid.Parse("25b6e7c1-48dc-47fb-85e6-a2cbbd9d5c95")))); // modules/organization/entities/department.json

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_waiting_instance_lists_cancel_only_for_a_user_with_the_cancel_grant()
    {
        using var requester = fixture.CreateClient().SignedInAs("requester");
        var subject = await CreateRequestAsync(requester, 500);
        var instance = await StartAsync(requester, subject);
        await fixture.RunUntilIdleAsync(CancellationToken);

        using (var khanh = await GetAsync("khanh", instance))
        {
            Assert.Equal("waiting", khanh.RootElement.GetProperty("state").GetString());
            Assert.Equal(["cancel"], Commands(khanh));
        }

        using var operatorView = await GetAsync("operator", instance);
        Assert.Equal("waiting", operatorView.RootElement.GetProperty("state").GetString());
        Assert.Empty(Commands(operatorView));
    }

    [Fact]
    public async Task An_open_task_of_a_group_lists_cancel_only_for_a_user_with_the_cancel_grant()
    {
        using var requester = fixture.CreateClient().SignedInAs("requester");
        var subject = await CreateRequestAsync(requester, 500);
        var instance = await StartAsync(requester, subject);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var task = (Guid)(await fixture.ScalarAsync("SELECT id FROM axis.process_tasks WHERE process_instance_id = @id AND state = 'open'", ("id", instance)))!;

        // A task of one person has no group, so no cancel is offered on it, whatever the user holds.
        using (var single = await GetAsync("khanh", instance))
        {
            Assert.Empty(TaskCommands(single, task));
        }

        // The sample has no task for several people, so the group is made in the database, as the closed task's test does.
        var group = Guid.CreateVersion7();
        var sibling = Guid.CreateVersion7();
        await fixture.ScalarAsync("UPDATE axis.process_tasks SET group_id = @group WHERE id = @id", ("group", group), ("id", task));
        await fixture.ScalarAsync(
            """
            INSERT INTO axis.process_tasks
                (id, process_instance_id, process_id, release_id, application_id, step, subject_entity_id, subject_id,
                 assignee_kind, assignee, form_id, due_at, state, group_id, created_at)
            SELECT @sibling, process_instance_id, process_id, release_id, application_id, step, subject_entity_id, subject_id,
                   assignee_kind, 'someone-else', form_id, due_at, state, group_id, created_at
            FROM axis.process_tasks WHERE id = @id
            """,
            ("sibling", sibling),
            ("id", task));

        using (var khanh = await GetAsync("khanh", instance))
        {
            Assert.Equal(["cancel"], TaskCommands(khanh, task));
            Assert.Equal(["cancel"], TaskCommands(khanh, sibling));
        }

        using (var operatorView = await GetAsync("operator", instance))
        {
            Assert.Empty(TaskCommands(operatorView, task));
            Assert.Empty(TaskCommands(operatorView, sibling));
        }

        // A task that is no longer open, or that has no other task left that can be answered, offers no cancel.
        await fixture.ScalarAsync("UPDATE axis.process_tasks SET state = 'cancelled' WHERE id = @id", ("id", sibling));
        using var last = await GetAsync("khanh", instance);
        Assert.Empty(TaskCommands(last, task));
        Assert.Empty(TaskCommands(last, sibling));
    }

    [Fact]
    public async Task A_failed_instance_lists_retry_only_for_a_user_with_the_retry_grant()
    {
        using var requester = fixture.CreateClient().SignedInAs("requester");
        var instance = await FailAsync(requester);

        using (var khanh = await GetAsync("khanh", instance))
        {
            Assert.Equal("failed", khanh.RootElement.GetProperty("state").GetString());
            Assert.Equal(["retry"], Commands(khanh));
        }

        using var operatorView = await GetAsync("operator", instance);
        Assert.Empty(Commands(operatorView));
    }

    [Fact]
    public async Task An_unknown_call_is_resolvable_with_its_outputs_only_for_a_user_with_the_resolve_grant()
    {
        using var requester = fixture.CreateClient().SignedInAs("requester");
        var (instance, call) = await UnknownCallAsync(requester);

        using (var khanh = await GetAsync("khanh", instance))
        {
            var item = Assert.Single(khanh.RootElement.GetProperty("calls").EnumerateArray());
            Assert.Equal(call, item.GetProperty("id").GetGuid());
            Assert.Equal("unknown", item.GetProperty("state").GetString());
            Assert.True(item.GetProperty("resolvable").GetBoolean());
            var output = Assert.Single(item.GetProperty("outputs").EnumerateArray());
            Assert.Equal("orderNumber", output.GetProperty("name").GetString());
            Assert.Equal("text", output.GetProperty("type").GetString());
            Assert.True(output.GetProperty("required").GetBoolean());
            Assert.False(item.TryGetProperty("idempotent", out _));
            Assert.Empty(Commands(khanh));
        }

        using var operatorView = await GetAsync("operator", instance);
        var unresolvable = Assert.Single(operatorView.RootElement.GetProperty("calls").EnumerateArray());
        Assert.Equal("unknown", unresolvable.GetProperty("state").GetString());
        Assert.False(unresolvable.GetProperty("resolvable").GetBoolean());
        Assert.False(unresolvable.TryGetProperty("outputs", out _));
        Assert.Empty(Commands(operatorView));
    }

    private static List<string> Commands(JsonDocument body) =>
        [.. body.RootElement.GetProperty("commands").EnumerateArray().Select(command => command.GetString()!)];

    private static List<string> TaskCommands(JsonDocument body, Guid task) =>
        [.. body.RootElement.GetProperty("tasks").EnumerateArray()
            .Single(item => item.GetProperty("id").GetGuid() == task)
            .GetProperty("commands").EnumerateArray().Select(command => command.GetString()!)];

    private async Task<JsonDocument> GetAsync(string user, Guid instance)
    {
        using var client = fixture.CreateClient().SignedInAs(user);
        using var request = RecordApiFixture.Request(HttpMethod.Get, $"{App}/processes/PurchaseRequestApproval/instances/{instance:D}", Host);
        using var response = await client.SendAsync(request, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));
    }

    // Starts an approval for a request whose department has no head, and runs it until managerApproval fails.
    private async Task<Guid> FailAsync(HttpClient requester)
    {
        var department = Guid.NewGuid();
        await fixture.ScalarAsync(
            $"INSERT INTO {_departments} ({EntityNaming.Quote(EntityNaming.IdColumn)}, {EntityNaming.Quote(EntityNaming.Column("code"))}, {EntityNaming.Quote(EntityNaming.Column("name"))}) VALUES (@id, @code, 'No head')",
            ("id", department),
            ("code", "T" + department.ToString("N")[..10].ToUpperInvariant()));
        var subject = await CreateRequestAsync(requester, 500, department);
        var instance = await StartAsync(requester, subject);
        await fixture.RunUntilIdleAsync(CancellationToken);
        Assert.Equal("failed", await StateAsync(instance));
        return instance;
    }

    // Starts an approval, approves it as the manager and runs it until the purchase order call is staged. The call is
    // then set to unknown with no work item, as a connector with no lookup leaves it.
    private async Task<(Guid Instance, Guid Call)> UnknownCallAsync(HttpClient requester)
    {
        using var manager2 = fixture.CreateClient().SignedInAs("manager-2");
        var subject = await CreateRequestAsync(requester, 500);
        var instance = await StartAsync(requester, subject);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var task = (Guid)(await fixture.ScalarAsync("SELECT id FROM axis.process_tasks WHERE process_instance_id = @id AND state = 'open'", ("id", instance)))!;
        using (var approved = await CompleteAsync(manager2, task, """{ "outcome": "approve" }"""))
        {
            Assert.Equal(HttpStatusCode.OK, approved.StatusCode);
        }

        await fixture.RunStepsUntilIdleAsync(CancellationToken);
        Assert.Equal("waiting", await StateAsync(instance));
        var call = (Guid)(await fixture.ScalarAsync("SELECT id FROM axis.connector_calls WHERE process_instance_id = @id", ("id", instance)))!;
        await fixture.ScalarAsync("UPDATE axis.connector_calls SET state = 'unknown', attempts = 1 WHERE id = @id", ("id", call));
        await fixture.ScalarAsync("DELETE FROM axis.process_work_items WHERE process_instance_id = @id", ("id", instance));
        return (instance, call);
    }

    private async Task<string?> StateAsync(Guid instance) =>
        (string?)await fixture.ScalarAsync("SELECT state FROM axis.process_instances WHERE id = @id", ("id", instance));
}
