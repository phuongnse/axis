using System.Net;
using System.Text.Json;
using Axis.Processes.Instances;
using Axis.Server.Tests;
using static Axis.Integration.Tests.RecordApiFixture;

namespace Axis.Integration.Tests;

/// <summary>
/// The core validations of the <c>stages</c> module's <c>Ticket</c> contract run on every write, after the entity's own
/// validations and before the lifecycle check. The entity's own validations are <c>amountNotNegative</c> and
/// <c>titleNotBlockedByLayer</c>, which the application's layer adds together with the field <c>costCenter</c>.
/// <c>amountFrozenAfterSubmit</c> refuses a change of <c>amount</c> once the ticket left <c>draft</c>, with a <c>400</c>
/// at <c>/values/amount</c> and the record unchanged, and allows the same change in <c>draft</c>. A write that breaks both
/// the entity's validation and the core validation gets only the entity's message, and so does a write that breaks the
/// layer's validation and the core validation. The record API writes and reads <c>costCenter</c>.
/// <c>stepMovesWithNewDecision</c> refuses the second <c>updateRecord</c> step that reuses <c>decisionTask()</c> to move
/// <c>step</c>, which fails the instance and keeps the first step's value. A <c>majority</c> task over three people counts
/// as decided once: the counter moves once, and <c>decisionTask()</c> and <c>accountableUser()</c> give the deciding
/// answer's task and person. An answer that does not decide the task, or that is refused, leaves both as they were.
/// </summary>
public sealed class ModuleCoreValidationTests(ModuleCoreValidationFixture fixture) : IClassFixture<ModuleCoreValidationFixture>
{
    private const string App = "/api/apps/ModuleCoreValidationApp";
    private const string Records = $"{App}/entities/stages/Ticket/records";

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_record_api_refuses_a_change_of_a_frozen_field_after_the_freezing_state_and_keeps_the_record()
    {
        using var client = fixture.CreateClient().SignedInAs("requester");
        var (id, version) = await CreateAsync(client);
        version = await PatchAsync(client, id, version, """{ "status": "submitted" }""");

        using var response = await PatchResponseAsync(client, id, version, """{ "amount": 10 }""");

        using var problem = await ReadProblemAsync(response, HttpStatusCode.BadRequest);
        var error = Assert.Single(problem.RootElement.GetProperty("errors").EnumerateObject());
        Assert.Equal("/values/amount", error.Name);
        Assert.Equal(["stages.ticket.amountFrozen"], error.Value.EnumerateArray().Select(message => message.GetString()));
        Assert.Equal((5L, (long?)null, version), await fixture.TicketAsync(id));
    }

    [Fact]
    public async Task The_same_change_before_the_freezing_state_is_written()
    {
        using var client = fixture.CreateClient().SignedInAs("requester");
        var (id, version) = await CreateAsync(client);

        var next = await PatchAsync(client, id, version, """{ "amount": 10 }""");

        Assert.Equal((10L, (long?)null, next), await fixture.TicketAsync(id));
    }

    [Fact]
    public async Task A_write_that_breaks_both_validations_gets_only_the_entity_validation_message()
    {
        using var client = fixture.CreateClient().SignedInAs("requester");
        var (id, version) = await CreateAsync(client);
        version = await PatchAsync(client, id, version, """{ "status": "submitted" }""");

        using var response = await PatchResponseAsync(client, id, version, """{ "amount": -1 }""");

        using var problem = await ReadProblemAsync(response, HttpStatusCode.BadRequest);
        var error = Assert.Single(problem.RootElement.GetProperty("errors").EnumerateObject());
        Assert.Equal("/values/amount", error.Name);
        Assert.Equal(["stages.ticket.amountNotNegative"], error.Value.EnumerateArray().Select(message => message.GetString()));
        Assert.Equal((5L, (long?)null, version), await fixture.TicketAsync(id));
    }

    [Fact]
    public async Task A_field_the_layer_adds_is_written_and_read_through_the_record_api()
    {
        using var client = fixture.CreateClient().SignedInAs("requester");
        Guid id;
        using (var response = await SendAsync(
            client,
            HttpMethod.Post,
            Records,
            $$"""{ "values": { "title": "Ticket {{Guid.NewGuid():N}}", "amount": 5, "status": "draft", "costCenter": "CC-42" } }"""))
        {
            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            using var created = JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));
            id = created.RootElement.GetProperty("id").GetGuid();
        }

        using var read = await SendAsync(client, HttpMethod.Get, $"{Records}/{id}", null);

        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
        using var body = JsonDocument.Parse(await read.Content.ReadAsStringAsync(CancellationToken));
        Assert.Equal("CC-42", body.RootElement.GetProperty("values").GetProperty("costCenter").GetString());
    }

    [Fact]
    public async Task A_write_that_breaks_the_layer_validation_and_a_core_validation_gets_only_the_layer_message()
    {
        using var client = fixture.CreateClient().SignedInAs("requester");
        var (id, version) = await CreateAsync(client);
        version = await PatchAsync(client, id, version, """{ "status": "submitted" }""");

        using var response = await PatchResponseAsync(client, id, version, """{ "title": "blocked-by-layer", "amount": 10 }""");

        using var problem = await ReadProblemAsync(response, HttpStatusCode.BadRequest);
        var error = Assert.Single(problem.RootElement.GetProperty("errors").EnumerateObject());
        Assert.Equal("/values/title", error.Name);
        Assert.Equal(["ticket.blockedByLayer"], error.Value.EnumerateArray().Select(message => message.GetString()));
        Assert.Equal((5L, (long?)null, version), await fixture.TicketAsync(id));
    }

    [Fact]
    public async Task A_second_step_that_reuses_the_decision_task_fails_the_instance_and_keeps_the_first_steps_counter()
    {
        var ticket = await fixture.InsertTicketAsync($"Advance {Guid.NewGuid():N}");
        Guid instance;
        using (var client = fixture.CreateClient().SignedInAs("requester"))
        using (var response = await SendAsync(client, HttpMethod.Post, $"{App}/processes/AdvanceTwice/instances", $$"""{ "subjectId": "{{ticket:D}}" }"""))
        {
            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));
            instance = body.RootElement.GetProperty("id").GetGuid();
        }

        await fixture.Steps.RunUntilIdleAsync(CancellationToken);
        Assert.Equal("waiting", (await fixture.Steps.InstanceAsync(instance)).State);

        await fixture.Steps.CompleteTaskAsync(instance, "go", "first", "requester", CancellationToken);
        await fixture.Steps.RunUntilIdleAsync(CancellationToken);

        Assert.Equal("failed", (await fixture.Steps.InstanceAsync(instance)).State);
        Assert.Equal(1L, (await fixture.TicketAsync(ticket)).Step);
    }

    [Fact]
    public async Task A_majority_task_over_three_people_moves_the_counter_once_with_the_deciding_answers_task_and_person()
    {
        var (ticket, instance, tasks) = await StartReviewAsync();

        var first = await AnswerAsync(tasks["u1"], "u1", "go");
        var second = await AnswerAsync(tasks["u2"], "u2", "go");
        await fixture.Steps.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(TaskCompletionOutcome.Completed, first.Outcome);
        Assert.Equal(TaskCompletionOutcome.Completed, second.Outcome);
        Assert.Equal(ProcessStarts.Completed, (await fixture.Steps.InstanceAsync(instance)).State);
        Assert.Equal((1L, tasks["u2"].ToString("D"), "u2"), await fixture.DecisionAsync(ticket));
        Assert.Equal(("u2", (Guid?)tasks["u2"]), await fixture.InstanceDecisionAsync(instance));

        var late = await AnswerAsync(tasks["u3"], "u3", "go");
        await fixture.Steps.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(TaskCompletionOutcome.AlreadyCompleted, late.Outcome);
        Assert.Equal((1L, tasks["u2"].ToString("D"), "u2"), await fixture.DecisionAsync(ticket));
        Assert.Equal(("u2", (Guid?)tasks["u2"]), await fixture.InstanceDecisionAsync(instance));
    }

    [Fact]
    public async Task An_answer_that_does_not_decide_the_task_keeps_the_deciding_task_and_the_accountable_user()
    {
        var (ticket, instance, tasks) = await StartReviewAsync();
        var (requester, prepareTask) = await fixture.InstanceDecisionAsync(instance);
        Assert.Equal("requester", requester);
        Assert.NotNull(prepareTask);
        Assert.DoesNotContain(prepareTask.Value, tasks.Values);

        var denied = await AnswerAsync(tasks["u1"], "u4", "go");

        Assert.Equal(TaskCompletionOutcome.Denied, denied.Outcome);
        Assert.Equal(("requester", prepareTask), await fixture.InstanceDecisionAsync(instance));

        var first = await AnswerAsync(tasks["u1"], "u1", "go");

        Assert.Equal(TaskCompletionOutcome.Completed, first.Outcome);
        Assert.Equal(ProcessStarts.Waiting, (await fixture.Steps.InstanceAsync(instance)).State);
        Assert.Equal(("requester", prepareTask), await fixture.InstanceDecisionAsync(instance));
        Assert.Equal(((long?)null, (string?)null, (string?)null), await fixture.DecisionAsync(ticket));
    }

    // Starts DecideTogether on a new ticket with the reviewers u1, u2 and u3, completes its prepare task as requester
    // and returns the ticket, the instance and the open review task of each reviewer.
    private async Task<(Guid Ticket, Guid Instance, Dictionary<string, Guid> Tasks)> StartReviewAsync()
    {
        var steps = fixture.Steps;
        var ticket = await fixture.InsertTicketAsync($"Decide {Guid.NewGuid():N}");
        await fixture.InsertReviewersAsync(ticket, "u1", "u2", "u3");
        var instance = await steps.StartOnSubjectAsync("DecideTogether", ticket, steps.FirstReleaseId, accountableUser: "requester");
        await steps.RunUntilIdleAsync(CancellationToken);
        await steps.CompleteTaskAsync(instance, "go", "review", "requester", CancellationToken);
        await steps.RunUntilIdleAsync(CancellationToken);

        var open = (await steps.TasksAsync(instance)).Where(task => task.State == ProcessTasks.Open).ToDictionary(task => task.Assignee, task => task.Id);
        Assert.Equal(["u1", "u2", "u3"], open.Keys.Order());
        return (ticket, instance, open);
    }

    private Task<TaskCompletionResult> AnswerAsync(Guid task, string user, string outcome) =>
        fixture.Steps.AnswerAndCommitAsync(fixture.Steps.Model, fixture.Steps.FirstReleaseId, task, user, outcome, CancellationToken);

    private static async Task<(Guid Id, long Version)> CreateAsync(HttpClient client)
    {
        using var response = await SendAsync(
            client, HttpMethod.Post, Records, $$"""{ "values": { "title": "Ticket {{Guid.NewGuid():N}}", "amount": 5, "status": "draft" } }""");
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));
        return (body.RootElement.GetProperty("id").GetGuid(), body.RootElement.GetProperty("version").GetInt64());
    }

    // Writes the values and returns the record's new version.
    private static async Task<long> PatchAsync(HttpClient client, Guid id, long version, string values)
    {
        using var response = await PatchResponseAsync(client, id, version, values);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));
        return body.RootElement.GetProperty("version").GetInt64();
    }

    private static Task<HttpResponseMessage> PatchResponseAsync(HttpClient client, Guid id, long version, string values) =>
        SendAsync(client, HttpMethod.Patch, $"{Records}/{id}", $$"""{ "version": {{version}}, "values": {{values}} }""");

    private static Task<HttpResponseMessage> SendAsync(HttpClient client, HttpMethod method, string path, string? body) =>
        client.SendAsync(Request(method, path, ModuleCoreValidationFixture.Host, body), CancellationToken);
}
