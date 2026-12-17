using System.Net;
using System.Text.Json;
using Axis.Data.Audit;
using Axis.Hosting.Problems;
using Axis.Processes.Instances;
using Axis.Server.Tests;
using static Axis.Integration.Tests.TaskApiFixture;

namespace Axis.Integration.Tests;

// See docs/reference/task-deadlines.md#add-a-person and threat P153 in docs/reference/threat-model-product.md.
public sealed class TaskAddPersonTests(TaskApiFixture fixture) : IClassFixture<TaskApiFixture>
{
    private const string Tasks = "/api/apps/StepApp/tasks";

    private const string Approve = """{ "outcome": "approve" }""";

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task An_added_person_counts_in_the_rule_of_completion_and_the_task_is_not_decided_by_adding()
    {
        const string majority = """{ "rule": "majority", "otherwise": "approve" }""";
        const string count = """{ "rule": "count", "count": 2, "otherwise": "reject" }""";
        var (releaseId, model) = await fixture.ActivateEditedWithModelAsync(
            TenantB,
            (file, content) => file.EndsWith("review-lines.json", StringComparison.Ordinal)
                ? content.Replace(majority, count, StringComparison.Ordinal)
                : content);
        var (instance, tasks) = await StartGroupAsync(TenantB, releaseId, model, "maria", "rita");
        await fixture.InsertProfileAsync(TenantB, "carl", "Carl Clerk");
        using var maria = fixture.CreateClient().SignedInAs("maria");
        using var carl = fixture.CreateClient().SignedInAs("carl");
        using var ines = fixture.CreateClient().SignedInAs("ines");
        using var first = await PostAsync(maria, tasks["maria"], "complete", TenantB, Approve);
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);

        using var added = await PostAsync(ines, tasks["rita"], "add-person", TenantB, """{ "user": "carl", "reason": "Joins for the budget part." }""");

        Assert.Equal(HttpStatusCode.OK, added.StatusCode);
        using var body = JsonDocument.Parse(await added.Content.ReadAsStringAsync(CancellationToken));
        var addedId = body.RootElement.GetProperty("id").GetGuid();
        Assert.DoesNotContain(addedId, tasks.Values);
        Assert.Equal("open", body.RootElement.GetProperty("state").GetString());
        Assert.Equal("carl", body.RootElement.GetProperty("assignee").GetProperty("user").GetString());
        Assert.Equal("review", body.RootElement.GetProperty("step").GetString());

        // The new task has the group's own columns, and the instance is still waiting: adding decides nothing.
        Assert.Equal(
            await ScalarAsync(TenantB, "group_id, due_at, form_id, step, release_id", tasks["rita"]),
            await ScalarAsync(TenantB, "group_id, due_at, form_id, step, release_id", addedId));
        Assert.NotNull(await fixture.ScalarAsync(TenantB, "SELECT due_at FROM axis.process_tasks WHERE id = @id", ("id", addedId)));
        Assert.Equal(3L, await CountAsync(TenantB, instance));
        Assert.Equal("waiting", await fixture.ScalarAsync(TenantB, "SELECT state FROM axis.process_instances WHERE id = @id", ("id", instance)));
        Assert.Equal("open", await StateAsync(TenantB, tasks["rita"]));

        var (actor, _, details) = Assert.Single(await fixture.AuditRecordsAsync(TenantB, instance, AuditActions.TaskPersonAdded));
        Assert.Equal("ines", actor);
        using var audit = JsonDocument.Parse(details);
        Assert.Equal(tasks["rita"], audit.RootElement.GetProperty("taskId").GetGuid());
        Assert.Equal(addedId, audit.RootElement.GetProperty("addedTaskId").GetGuid());
        Assert.Equal("carl", audit.RootElement.GetProperty("user").GetString());
        Assert.Equal("Joins for the budget part.", audit.RootElement.GetProperty("reason").GetString());

        using var inbox = await SendAsync(carl, HttpMethod.Get, Tasks + "?pageSize=100", null, TenantB);
        using var inboxBody = JsonDocument.Parse(await inbox.Content.ReadAsStringAsync(CancellationToken));
        Assert.Contains(addedId, inboxBody.RootElement.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("id").GetGuid()));

        using var second = await PostAsync(carl, addedId, "complete", TenantB, Approve);

        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        Assert.Equal("closed", await StateAsync(TenantB, tasks["rita"]));
        Assert.Equal("completed", await StateAsync(TenantB, addedId));
        Assert.Equal("running", await fixture.ScalarAsync(TenantB, "SELECT state FROM axis.process_instances WHERE id = @id", ("id", instance)));
        Assert.Equal("done", await fixture.ScalarAsync(TenantB, "SELECT step FROM axis.process_instances WHERE id = @id", ("id", instance)));
    }

    [Fact]
    public async Task Without_the_reassign_grant_the_answer_is_403_even_for_an_assignee_of_the_group_and_no_task_is_added()
    {
        var (instance, tasks) = await StartGroupAsync(TenantA, null, null, "maria", "rita");
        await fixture.InsertProfileAsync(TenantA, "carl", "Carl Clerk");
        const string body = """{ "user": "carl", "reason": "Joins." }""";

        foreach (var user in new[] { "maria", "otto", "carl" })
        {
            using var client = fixture.CreateClient().SignedInAs(user);
            using var response = await PostAsync(client, tasks["maria"], "add-person", TenantA, body);
            using var problem = await RecordApiFixture.ReadProblemAsync(response, ProblemTypes.NoGrant);
        }

        Assert.Empty(await fixture.AuditRecordsAsync(TenantA, instance, AuditActions.TaskPersonAdded));
        Assert.Equal(2L, await CountAsync(TenantA, instance));
    }

    [Fact]
    public async Task A_task_not_open_a_task_not_in_a_group_and_a_person_already_in_the_group_are_409()
    {
        var (instance, tasks) = await StartGroupAsync(TenantA, null, null, "maria", "rita");
        await fixture.InsertProfileAsync(TenantA, "maria", "Maria Manager");
        await fixture.InsertProfileAsync(TenantA, "rita", "Rita Reviewer");
        await fixture.InsertProfileAsync(TenantA, "carl", "Carl Clerk");
        using var ines = fixture.CreateClient().SignedInAs("ines");
        using var maria = fixture.CreateClient().SignedInAs("maria");
        using var rita = fixture.CreateClient().SignedInAs("rita");

        using var duplicate = await PostAsync(ines, tasks["maria"], "add-person", TenantA, """{ "user": "rita", "reason": "Again." }""");
        await AssertProblemAsync(duplicate);

        // The duplicate also holds for the person who already answered.
        using var answered = await PostAsync(maria, tasks["maria"], "complete", TenantA, Approve);
        Assert.Equal(HttpStatusCode.OK, answered.StatusCode);
        using var again = await PostAsync(ines, tasks["rita"], "add-person", TenantA, """{ "user": "maria", "reason": "Again." }""");
        await AssertProblemAsync(again);
        Assert.Equal(2L, await CountAsync(TenantA, instance));

        using var second = await PostAsync(rita, tasks["rita"], "complete", TenantA, Approve);
        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        using var decided = await PostAsync(ines, tasks["maria"], "add-person", TenantA, """{ "user": "carl", "reason": "Late." }""");
        await AssertProblemAsync(decided);

        var department = await fixture.InsertDepartmentAsync(TenantA, "maria");
        var subject = await fixture.InsertRequestAsync(TenantA, department);
        var single = await fixture.StartAsync(TenantA, "RoleApprove", subject);
        await fixture.RunUntilIdleAsync(TenantA, CancellationToken);
        var singleTask = await fixture.TaskIdAsync(TenantA, single);
        using var notGroup = await PostAsync(ines, singleTask, "add-person", TenantA, """{ "user": "carl", "reason": "Alone." }""");
        await AssertProblemAsync(notGroup);

        Assert.Empty(await fixture.AuditRecordsAsync(TenantA, instance, AuditActions.TaskPersonAdded));
        Assert.Empty(await fixture.AuditRecordsAsync(TenantA, single, AuditActions.TaskPersonAdded));
    }

    [Theory]
    [InlineData("""{ "reason": "Why." }""", "/user")]
    [InlineData("""{ "user": "carl" }""", "/reason")]
    [InlineData("""{ "user": "   ", "reason": "Why." }""", "/user")]
    [InlineData("""{ "user": 7, "reason": "Why." }""", "/user")]
    [InlineData("""{ "user": "carl", "reason": "   " }""", "/reason")]
    [InlineData("""{ "user": "carl", "reason": "Why.", "extra": 1 }""", "/extra")]
    [InlineData("""[]""", "")]
    public async Task A_malformed_body_is_400_at_its_pointer(string body, string key)
    {
        var (instance, tasks) = await StartGroupAsync(TenantA, null, null, "maria", "rita");
        using var ines = fixture.CreateClient().SignedInAs("ines");

        using var response = await PostAsync(ines, tasks["maria"], "add-person", TenantA, body);

        using var problem = await RecordApiFixture.ReadProblemAsync(response, HttpStatusCode.BadRequest);
        Assert.Equal([key], problem.RootElement.GetProperty("errors").EnumerateObject().Select(property => property.Name));
        Assert.Equal(2L, await CountAsync(TenantA, instance));
    }

    [Fact]
    public async Task A_reason_over_500_characters_is_400_and_a_user_with_no_profile_is_400_at_user()
    {
        var (instance, tasks) = await StartGroupAsync(TenantA, null, null, "maria", "rita");
        using var ines = fixture.CreateClient().SignedInAs("ines");

        using var tooLong = await PostAsync(ines, tasks["maria"], "add-person", TenantA, $$"""{ "user": "carl", "reason": "{{new string('x', 501)}}" }""");
        using var longProblem = await RecordApiFixture.ReadProblemAsync(tooLong, HttpStatusCode.BadRequest);
        Assert.Equal(
            ["Must be at most 500 characters."],
            longProblem.RootElement.GetProperty("errors").GetProperty("/reason").EnumerateArray().Select(message => message.GetString()));

        using var ghost = await PostAsync(ines, tasks["maria"], "add-person", TenantA, $$"""{ "user": "ghost-{{Guid.NewGuid():N}}", "reason": "Why." }""");
        using var ghostProblem = await RecordApiFixture.ReadProblemAsync(ghost, HttpStatusCode.BadRequest);
        var errors = ghostProblem.RootElement.GetProperty("errors");
        Assert.Equal(["/user"], errors.EnumerateObject().Select(property => property.Name));
        Assert.Equal(["No user with this id has signed in."], errors.GetProperty("/user").EnumerateArray().Select(message => message.GetString()));
        Assert.Equal(2L, await CountAsync(TenantA, instance));
    }

    [Fact]
    public async Task The_route_answers_401_404_and_415_in_the_task_api_order()
    {
        var (_, tasks) = await StartGroupAsync(TenantA, null, null, "maria", "rita");
        using var ines = fixture.CreateClient().SignedInAs("ines");
        const string body = """{ "user": "carl", "reason": "Why." }""";

        using var anonymous = await PostAsync(fixture.CreateClient(), tasks["maria"], "add-person", TenantA, body);
        await RecordApiFixture.ReadProblemAsync(anonymous, HttpStatusCode.Unauthorized);

        using var unknown = await PostAsync(ines, Guid.Parse("0192f4b1-7a2c-7d3e-8f40-5b6c7d8e9f02"), "add-person", TenantA, body);
        await RecordApiFixture.ReadProblemAsync(unknown, HttpStatusCode.NotFound);

        using var text = await PostAsync(ines, tasks["maria"], "add-person", TenantA, body, "text/plain");
        await RecordApiFixture.ReadProblemAsync(text, HttpStatusCode.UnsupportedMediaType);
    }

    // The three 409s differ by their cause, which the scenario of each call sets up. The check is by type, see docs/testing.md#rules-for-tests.
    private static async Task AssertProblemAsync(HttpResponseMessage response)
    {
        using var problem = await RecordApiFixture.ReadProblemAsync(response, ProblemTypes.StateConflict);
    }

    /// <summary>
    /// Starts <c>ReviewLines</c> on a new shipment with one line for each of <paramref name="people"/>, whose skus are
    /// their user ids, runs the work items and returns the instance and each person's task.
    /// </summary>
    private async Task<(Guid Instance, Dictionary<string, Guid> Tasks)> StartGroupAsync(
        string tenant, Guid? releaseId, Configuration.Model.ApplicationModel? model, params string[] people)
    {
        var subject = await fixture.InsertShipmentAsync(tenant, people.Select(person => ((string?)person, 1L)).ToArray());
        var instance = await fixture.StartAsync(tenant, "ReviewLines", subject, releaseId, model, "Shipment");
        await fixture.RunUntilIdleAsync(tenant, CancellationToken);
        await using var connection = await fixture.OpenConnectionAsync(tenant);
        await using var command = new Npgsql.NpgsqlCommand("SELECT assignee, id FROM axis.process_tasks WHERE process_instance_id = @id", connection);
        command.Parameters.AddWithValue("id", instance);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var tasks = new Dictionary<string, Guid>();
        while (await reader.ReadAsync(CancellationToken))
        {
            tasks[reader.GetString(0)] = reader.GetGuid(1);
        }

        Assert.Equal(people.Order(StringComparer.Ordinal), tasks.Keys.Order(StringComparer.Ordinal));
        return (instance, tasks);
    }

    private async Task<string?> StateAsync(string tenant, Guid task) =>
        await fixture.ScalarAsync(tenant, "SELECT state FROM axis.process_tasks WHERE id = @id", ("id", task)) as string;

    private async Task<long> CountAsync(string tenant, Guid instance) =>
        (long)(await fixture.ScalarAsync(tenant, "SELECT count(*) FROM axis.process_tasks WHERE process_instance_id = @id", ("id", instance)))!;

    private Task<object?> ScalarAsync(string tenant, string columns, Guid task) =>
        fixture.ScalarAsync(tenant, $"SELECT row({columns})::text FROM axis.process_tasks WHERE id = @id", ("id", task));

    private static async Task<HttpResponseMessage> PostAsync(
        HttpClient client, Guid task, string action, string tenant, string? body = null, string? contentType = "application/json")
    {
        using var request = RecordApiFixture.Request(HttpMethod.Post, $"{Tasks}/{task:D}/{action}", Host(tenant), body, contentType);
        return await client.SendAsync(request, CancellationToken);
    }

    private static async Task<HttpResponseMessage> SendAsync(HttpClient client, HttpMethod method, string path, string? body, string tenant)
    {
        using var request = RecordApiFixture.Request(method, path, Host(tenant), body);
        return await client.SendAsync(request, CancellationToken);
    }
}
