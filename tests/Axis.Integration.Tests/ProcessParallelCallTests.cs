using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Configuration.Packages;
using Axis.Data.Audit;
using Axis.Policy;
using Axis.Processes.Instances;
using Axis.Processes.Work;
using Microsoft.Extensions.Logging.Abstractions;

namespace Axis.Integration.Tests;

/// <summary>
/// A <c>callConnector</c> step on a branch of a <c>parallel</c> block stages its call for its own path and waits there. The call's
/// outcome moves only that path, see <c>docs/reference/connector-and-package-calls.md#staging-and-the-call</c> and
/// <c>docs/reference/process-execution.md#paths</c>. Each test activates a copy of StepApp with its own process and its own record.
/// </summary>
public sealed class ProcessParallelCallTests(ConnectorCallFixture fixture) : IClassFixture<ConnectorCallFixture>
{
    private const string Tenant = "a";

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    private ProcessStepFixture Database => fixture.Tenant(Tenant);

    /// <summary>
    /// The block <c>reviews</c> under the rule <c>all</c> with two branches, <c>orderA</c> and <c>orderB</c>, that each call the
    /// operation <c>Purchasing.createOrder</c> and end. The call of <c>orderA</c> writes the order number to the comment.
    /// </summary>
    private static string TwoCalls(string id, string name) =>
        $$"""
        {
          "id": "{{id}}",
          "kind": "process",
          "name": "{{name}}",
          "title": { "textKey": "processes.review.title" },
          "formatVersion": 1,
          "entity": "Request",
          "start": "reviews",
          "steps": [
            {
              "name": "reviews",
              "type": "parallel",
              "next": "done",
              "completion": { "rule": "all" },
              "branches": [
                {
                  "name": "orderA",
                  "start": "callA",
                  "steps": [
                    {
                      "name": "callA",
                      "type": "operation",
                      "operation": "callConnector",
                      "connector": { "name": "Purchasing", "operation": "createOrder" },
                      "input": { "reference": "title", "amount": "amount", "note": "comment" },
                      "output": { "orderNumber": "comment" },
                      "next": "endA"
                    },
                    { "name": "endA", "type": "end" }
                  ]
                },
                {
                  "name": "orderB",
                  "start": "callB",
                  "steps": [
                    {
                      "name": "callB",
                      "type": "operation",
                      "operation": "callConnector",
                      "connector": { "name": "Purchasing", "operation": "createOrder" },
                      "input": { "reference": "title", "amount": "amount", "note": "comment" },
                      "next": "endB"
                    },
                    { "name": "endB", "type": "end" }
                  ]
                }
              ]
            },
            { "name": "done", "type": "end" }
          ]
        }
        """;

    [Fact]
    public async Task The_same_operation_on_two_branches_stages_two_calls_and_each_success_resumes_its_own_path()
    {
        var (instanceId, subject, _, _) = await StartAsync("ParallelCallSuccess", "5b1d7e20-3a4c-4f68-8d92-1e0c6a7b3f01");
        await StageBothAsync(instanceId);

        var calls = await CallsAsync(instanceId);
        Assert.Equal(2, calls.Count);
        Assert.Equal(2, calls.Select(call => call.PathId).Distinct().Count());
        Assert.All(calls, call => Assert.Equal(1L, call.StagedRevision));
        var pathA = await PathAsync(instanceId, "orderA");
        var pathB = await PathAsync(instanceId, "orderB");
        Assert.Equal(pathA.Id, calls.Single(call => call.Step == "callA").PathId);
        Assert.Equal(pathB.Id, calls.Single(call => call.Step == "callB").PathId);
        Assert.Equal((ProcessStarts.Waiting, "callA"), (pathA.State, pathA.Step));
        Assert.Equal((ProcessStarts.Waiting, "callB"), (pathB.State, pathB.Step));
        Assert.Equal((ProcessStarts.Waiting, "reviews"), await InstanceAsync(instanceId));

        // The first call succeeds. Only its path moves on, and the instance stays on the block.
        Assert.Equal(WorkItemOutcome.Completed, await fixture.RunCallAsync(Tenant, CancellationToken));
        calls = await CallsAsync(instanceId);
        var first = Assert.Single(calls, call => call.State == ConnectorCalls.Succeeded);
        var second = Assert.Single(calls, call => call.State == ConnectorCalls.Pending);
        var (movedStep, waitingStep) = first.Step == "callA" ? ("endA", "callB") : ("endB", "callA");
        var moved = await PathByIdAsync(first.PathId!.Value);
        var waiting = await PathByIdAsync(second.PathId!.Value);
        Assert.Equal((ProcessStarts.Running, movedStep, 3L), (moved.State, moved.Step, moved.Revision));
        Assert.Equal((ProcessStarts.Waiting, waitingStep, 2L), (waiting.State, waiting.Step, waiting.Revision));
        Assert.Equal((ProcessStarts.Waiting, "reviews"), await InstanceAsync(instanceId));
        Assert.Equal(
            1L,
            await Database.CountAsync(
                "SELECT count(*) FROM axis.process_step_history WHERE process_instance_id = @id AND step = @step AND path_id = @path AND output->>'outcome' = @outcome",
                ("id", instanceId),
                ("step", first.Step),
                ("path", first.PathId!.Value),
                ("outcome", ConnectorCalls.Succeeded)));

        // The next step item names the path that the call moved.
        Assert.Equal(
            1L,
            await Database.CountAsync(
                "SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id AND kind = @kind AND path_id = @path",
                ("id", instanceId),
                ("kind", ProcessStarts.StepWorkItemKind),
                ("path", first.PathId!.Value)));

        await RunUntilIdleAsync();

        Assert.Equal((ProcessStarts.Completed, "done", true), await InstanceWithEndAsync(instanceId));
        Assert.All(await CallsAsync(instanceId), call => Assert.Equal(ConnectorCalls.Succeeded, call.State));
        Assert.Equal([ProcessStarts.Completed, ProcessStarts.Completed], [(await PathByIdAsync(pathA.Id)).State, (await PathByIdAsync(pathB.Id)).State]);
        Assert.Equal("PO-1", (await Database.RequestAsync(subject)).Values["comment"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_failed_call_on_a_branch_fails_its_path_cancels_the_sibling_and_its_pending_call_and_fails_the_instance()
    {
        var (instanceId, _, _, _) = await StartAsync("ParallelCallFailure", "5b1d7e20-3a4c-4f68-8d92-1e0c6a7b3f02");
        await StageBothAsync(instanceId);
        var failing = (await CallsAsync(instanceId)).Single(call => call.Step == "callA");
        var sibling = (await CallsAsync(instanceId)).Single(call => call.Step == "callB");

        // Only the call of orderA runs, so the sibling's call is still pending when its path is cancelled.
        await Database.ScalarAsync("UPDATE axis.process_work_items SET due_at = now() + interval '1 hour' WHERE connector_call_id = @id", ("id", sibling.Id));
        fixture.Stub.Respond(400, "{}");
        Assert.Equal(WorkItemOutcome.Failed, await fixture.RunCallAsync(Tenant, CancellationToken));

        Assert.Equal(ProcessStarts.Failed, (await PathAsync(instanceId, "orderA")).State);
        Assert.Equal(ProcessStarts.Cancelled, (await PathAsync(instanceId, "orderB")).State);
        Assert.Equal(ConnectorCalls.Failed, (await CallByIdAsync(failing.Id)).State);
        Assert.Equal(ConnectorCalls.Cancelled, (await CallByIdAsync(sibling.Id)).State);
        Assert.Equal(0L, await Database.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id", ("id", instanceId)));
        Assert.Equal((ProcessStarts.Failed, true), await InstanceEndedAsync(instanceId));
        Assert.Equal(
            1L,
            await Database.CountAsync(
                "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
                ("id", instanceId),
                ("action", AuditActions.ProcessFailed)));
        Assert.Equal(
            1L,
            await Database.CountAsync(
                "SELECT count(*) FROM axis.process_step_history WHERE process_instance_id = @id AND step = 'callA' AND path_id = @path AND error IS NOT NULL AND output->>'outcome' = @outcome",
                ("id", instanceId),
                ("path", failing.PathId!.Value),
                ("outcome", ConnectorCalls.Failed)));
        Assert.Equal(
            1L,
            await Database.CountAsync(
                "SELECT count(*) FROM axis.process_step_history WHERE process_instance_id = @id AND path_id = @path AND output->>'state' = @state",
                ("id", instanceId),
                ("path", sibling.PathId!.Value),
                ("state", ProcessStarts.Cancelled)));
    }

    [Fact]
    public async Task A_call_left_unknown_on_a_branch_leaves_its_path_waiting_and_an_operators_resolve_of_it_is_refused()
    {
        var (instanceId, _, release, model) = await StartAsync("ParallelCallUnknown", "5b1d7e20-3a4c-4f68-8d92-1e0c6a7b3f03");
        await StageBothAsync(instanceId);
        var unknown = (await CallsAsync(instanceId)).Single(call => call.Step == "callA");
        var sibling = (await CallsAsync(instanceId)).Single(call => call.Step == "callB");
        await Database.ScalarAsync("UPDATE axis.process_work_items SET due_at = now() + interval '1 hour' WHERE connector_call_id = @id", ("id", sibling.Id));

        // An answer that is not an object does not fit the output, and createOrder has no lookup, so the call waits for an operator.
        fixture.Stub.Respond(200, "[]");
        Assert.Equal(WorkItemOutcome.Completed, await fixture.RunCallAsync(Tenant, CancellationToken));

        var path = await PathByIdAsync(unknown.PathId!.Value);
        Assert.Equal((ProcessStarts.Waiting, "callA", 2L), (path.State, path.Step, path.Revision));
        Assert.Equal(ConnectorCalls.Unknown, (await CallByIdAsync(unknown.Id)).State);
        Assert.Equal(0L, await Database.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE connector_call_id = @id", ("id", unknown.Id)));
        Assert.Equal(
            1L,
            await Database.CountAsync(
                "SELECT count(*) FROM axis.process_step_history WHERE process_instance_id = @id AND step = 'callA' AND path_id = @path AND output->>'outcome' = @outcome",
                ("id", instanceId),
                ("path", unknown.PathId!.Value),
                ("outcome", ConnectorCalls.Unknown)));
        Assert.Equal(ProcessStarts.Waiting, (await Database.InstanceAsync(instanceId)).State);
        Assert.Equal(ProcessStarts.Waiting, (await PathAsync(instanceId, "orderB")).State);

        Assert.Equal(CallResolveOutcome.NotWaiting, await ResolveAsync(model, release, instanceId, unknown.Id));

        // The refused resolve changed nothing.
        Assert.Equal(ConnectorCalls.Unknown, (await CallByIdAsync(unknown.Id)).State);
        var after = await PathByIdAsync(unknown.PathId!.Value);
        Assert.Equal((ProcessStarts.Waiting, "callA", 2L), (after.State, after.Step, after.Revision));

        // The instance stays live, so its queued items would be claimed by the next test of the shared database.
        await Database.ScalarAsync("DELETE FROM axis.process_work_items WHERE process_instance_id = @id", ("id", instanceId));
    }

    [Fact]
    public async Task The_outcome_of_a_call_on_a_branch_locks_the_instance_before_its_item_so_an_operators_delete_of_the_items_cannot_deadlock_with_it()
    {
        var (instanceId, _, _, _) = await StartAsync("ParallelCallLockOrder", "5b1d7e20-3a4c-4f68-8d92-1e0c6a7b3f04");
        await StageBothAsync(instanceId);
        fixture.Stub.Respond(400, "{}");

        // The holder owns the instance row, as an operator's cancel does before it deletes the instance's items.
        await using var holder = await Database.DataSource.OpenConnectionAsync(CancellationToken);
        await using var transaction = await holder.BeginTransactionAsync(CancellationToken);
        await using (var lockInstance = new Npgsql.NpgsqlCommand("SELECT id FROM axis.process_instances WHERE id = @id FOR UPDATE", holder, transaction))
        {
            lockInstance.Parameters.AddWithValue("id", instanceId);
            Assert.NotNull(await lockInstance.ExecuteScalarAsync(CancellationToken));
        }

        var run = fixture.RunCallAsync(Tenant, CancellationToken);
        await Database.WaitUntilBlockedOnLockAsync(run);

        // The outcome waits for the instance and has not deleted its item, so this delete meets no lock held by the outcome.
        await using (var delete = new Npgsql.NpgsqlCommand("DELETE FROM axis.process_work_items WHERE process_instance_id = @id", holder, transaction))
        {
            delete.Parameters.AddWithValue("id", instanceId);
            Assert.Equal(2, await delete.ExecuteNonQueryAsync(CancellationToken));
        }

        await transaction.CommitAsync(CancellationToken);

        // The outcome lost its claim with the item, so it writes nothing.
        Assert.Equal(WorkItemOutcome.LostClaim, await run);
        Assert.Equal([ProcessStarts.Waiting, ProcessStarts.Waiting], [(await PathAsync(instanceId, "orderA")).State, (await PathAsync(instanceId, "orderB")).State]);
        Assert.DoesNotContain(await CallsAsync(instanceId), call => call.State is ConnectorCalls.Failed or ConnectorCalls.Cancelled);
        Assert.Equal(ProcessStarts.Waiting, (await Database.InstanceAsync(instanceId)).State);
        Assert.Equal(0L, await Database.CountAsync("SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action", ("id", instanceId), ("action", AuditActions.ProcessFailed)));
    }

    /// <summary>
    /// The repeat <c>orders</c> that runs one pass of <c>times: 1</c>. Its body calls the operation <c>Purchasing.createOrder</c> and ends.
    /// </summary>
    private static string OneRepeatedCall(string id, string name) =>
        $$"""
        {
          "id": "{{id}}",
          "kind": "process",
          "name": "{{name}}",
          "title": { "textKey": "processes.review.title" },
          "formatVersion": 1,
          "entity": "Request",
          "start": "orders",
          "steps": [
            {
              "name": "orders",
              "type": "repeat",
              "times": "1",
              "start": "callOrder",
              "next": "done",
              "steps": [
                {
                  "name": "callOrder",
                  "type": "operation",
                  "operation": "callConnector",
                  "connector": { "name": "Purchasing", "operation": "createOrder" },
                  "input": { "reference": "title", "amount": "amount", "note": "comment" },
                  "next": "endOrder"
                },
                { "name": "endOrder", "type": "end" }
              ]
            },
            { "name": "done", "type": "end" }
          ]
        }
        """;

    [Fact]
    public async Task A_call_on_a_pass_of_a_repeat_carries_the_pass_number_and_its_success_goes_on_to_the_next_of_the_repeat()
    {
        var (release, model) = await Database.ActivateCopyWithFilesAsync(("processes/RepeatCall.json", OneRepeatedCall("5b1d7e20-3a4c-4f68-8d92-1e0c6a7b3f05", "RepeatCall")));
        var subject = await Database.InsertRequestAsync(500m, 1);
        var instanceId = await Database.StartAsync("RepeatCall", subject, release, model);
        for (var step = 0; step < 2; step++)
        {
            Assert.Equal(WorkItemOutcome.Completed, await fixture.RunStepAsync(Tenant, CancellationToken));
        }

        var call = Assert.Single(await CallsAsync(instanceId));
        Assert.Equal(1, await Database.ScalarAsync("SELECT pass FROM axis.connector_calls WHERE id = @id", ("id", call.Id)));
        Assert.Equal(1, await Database.ScalarAsync("SELECT pass FROM axis.process_paths WHERE id = @id", ("id", call.PathId!.Value)));

        fixture.Stub.Respond(200, """{ "orderNumber": "PO-9" }""");
        await RunUntilIdleAsync();

        Assert.Equal(ConnectorCalls.Succeeded, Assert.Single(await CallsAsync(instanceId)).State);
        Assert.Equal((ProcessStarts.Completed, "done", true), await InstanceWithEndAsync(instanceId));
        Assert.Equal(1L, await Database.CountAsync(
            "SELECT count(*) FROM axis.process_step_history WHERE process_instance_id = @id AND step = 'callOrder' AND pass = 1 AND output->>'outcome' = @outcome",
            ("id", instanceId),
            ("outcome", ConnectorCalls.Succeeded)));
    }

    /// <summary>Activates a copy of StepApp with the process <paramref name="name"/> and starts it for a new request.</summary>
    private async Task<(Guid InstanceId, Guid Subject, Guid Release, ApplicationModel Model)> StartAsync(string name, string processId)
    {
        var (release, model) = await Database.ActivateCopyWithFilesAsync(($"processes/{name}.json", TwoCalls(processId, name)));
        var subject = await Database.InsertRequestAsync(500m, 1);
        var instanceId = await Database.StartAsync(name, subject, release, model);
        return (instanceId, subject, release, model);
    }

    /// <summary>Runs the block's step and the two call steps, so each branch has staged its call and waits on it.</summary>
    private async Task StageBothAsync(Guid instanceId)
    {
        for (var step = 0; step < 3; step++)
        {
            Assert.Equal(WorkItemOutcome.Completed, await fixture.RunStepAsync(Tenant, CancellationToken));
        }

        Assert.Equal(2L, await Database.CountAsync("SELECT count(*) FROM axis.connector_calls WHERE process_instance_id = @id", ("id", instanceId)));
    }

    private async Task RunUntilIdleAsync()
    {
        while (await fixture.RunStepAsync(Tenant, CancellationToken) is not null || await fixture.RunCallAsync(Tenant, CancellationToken) is not null)
        {
        }
    }

    /// <summary>Resolves the call as the operator <c>maria</c> with full access would, and rolls back, since a refusal changes nothing.</summary>
    private async Task<CallResolveOutcome> ResolveAsync(ApplicationModel model, Guid release, Guid instanceId, Guid callId)
    {
        Assert.True(model.TryGetProcess("ParallelCallUnknown", out var process));
        Assert.True(model.TryGetEntity(process.Entity!.Name, out var entity));
        await using var connection = await Database.DataSource.OpenConnectionAsync(CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);
        var result = await CallResolveCommand.ResolveAsync(
            connection,
            transaction,
            Database.Tenant,
            model,
            release,
            process,
            entity,
            instanceId,
            callId,
            new RecordAccess(true, null),
            "maria",
            "Fixed",
            true,
            new JsonObject { ["orderNumber"] = "PO-9" },
            (_, _) => Task.FromResult(model),
            PackageCatalog.Empty,
            null,
            NullLoggerFactory.Instance,
            CancellationToken);
        await transaction.RollbackAsync(CancellationToken);
        return result.Outcome;
    }

    private Task<(Guid Id, string State, string? Step, long Revision)> PathAsync(Guid instanceId, string branch) =>
        PathRowAsync("process_instance_id = @id AND branch = @key", ("id", instanceId), ("key", branch));

    private Task<(Guid Id, string State, string? Step, long Revision)> PathByIdAsync(Guid pathId) =>
        PathRowAsync("id = @key", ("key", pathId));

    private async Task<(Guid Id, string State, string? Step, long Revision)> PathRowAsync(string where, params (string Name, object Value)[] parameters)
    {
        await using var command = Database.DataSource.CreateCommand($"SELECT id, state, step, revision FROM axis.process_paths WHERE {where}");
        foreach (var (name, value) in parameters)
        {
            command.Parameters.AddWithValue(name, value);
        }

        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        Assert.True(await reader.ReadAsync(CancellationToken));
        return (reader.GetGuid(0), reader.GetString(1), reader.IsDBNull(2) ? null : reader.GetString(2), reader.GetInt64(3));
    }

    private async Task<(string State, string Step)> InstanceAsync(Guid instanceId)
    {
        var instance = await Database.InstanceAsync(instanceId);
        return (instance.State, instance.Step);
    }

    private async Task<(string State, string Step, bool Ended)> InstanceWithEndAsync(Guid instanceId)
    {
        var instance = await Database.InstanceAsync(instanceId);
        return (instance.State, instance.Step, instance.Ended);
    }

    private async Task<(string State, bool Ended)> InstanceEndedAsync(Guid instanceId)
    {
        var instance = await Database.InstanceAsync(instanceId);
        return (instance.State, instance.Ended);
    }

    private Task<IReadOnlyList<CallRow>> CallsAsync(Guid instanceId) => ReadCallsAsync("process_instance_id = @key", instanceId);

    private async Task<CallRow> CallByIdAsync(Guid callId) => Assert.Single(await ReadCallsAsync("id = @key", callId));

    private async Task<IReadOnlyList<CallRow>> ReadCallsAsync(string where, Guid key)
    {
        await using var command = Database.DataSource.CreateCommand($"SELECT id, path_id, step, staged_revision, state FROM axis.connector_calls WHERE {where} ORDER BY step");
        command.Parameters.AddWithValue("key", key);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var rows = new List<CallRow>();
        while (await reader.ReadAsync(CancellationToken))
        {
            rows.Add(new CallRow(reader.GetGuid(0), reader.IsDBNull(1) ? null : reader.GetGuid(1), reader.GetString(2), reader.GetInt64(3), reader.GetString(4)));
        }

        return rows;
    }

    private sealed record CallRow(Guid Id, Guid? PathId, string Step, long StagedRevision, string State);
}
