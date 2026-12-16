using System.Net;
using System.Text.Json;
using Axis.Hosting.Problems;
using Axis.Processes.Instances;
using Axis.Server.Tests;
using static Axis.Integration.Tests.TaskApiFixture;

namespace Axis.Integration.Tests;

public sealed class TaskClosedTests(TaskApiFixture fixture) : IClassFixture<TaskApiFixture>
{
    private const string Tasks = "/api/apps/StepApp/tasks";

    private const string AllTasks = Tasks + "?pageSize=100";

    private const string Approve = """{ "outcome": "approve" }""";

    private const string Save = """{ "values": { "comment": "Fine" }, "version": 1 }""";

    private const string FormState = """{ "values": { "comment": null }, "touched": ["comment"] }""";

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    // See docs/reference/process-states.md#task-states and docs/reference/task-api.md#task-api-errors.
    [Fact]
    public async Task A_closed_task_leaves_the_inbox_reads_overdue_false_and_answers_409_to_every_command()
    {
        var department = await fixture.InsertDepartmentAsync(TenantA, "maria");
        var subject = await fixture.InsertRequestAsync(TenantA, department);
        var instance = await fixture.StartAsync(TenantA, "Approve", subject);
        await fixture.RunUntilIdleAsync(TenantA, CancellationToken);
        var task = await fixture.TaskIdAsync(TenantA, instance);
        using var maria = fixture.CreateClient().SignedInAs("maria");
        using var otto = fixture.CreateClient().SignedInAs("otto");

        using var before = await ListAsync(maria);
        Assert.Contains(task, Ids(before));
        var countBefore = before.RootElement.GetProperty("totalCount").GetInt64();

        var group = Guid.CreateVersion7();
        var changed = await fixture.ExecuteAsync(
            TenantA,
            "UPDATE axis.process_tasks SET state = @closed, due_at = now() - interval '1 day', group_id = @group WHERE id = @id",
            ("closed", ProcessTasks.Closed),
            ("group", group),
            ("id", task));
        Assert.Equal(1, changed);

        using var after = await ListAsync(maria);
        Assert.DoesNotContain(task, Ids(after));
        Assert.Equal(countBefore - 1, after.RootElement.GetProperty("totalCount").GetInt64());

        using (var read = await SendAsync(maria, HttpMethod.Get, $"{Tasks}/{task:D}", null))
        {
            Assert.Equal(HttpStatusCode.OK, read.StatusCode);
            using var body = JsonDocument.Parse(await read.Content.ReadAsStringAsync(CancellationToken));
            Assert.Equal("closed", body.RootElement.GetProperty("state").GetString());
            Assert.False(body.RootElement.GetProperty("overdue").GetBoolean());
            Assert.True(body.RootElement.GetProperty("dueAt").GetDateTimeOffset() < DateTimeOffset.UtcNow);
        }

        using (var denied = await SendAsync(otto, HttpMethod.Post, $"{Tasks}/{task:D}/complete", Approve))
        {
            using var _ = await RecordApiFixture.ReadProblemAsync(denied, ProblemTypes.NotAssignee);
        }

        foreach (var (command, body) in new[] { ("complete", Approve), ("save", Save), ("form-state", FormState) })
        {
            using var response = await SendAsync(maria, HttpMethod.Post, $"{Tasks}/{task:D}/{command}", body);
            using var _ = await RecordApiFixture.ReadProblemAsync(response, ProblemTypes.StateConflict);
        }

        await using var connection = await fixture.OpenConnectionAsync(TenantA);
        var row = await TaskQueries.FindAsync(connection, task, CancellationToken);
        Assert.NotNull(row);
        Assert.Equal(group, row.GroupId);
    }

    private static async Task<HttpResponseMessage> SendAsync(HttpClient client, HttpMethod method, string path, string? body)
    {
        using var request = body is null
            ? RecordApiFixture.Request(path, Host(TenantA))
            : RecordApiFixture.Request(method, path, Host(TenantA), body);
        return await client.SendAsync(request, CancellationToken);
    }

    private static async Task<JsonDocument> ListAsync(HttpClient client)
    {
        using var response = await SendAsync(client, HttpMethod.Get, AllTasks, null);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));
    }

    private static List<Guid> Ids(JsonDocument list) =>
        [.. list.RootElement.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("id").GetGuid())];
}
