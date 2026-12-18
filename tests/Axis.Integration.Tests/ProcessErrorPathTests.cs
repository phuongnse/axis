using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Configuration.Tests;
using Axis.Data.Audit;
using Axis.Processes.Instances;
using Axis.Processes.Work;

namespace Axis.Integration.Tests;

/// <summary>
/// A step on the main line of steps that fails for good goes on at the <c>onError</c> entry for its kind, or at <c>any</c>, instead of failing its
/// instance, see docs/reference/process-execution.md#when-a-step-fails.
/// </summary>
public sealed class ProcessErrorPathTests(ConnectorCallFixture fixture) : IClassFixture<ConnectorCallFixture>
{
    private static readonly ConditionalWeakTable<ConnectorCallFixture, Task<(Guid ReleaseId, ApplicationModel Model)>> _releases = new();

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_connector_call_that_fails_after_its_retries_takes_its_call_entry_and_keeps_the_instance_running()
    {
        var tenant = fixture.Tenant("a");
        var (subjectId, instanceId) = await StartAsync("ErrorOrder");
        Assert.Equal(WorkItemOutcome.Completed, await fixture.RunStepAsync("a", CancellationToken));
        var callId = (Guid)(await tenant.ScalarAsync("SELECT id FROM axis.connector_calls WHERE process_instance_id = @id", ("id", instanceId)))!;
        fixture.Stub.RespondMany((503, "{}"), (503, "{}"), (503, "{}"));

        Assert.Equal(WorkItemOutcome.Rescheduled, await fixture.RunCallAsync("a", CancellationToken));
        await fixture.MakeDueAsync("a", callId);
        Assert.Equal(WorkItemOutcome.Rescheduled, await fixture.RunCallAsync("a", CancellationToken));
        await fixture.MakeDueAsync("a", callId);
        Assert.Equal(WorkItemOutcome.Failed, await fixture.RunCallAsync("a", CancellationToken));

        // The call failed, but the instance goes on at the call entry, not at any.
        Assert.Equal("failed", (string)(await tenant.ScalarAsync("SELECT state FROM axis.connector_calls WHERE id = @id", ("id", callId)))!);
        Assert.Equal((ProcessStarts.Running, 3L, "callFailed", false), await tenant.InstanceAsync(instanceId));
        var row = (await tenant.HistoryAsync(instanceId))[1];
        Assert.Equal(("createOrder", 2L, "callFailed"), (row.Step, row.Revision, row.Next));
        Assert.Equal("The operation 'createOrder' of the connector 'Purchasing' answered with the status 503.", row.Error);
        JsonAssert.Equal(new JsonObject { ["code"] = "serverError", ["values"] = new JsonObject() }, JsonNode.Parse(row.Problem!));
        JsonAssert.Equal(new JsonObject { ["error"] = "call", ["next"] = "callFailed" }, JsonNode.Parse(row.Output!));
        Assert.Equal(
            new[] { AuditActions.ConnectorCallStaged, AuditActions.ConnectorCalled, AuditActions.ProcessErrorPathTaken }.Order(StringComparer.Ordinal),
            (await tenant.SystemAuditActionsAsync(instanceId)).Order(StringComparer.Ordinal));
        JsonAssert.Equal(
            new JsonObject { ["step"] = "createOrder", ["error"] = "call", ["next"] = "callFailed" },
            JsonNode.Parse(await DetailsAsync(tenant, instanceId, AuditActions.ProcessErrorPathTaken)));
        Assert.Equal(0L, await tenant.CountAsync(
            "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action", ("id", instanceId), ("action", AuditActions.ProcessFailed)));
        Assert.Equal(1L, (await tenant.RequestAsync(subjectId)).Version);

        // The next step's item was queued, and it ends the instance on the entry's step.
        Assert.Equal(WorkItemOutcome.Completed, await fixture.RunStepAsync("a", CancellationToken));
        Assert.Equal((ProcessStarts.Completed, 4L, "callFailed", true), await tenant.InstanceAsync(instanceId));
    }

    [Fact]
    public async Task An_any_entry_catches_a_refused_record_write_that_no_other_entry_names_and_leaves_the_record_unchanged()
    {
        var tenant = fixture.Tenant("a");
        var (subjectId, instanceId) = await StartAsync("ErrorBreak");

        Assert.NotNull(await fixture.RunStepAsync("a", CancellationToken));

        Assert.Equal((ProcessStarts.Running, 2L, "noted", false), await tenant.InstanceAsync(instanceId));
        var record = await tenant.RequestAsync(subjectId);
        Assert.Equal(1L, record.Version);
        Assert.Equal(500m, record.Values["amount"]!.GetValue<decimal>());
        var row = Assert.Single(await tenant.HistoryAsync(instanceId));
        Assert.Equal(("lower", 1L, "noted"), (row.Step, row.Revision, row.Next));
        Assert.Equal("The record update was rejected: /values/amount: request.amountNegative", row.Error);
        JsonAssert.Equal(new JsonObject { ["code"] = "writeRefused", ["values"] = new JsonObject() }, JsonNode.Parse(row.Problem!));
        JsonAssert.Equal(new JsonObject { ["error"] = "any", ["next"] = "noted" }, JsonNode.Parse(row.Output!));
        Assert.Equal([AuditActions.ProcessErrorPathTaken], await tenant.SystemAuditActionsAsync(instanceId));
        JsonAssert.Equal(
            new JsonObject { ["step"] = "lower", ["error"] = "any", ["next"] = "noted" },
            JsonNode.Parse(await DetailsAsync(tenant, instanceId, AuditActions.ProcessErrorPathTaken)));

        Assert.Equal(WorkItemOutcome.Completed, await fixture.RunStepAsync("a", CancellationToken));
        Assert.Equal((ProcessStarts.Completed, 3L, "noted", true), await tenant.InstanceAsync(instanceId));
    }

    [Fact]
    public async Task A_connector_call_left_unknown_takes_no_error_path_and_its_instance_keeps_waiting()
    {
        var tenant = fixture.Tenant("a");
        var (_, instanceId) = await StartAsync("ErrorLedger");
        Assert.Equal(WorkItemOutcome.Completed, await fixture.RunStepAsync("a", CancellationToken));
        var callId = (Guid)(await tenant.ScalarAsync("SELECT id FROM axis.connector_calls WHERE process_instance_id = @id", ("id", instanceId)))!;

        var held = fixture.Stub.Hold();
        try
        {
            // Ledger times out after PT1S and declares no idempotency.
            Assert.Equal(WorkItemOutcome.Completed, await fixture.RunCallAsync("a", CancellationToken));
        }
        finally
        {
            held.Release();
        }

        Assert.Equal("unknown", (string)(await tenant.ScalarAsync("SELECT state FROM axis.connector_calls WHERE id = @id", ("id", callId)))!);
        Assert.Equal((ProcessStarts.Waiting, 2L, "createOrder", false), await tenant.InstanceAsync(instanceId));
        Assert.Equal([AuditActions.ConnectorCallStaged], await tenant.SystemAuditActionsAsync(instanceId));
        Assert.Equal(0L, await tenant.CountAsync(
            "SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id AND kind = @kind",
            ("id", instanceId),
            ("kind", ProcessStarts.StepWorkItemKind)));
    }

    [Fact]
    public async Task A_refused_record_write_whose_step_has_only_a_call_entry_still_fails_the_instance()
    {
        var tenant = fixture.Tenant("a");
        var (subjectId, instanceId) = await StartAsync("ErrorBreakCallOnly");

        Assert.NotNull(await fixture.RunStepAsync("a", CancellationToken));

        Assert.Equal((ProcessStarts.Failed, 2L, "lower", true), await tenant.InstanceAsync(instanceId));
        Assert.Equal(1L, (await tenant.RequestAsync(subjectId)).Version);
        var row = Assert.Single(await tenant.HistoryAsync(instanceId));
        Assert.Null(row.Output);
        Assert.Equal("The record update was rejected: /values/amount: request.amountNegative", row.Error);
        Assert.Equal([AuditActions.ProcessFailed], await tenant.SystemAuditActionsAsync(instanceId));
    }

    [Fact]
    public async Task A_loop_back_through_an_error_path_stages_a_new_call_and_leaves_the_failed_one_as_it_was()
    {
        var tenant = fixture.Tenant("a");
        var (_, instanceId) = await StartAsync("ErrorLoop");
        Assert.Equal(WorkItemOutcome.Completed, await fixture.RunStepAsync("a", CancellationToken));
        var firstId = (Guid)(await tenant.ScalarAsync("SELECT id FROM axis.connector_calls WHERE process_instance_id = @id", ("id", instanceId)))!;
        fixture.Stub.RespondMany((503, "{}"), (503, "{}"), (503, "{}"));
        Assert.Equal(WorkItemOutcome.Rescheduled, await fixture.RunCallAsync("a", CancellationToken));
        await fixture.MakeDueAsync("a", firstId);
        Assert.Equal(WorkItemOutcome.Rescheduled, await fixture.RunCallAsync("a", CancellationToken));
        await fixture.MakeDueAsync("a", firstId);
        Assert.Equal(WorkItemOutcome.Failed, await fixture.RunCallAsync("a", CancellationToken));
        Assert.Equal("pause", (await tenant.InstanceAsync(instanceId)).Step);

        // The error path waits on a timer, which sends the instance back to the call step.
        Assert.Equal(WorkItemOutcome.Completed, await fixture.RunStepAsync("a", CancellationToken));
        await tenant.ScalarAsync(
            "UPDATE axis.process_work_items SET due_at = now() - interval '1 minute' WHERE process_instance_id = @id AND kind = @kind RETURNING 1",
            ("id", instanceId),
            ("kind", ProcessStarts.TimerWorkItemKind));
        Assert.True(await tenant.RunNextAsync(CancellationToken));
        Assert.Equal(WorkItemOutcome.Completed, await fixture.RunStepAsync("a", CancellationToken));

        // The second pass is not an operator retry: it stages its own call and does not touch the failed one.
        var instance = await tenant.InstanceAsync(instanceId);
        Assert.Equal((ProcessStarts.Waiting, "createOrder"), (instance.State, instance.Step));
        Assert.Equal(2L, await tenant.CountAsync("SELECT count(*) FROM axis.connector_calls WHERE process_instance_id = @id", ("id", instanceId)));
        Assert.Equal(
            ("failed", 3),
            (
                (string)(await tenant.ScalarAsync("SELECT state FROM axis.connector_calls WHERE id = @id", ("id", firstId)))!,
                (int)(await tenant.ScalarAsync("SELECT attempts FROM axis.connector_calls WHERE id = @id", ("id", firstId)))!));
        Assert.Equal(
            ("pending", 0),
            (
                (string)(await tenant.ScalarAsync("SELECT state FROM axis.connector_calls WHERE process_instance_id = @id AND id <> @first", ("id", instanceId), ("first", firstId)))!,
                (int)(await tenant.ScalarAsync("SELECT attempts FROM axis.connector_calls WHERE process_instance_id = @id AND id <> @first", ("id", instanceId), ("first", firstId)))!));

        // The staged call's item would be claimed by the next test of this class, which shares the tenant.
        await tenant.ScalarAsync("DELETE FROM axis.process_work_items WHERE process_instance_id = @id RETURNING 1", ("id", instanceId));
    }

    private async Task<(Guid SubjectId, Guid InstanceId)> StartAsync(string process)
    {
        var tenant = fixture.Tenant("a");
        var (releaseId, model) = await _releases.GetValue(fixture, _ => ActivateAsync(tenant));
        var subjectId = await tenant.InsertRequestAsync(500m, 1);
        return (subjectId, await tenant.StartAsync(process, subjectId, releaseId, model));
    }

    private static Task<(Guid ReleaseId, ApplicationModel Model)> ActivateAsync(ProcessStepFixture tenant) =>
        tenant.ActivateCopyWithFilesAsync(
            ("processes/error-order.json", ErrorOrder),
            ("processes/error-break.json", Break("5d1a3c7e-92b4-4e06-8f1d-6a0b7c2e4d91", "ErrorBreak", """{ "error": "any", "next": "noted" }""")),
            ("processes/error-ledger.json", ErrorLedger),
            (
                "processes/error-break-call-only.json",
                Break("c8e24f60-1b7a-45d3-a9e2-3f6d0b5c7a18", "ErrorBreakCallOnly", """{ "error": "call", "next": "noted" }""")),
            ("processes/error-loop.json", ErrorLoop));

    private static async Task<string> DetailsAsync(ProcessStepFixture tenant, Guid instanceId, string action) =>
        (string)(await tenant.ScalarAsync(
            "SELECT details::text FROM axis.audit_records WHERE process_instance_id = @id AND action = @action AND actor = 'system'",
            ("id", instanceId),
            ("action", action)))!;

    /// <summary>A copy of the Break process whose <c>lower</c> step refuses its write and names <paramref name="entry"/> in its <c>onError</c>.</summary>
    private static string Break(string id, string name, string entry) =>
        $$"""
        {
          "id": "{{id}}",
          "kind": "process",
          "name": "{{name}}",
          "title": { "textKey": "processes.break.title" },
          "formatVersion": 1,
          "entity": "Request",
          "start": "lower",
          "steps": [
            {
              "name": "lower",
              "type": "operation",
              "operation": "updateRecord",
              "set": { "amount": "-1", "status": "'submitted'" },
              "onError": [{{entry}}],
              "next": "done"
            },
            { "name": "done", "type": "end" },
            { "name": "noted", "type": "end" }
          ]
        }
        """;

    /// <summary>A copy of the Order process whose call step has an <c>any</c> entry first and a <c>call</c> entry after it.</summary>
    private const string ErrorOrder = """
        {
          "id": "e4b7a912-3d5c-4f08-b6a1-9c2e7d0f3a54",
          "kind": "process",
          "name": "ErrorOrder",
          "title": { "textKey": "processes.order.title" },
          "formatVersion": 1,
          "entity": "Request",
          "start": "createOrder",
          "steps": [
            {
              "name": "createOrder",
              "type": "operation",
              "operation": "callConnector",
              "connector": { "name": "Purchasing", "operation": "createOrder" },
              "input": { "reference": "title", "amount": "amount", "note": "comment" },
              "output": { "orderNumber": "comment" },
              "onError": [
                { "error": "any", "next": "anyFailed" },
                { "error": "call", "next": "callFailed" }
              ],
              "next": "done"
            },
            { "name": "done", "type": "end" },
            { "name": "anyFailed", "type": "end" },
            { "name": "callFailed", "type": "end" }
          ]
        }
        """;

    /// <summary>A copy of the LedgerOrder process, whose operation declares no idempotency, with an <c>any</c> entry.</summary>
    private const string ErrorLedger = """
        {
          "id": "7a3f90d2-c6e1-4b85-9d47-1e8b5a2c0f63",
          "kind": "process",
          "name": "ErrorLedger",
          "title": { "textKey": "processes.ledgerOrder.title" },
          "formatVersion": 1,
          "entity": "Request",
          "start": "createOrder",
          "steps": [
            {
              "name": "createOrder",
              "type": "operation",
              "operation": "callConnector",
              "connector": { "name": "Ledger", "operation": "createOrder" },
              "input": { "reference": "title", "amount": "amount", "note": "comment" },
              "output": { "orderNumber": "comment" },
              "onError": [{ "error": "any", "next": "noted" }],
              "next": "done"
            },
            { "name": "done", "type": "end" },
            { "name": "noted", "type": "end" }
          ]
        }
        """;

    /// <summary>A copy of the Order process whose <c>call</c> entry waits on a timer and then goes back to the call step.</summary>
    private const string ErrorLoop = """
        {
          "id": "b19c5e47-0a3d-4f62-8e71-d4a6c93f2b08",
          "kind": "process",
          "name": "ErrorLoop",
          "title": { "textKey": "processes.order.title" },
          "formatVersion": 1,
          "entity": "Request",
          "start": "createOrder",
          "steps": [
            {
              "name": "createOrder",
              "type": "operation",
              "operation": "callConnector",
              "connector": { "name": "Purchasing", "operation": "createOrder" },
              "input": { "reference": "title", "amount": "amount", "note": "comment" },
              "output": { "orderNumber": "comment" },
              "onError": [{ "error": "call", "next": "pause" }],
              "next": "done"
            },
            { "name": "pause", "type": "timer", "wait": "PT1H", "next": "createOrder" },
            { "name": "done", "type": "end" }
          ]
        }
        """;
}
