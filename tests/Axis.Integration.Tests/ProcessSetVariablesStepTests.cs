using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Configuration.Tests;
using Axis.Data.Audit;
using Axis.Processes.Instances;

namespace Axis.Integration.Tests;

/// <summary>
/// An instance keeps its process variables in its <c>variables</c> column, and the <c>setVariables</c> step writes them
/// in its own move. Each test activates a copy of StepApp with the <c>Measure</c> process, which has a subject, and
/// the <c>Count</c> process, which has none, so the processes stay in this class's database. See
/// <see href="docs/reference/processes.md#variables">variables</see>.
/// </summary>
public sealed class ProcessSetVariablesStepTests(ProcessStepFixture fixture) : IClassFixture<ProcessStepFixture>
{
    private const string Measure = """
        {
          "id": "c1a5d7e3-2b48-4f96-8d10-6e3f9a2b7c54",
          "kind": "process",
          "title": { "textKey": "processes.submit.title" },
          "name": "Measure",
          "formatVersion": 1,
          "entity": "Request",
          "variables": [
            { "name": "note", "type": "text" },
            { "name": "total", "type": "decimal" },
            { "name": "lines", "type": "text", "list": true }
          ],
          "startCondition": {
            "expression": "total is null",
            "message": { "textKey": "request.amountNegative" }
          },
          "start": "record",
          "steps": [
            { "name": "record", "type": "operation", "operation": "setVariables", "set": { "note": "title", "total": "amount / divisor" }, "next": "check" },
            { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "total > 100", "next": "big" }], "otherwise": "small" },
            { "name": "big", "type": "end" },
            { "name": "small", "type": "end" }
          ]
        }
        """;

    private const string Count = """
        {
          "id": "f3b92c64-8e17-4d05-a6c9-1b7d4e8a5f30",
          "kind": "process",
          "title": { "textKey": "processes.submit.title" },
          "name": "Count",
          "formatVersion": 1,
          "parameters": [{ "name": "days", "type": "integer" }],
          "variables": [{ "name": "doubled", "type": "integer" }],
          "start": "double",
          "steps": [
            { "name": "double", "type": "operation", "operation": "setVariables", "set": { "doubled": "days * 2" }, "next": "check" },
            { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "doubled > 10", "next": "big" }], "otherwise": "small" },
            { "name": "big", "type": "end" },
            { "name": "small", "type": "end" }
          ]
        }
        """;

    /// <summary>A value that no other text of a run holds, so its absence from a history row or an audit record proves it was not written there.</summary>
    private const string Marker = "9876543210";

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_start_stores_the_start_values_and_its_condition_reads_a_variable()
    {
        var (releaseId, model) = await ActivateAsync();
        var subject = await fixture.InsertRequestAsync(500m, 2);

        var (result, instanceId) = await StartOnSubjectAsync(model, releaseId, subject);

        Assert.Equal(ProcessStartOutcome.Started, result.Outcome);
        JsonAssert.Equal(JsonNode.Parse("""{ "note": null, "total": null, "lines": [] }"""), await VariablesAsync(instanceId));
        await fixture.RunUntilIdleAsync(CancellationToken);
    }

    [Fact]
    public async Task A_set_variables_step_writes_its_values_and_a_later_decision_routes_on_one()
    {
        var (releaseId, model) = await ActivateAsync();
        var subject = await fixture.InsertRequestAsync(500m, 2);
        await fixture.SetTitleAsync(subject, "Hello");

        var (result, instanceId) = await StartOnSubjectAsync(model, releaseId, subject);
        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(ProcessStartOutcome.Started, result.Outcome);
        var instance = await fixture.InstanceAsync(instanceId);
        Assert.Equal(("completed", "big", true), (instance.State, instance.Step, instance.Ended));
        Assert.Equal(["record", "check", "big"], (await fixture.HistoryAsync(instanceId)).Select(row => row.Step));
        Assert.Equal("Hello", await fixture.ScalarAsync("SELECT variables->>'note' FROM axis.process_instances WHERE id = @id", ("id", instanceId)));
        Assert.Equal(250m, await fixture.ScalarAsync("SELECT (variables->>'total')::numeric FROM axis.process_instances WHERE id = @id", ("id", instanceId)));
        Assert.Equal(1, await fixture.CountAsync("SELECT count(*) FROM axis.process_instances WHERE id = @id AND variables->'lines' = '[]'::jsonb", ("id", instanceId)));
    }

    [Fact]
    public async Task The_history_output_names_the_variables_and_no_value_reaches_it_or_the_audit_record()
    {
        var (releaseId, model) = await ActivateAsync();
        var subject = await fixture.InsertRequestAsync(9876543210.50m, 1);

        var (_, instanceId) = await StartOnSubjectAsync(model, releaseId, subject);
        await fixture.RunUntilIdleAsync(CancellationToken);

        var row = (await fixture.HistoryAsync(instanceId)).Single(history => history.Step == "record");
        Assert.Null(row.Error);
        JsonAssert.Equal(JsonNode.Parse("""{ "next": "check", "variables": ["note", "total"] }"""), JsonNode.Parse(row.Output!));
        var details = (string?)await fixture.ScalarAsync(
            "SELECT details::text FROM axis.audit_records WHERE process_instance_id = @id AND action = @action AND details->>'step' = 'record'",
            ("id", instanceId),
            ("action", AuditActions.ProcessStepCompleted));
        JsonAssert.Equal(JsonNode.Parse("""{ "step": "record", "next": "check" }"""), JsonNode.Parse(details!));
        Assert.DoesNotContain(Marker, row.Output);
        Assert.DoesNotContain(Marker, row.Input);
        Assert.DoesNotContain(Marker, details);
        Assert.Equal(0, await fixture.CountAsync(
            "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND details::text LIKE @marker",
            ("id", instanceId),
            ("marker", $"%{Marker}%")));
    }

    [Fact]
    public async Task A_value_that_fails_at_run_time_fails_the_step_and_writes_no_variable()
    {
        var (releaseId, model) = await ActivateAsync();
        var subject = await fixture.InsertRequestAsync(500m, 0);

        var (_, instanceId) = await StartOnSubjectAsync(model, releaseId, subject);
        await fixture.RunUntilIdleAsync(CancellationToken);

        var instance = await fixture.InstanceAsync(instanceId);
        Assert.Equal(("failed", "record"), (instance.State, instance.Step));
        var row = (await fixture.HistoryAsync(instanceId)).Single();
        Assert.Equal("The value of the variable 'total' of the step 'record' failed: DivisionByZero.", row.Error);
        JsonAssert.Equal(JsonNode.Parse("""{ "note": null, "total": null, "lines": [] }"""), await VariablesAsync(instanceId));
    }

    [Fact]
    public async Task A_process_without_a_subject_sets_a_variable_and_a_later_decision_routes_on_it()
    {
        var (releaseId, model) = await ActivateAsync();

        var instanceId = await StartWithParametersAsync(model, releaseId, 6);
        await fixture.RunUntilIdleAsync(CancellationToken);

        var instance = await fixture.InstanceAsync(instanceId);
        Assert.Equal(("completed", "big", true), (instance.State, instance.Step, instance.Ended));
        JsonAssert.Equal(JsonNode.Parse("""{ "doubled": 12 }"""), await VariablesAsync(instanceId));
        var row = (await fixture.HistoryAsync(instanceId)).Single(history => history.Step == "double");
        JsonAssert.Equal(JsonNode.Parse("""{ "next": "check", "variables": ["doubled"] }"""), JsonNode.Parse(row.Output!));
    }

    [Fact]
    public async Task An_instance_with_no_stored_variables_reads_the_start_values_and_its_first_set_writes_every_variable()
    {
        var (releaseId, model) = await ActivateAsync();
        var subject = await fixture.InsertRequestAsync(40m, 1);
        await fixture.SetTitleAsync(subject, "Older");

        // The fixture inserts the row as an engine that kept no variables did.
        var instanceId = await fixture.StartAsync("Measure", subject, releaseId, model);
        Assert.Null(await fixture.ScalarAsync("SELECT variables::text FROM axis.process_instances WHERE id = @id", ("id", instanceId)));
        await fixture.RunUntilIdleAsync(CancellationToken);

        var instance = await fixture.InstanceAsync(instanceId);
        Assert.Equal(("completed", "small", true), (instance.State, instance.Step, instance.Ended));
        Assert.Equal("Older", await fixture.ScalarAsync("SELECT variables->>'note' FROM axis.process_instances WHERE id = @id", ("id", instanceId)));
        Assert.Equal(40m, await fixture.ScalarAsync("SELECT (variables->>'total')::numeric FROM axis.process_instances WHERE id = @id", ("id", instanceId)));
        Assert.Equal(1, await fixture.CountAsync("SELECT count(*) FROM axis.process_instances WHERE id = @id AND variables->'lines' = '[]'::jsonb", ("id", instanceId)));
    }

    private Task<(Guid ReleaseId, ApplicationModel Model)> ActivateAsync() =>
        fixture.ActivateCopyWithFilesAsync(("processes/measure.json", Measure), ("processes/count.json", Count));

    private async Task<JsonNode?> VariablesAsync(Guid instanceId) =>
        JsonNode.Parse((string)(await fixture.ScalarAsync("SELECT variables::text FROM axis.process_instances WHERE id = @id", ("id", instanceId)))!);

    /// <summary>Starts <c>Measure</c> for <paramref name="subjectId"/> through the starter, as the start endpoint does, and commits it.</summary>
    private async Task<(ProcessStartResult Result, Guid InstanceId)> StartOnSubjectAsync(ApplicationModel model, Guid releaseId, Guid subjectId)
    {
        Assert.True(model.TryGetProcess("Measure", out var process));
        Assert.True(model.TryGetEntity("Request", out var entity));
        var instanceId = Guid.CreateVersion7();
        await using var connection = await fixture.DataSource.OpenConnectionAsync(CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);
        var result = await ProcessStarter.StartAsync(
            connection,
            transaction,
            fixture.Tenant,
            model,
            releaseId,
            process,
            entity,
            subjectId,
            null,
            instanceId,
            "requester",
            "requester",
            ProcessStartedBy.Person("requester", null),
            null,
            CancellationToken);
        await transaction.CommitAsync(CancellationToken);
        return (result, instanceId);
    }

    /// <summary>Starts <c>Count</c> with <paramref name="days"/> through the starter and commits it.</summary>
    private async Task<Guid> StartWithParametersAsync(ApplicationModel model, Guid releaseId, long days)
    {
        Assert.True(model.TryGetProcess("Count", out var process));
        var instanceId = Guid.CreateVersion7();
        await using var connection = await fixture.DataSource.OpenConnectionAsync(CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);
        var result = await ProcessStarter.StartWithParametersAsync(
            connection,
            transaction,
            fixture.Tenant,
            model,
            releaseId,
            process,
            new JsonObject { ["days"] = days },
            instanceId,
            "requester",
            "requester",
            ProcessStartedBy.Person("requester", null),
            null,
            CancellationToken);
        Assert.Equal(ProcessStartOutcome.Started, result.Outcome);
        await transaction.CommitAsync(CancellationToken);
        return instanceId;
    }
}
