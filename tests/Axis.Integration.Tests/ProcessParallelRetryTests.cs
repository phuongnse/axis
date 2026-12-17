using System.Text.Json.Nodes;
using Axis.Data.Audit;
using Axis.Processes.Instances;
using Axis.Processes.Work;

namespace Axis.Integration.Tests;

/// <summary>
/// An operator's retry of an instance that failed inside a <c>parallel</c> or <c>repeat</c> block runs again only the failed path and the paths that its failure
/// cancelled, and a path that had ended is left as it was, see <c>docs/reference/process-operator-commands.md#retry</c>. The branch is failed
/// with a refused record write, since a <c>callConnector</c> step does not run on a path yet. Each test activates a copy of StepApp with its own
/// process and its own record.
/// </summary>
public sealed class ProcessParallelRetryTests(ProcessStepFixture fixture) : IClassFixture<ProcessStepFixture>, IAsyncLifetime
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    // The tests share one database and tenant, so an item that one test leaves queued would be claimed by the next test.
    public async ValueTask InitializeAsync()
    {
        await using var clear = fixture.DataSource.CreateCommand("DELETE FROM axis.process_work_items");
        await clear.ExecuteNonQueryAsync(CancellationToken);
    }

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    /// <summary>
    /// The block <c>reviews</c> under the rule <c>all</c> with three branches: <c>legal</c> and <c>wait</c> are a task and an end, and <c>fix</c> is
    /// a task, then an <c>updateRecord</c> that takes 600 off the amount, which the record refuses below zero, then an end.
    /// </summary>
    private static string ThreeBranches(string id, string name) =>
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
                  "name": "legal",
                  "start": "legalReview",
                  "steps": [
                    {
                      "name": "legalReview",
                      "type": "task",
                      "label": { "textKey": "request.approve" },
                      "assignee": { "user": "'maria'" },
                      "form": "RequestReview",
                      "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "legalDone" }]
                    },
                    { "name": "legalDone", "type": "end" }
                  ]
                },
                {
                  "name": "fix",
                  "start": "fixReview",
                  "steps": [
                    {
                      "name": "fixReview",
                      "type": "task",
                      "label": { "textKey": "request.approve" },
                      "assignee": { "user": "'carl'" },
                      "form": "RequestReview",
                      "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "fixUpdate" }]
                    },
                    { "name": "fixUpdate", "type": "operation", "operation": "updateRecord", "set": { "amount": "amount - 600" }, "next": "fixDone" },
                    { "name": "fixDone", "type": "end" }
                  ]
                },
                {
                  "name": "wait",
                  "start": "waitReview",
                  "steps": [
                    {
                      "name": "waitReview",
                      "type": "task",
                      "label": { "textKey": "request.approve" },
                      "assignee": { "user": "'maria'" },
                      "form": "RequestReview",
                      "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "waitDone" }]
                    },
                    { "name": "waitDone", "type": "end" }
                  ]
                }
              ]
            },
            { "name": "done", "type": "end" }
          ]
        }
        """;

    /// <summary>A block <c>reviews</c> of two branches that only decide and end, then the root step <c>late</c>, which takes 600 off the amount, then an end.</summary>
    private static string BlockThenRefused(string id, string name) =>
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
              "next": "late",
              "completion": { "rule": "all" },
              "branches": [
                {
                  "name": "legal",
                  "start": "legalCheck",
                  "steps": [
                    {
                      "name": "legalCheck",
                      "type": "decision",
                      "branches": [{ "name": "large", "when": "amount > 0", "next": "legalDone" }],
                      "otherwise": "legalDone"
                    },
                    { "name": "legalDone", "type": "end" }
                  ]
                },
                {
                  "name": "finance",
                  "start": "financeCheck",
                  "steps": [
                    {
                      "name": "financeCheck",
                      "type": "decision",
                      "branches": [{ "name": "large", "when": "amount > 0", "next": "financeDone" }],
                      "otherwise": "financeDone"
                    },
                    { "name": "financeDone", "type": "end" }
                  ]
                }
              ]
            },
            { "name": "late", "type": "operation", "operation": "updateRecord", "set": { "amount": "amount - 600" }, "next": "done" },
            { "name": "done", "type": "end" }
          ]
        }
        """;

    [Fact]
    public async Task A_retry_runs_the_failed_path_and_the_path_its_failure_cancelled_again_and_leaves_the_ended_path_alone()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-retry.json", ThreeBranches("3c8e1d5a-6b07-4f92-a4d3-9e2f7b1c0a58", "ParallelRetry")));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelRetry", request, release, model);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var legal = await PathIdAsync(instanceId, "legal");
        var fix = await PathIdAsync(instanceId, "fix");
        var wait = await PathIdAsync(instanceId, "wait");

        // The legal branch ends first, then the fix branch's write is refused, which cancels the wait branch.
        var legalAnswer = await fixture.AnswerAndCommitAsync(model, release, await TaskOnPathAsync(legal), "maria", "approve", CancellationToken);
        Assert.Equal(TaskCompletionOutcome.Completed, legalAnswer.Outcome);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var fixAnswer = await fixture.AnswerAndCommitAsync(model, release, await TaskOnPathAsync(fix), "carl", "approve", CancellationToken);
        Assert.Equal(TaskCompletionOutcome.Completed, fixAnswer.Outcome);
        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(ProcessStarts.Failed, (await fixture.InstanceAsync(instanceId)).State);
        Assert.Equal(ProcessStarts.Failed, (await PathRowAsync(fix)).State);
        Assert.Equal(ProcessStarts.Cancelled, (await PathRowAsync(wait)).State);
        var closedTask = await TaskOnPathAsync(wait);
        Assert.Equal(ProcessTasks.Closed, await TaskStateAsync(closedTask));
        var legalBefore = await PathRowAsync(legal);
        Assert.Equal(ProcessStarts.Completed, legalBefore.State);
        var legalHistory = await PathHistoryCountAsync(legal);

        await fixture.SetAmountAsync(request, 1000m);
        await fixture.RetryAsync("ParallelRetry", instanceId, model, CancellationToken);

        // The instance waits on the block, and only the two paths that the failure ended run again.
        var instance = await fixture.InstanceAsync(instanceId);
        Assert.Equal((ProcessStarts.Waiting, "reviews", false), (instance.State, instance.Step, instance.Ended));
        Assert.Equal((ProcessStarts.Running, false), ((await PathRowAsync(fix)).State, (await PathRowAsync(fix)).Ended));
        Assert.Equal((ProcessStarts.Running, false), ((await PathRowAsync(wait)).State, (await PathRowAsync(wait)).Ended));
        Assert.Equal(legalBefore, await PathRowAsync(legal));
        Assert.Equal(legalHistory, await PathHistoryCountAsync(legal));
        Assert.Equal("fixUpdate", await fixture.ScalarAsync("SELECT step FROM axis.process_paths WHERE id = @id", ("id", fix)));
        Assert.Equal("waitReview", await fixture.ScalarAsync("SELECT step FROM axis.process_paths WHERE id = @id", ("id", wait)));
        Assert.Equal(0L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id AND kind = @kind AND path_id IS NULL",
            ("id", instanceId),
            ("kind", ProcessStarts.StepWorkItemKind)));
        Assert.Equal(2L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id AND kind = @kind AND path_id = ANY(@paths)",
            ("id", instanceId),
            ("kind", ProcessStarts.StepWorkItemKind),
            ("paths", new[] { fix, wait })));

        // Each path that ran again has a retry row on the step it was at, the root has one on the block, and the legal path has none.
        Assert.Equal([fix, wait], (await RetryRowsAsync(instanceId)).Where(row => row.Path is not null).Select(row => row.Path!.Value).Order());
        Assert.Contains(await RetryRowsAsync(instanceId), row => row is { Path: null, Step: "reviews" });
        Assert.DoesNotContain(await RetryRowsAsync(instanceId), row => row.Path == legal);
        Assert.Equal("fixUpdate", Assert.Single(await RetryRowsAsync(instanceId), row => row.Path == fix).Step);
        Assert.Equal("waitReview", Assert.Single(await RetryRowsAsync(instanceId), row => row.Path == wait).Step);

        // One audit record names the paths.
        var details = JsonNode.Parse((string)(await fixture.ScalarAsync(
            "SELECT details::text FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
            ("id", instanceId),
            ("action", AuditActions.ProcessRetried)))!)!;
        Assert.Equal("reviews", (string?)details["step"]);
        Assert.Equal([fix, wait], details["pathIds"]!.AsArray().Select(id => Guid.Parse((string)id!)).Order());

        // The fix path writes again and the wait path creates a new task. The task that the cancel closed stays closed.
        await fixture.RunUntilIdleAsync(CancellationToken);
        Assert.Equal(ProcessStarts.Completed, (await PathRowAsync(fix)).State);
        Assert.Equal(400m, await AmountAsync(request));
        var open = await OpenTasksAsync(instanceId);
        var newTask = Assert.Single(open);
        Assert.NotEqual(closedTask, newTask);
        Assert.Equal(ProcessTasks.Closed, await TaskStateAsync(closedTask));
        Assert.Equal(ProcessStarts.Waiting, (await fixture.InstanceAsync(instanceId)).State);

        var waitAnswer = await fixture.AnswerAndCommitAsync(model, release, newTask, "maria", "approve", CancellationToken);
        Assert.Equal(TaskCompletionOutcome.Completed, waitAnswer.Outcome);
        await fixture.RunUntilIdleAsync(CancellationToken);

        var completed = await fixture.InstanceAsync(instanceId);
        Assert.Equal((ProcessStarts.Completed, "done"), (completed.State, completed.Step));
        Assert.Equal(ProcessStarts.Completed, (await PathRowAsync(wait)).State);

        // The legal branch ran once: one task, and no step of it after the failure.
        Assert.Equal(1L, await fixture.CountAsync("SELECT count(*) FROM axis.process_tasks WHERE path_id = @path", ("path", legal)));
        Assert.Equal(legalHistory, await PathHistoryCountAsync(legal));
        Assert.Equal(legalBefore, await PathRowAsync(legal));
    }

    [Fact]
    public async Task A_retry_of_an_instance_that_failed_after_its_block_went_on_runs_that_step_alone_and_changes_no_path()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-retry-late.json", BlockThenRefused("8a4d2e6c-1f93-4b07-95c8-7d3e0a5b2f14", "ParallelRetryLate")));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelRetryLate", request, release, model);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var failed = await fixture.InstanceAsync(instanceId);
        Assert.Equal((ProcessStarts.Failed, "late"), (failed.State, failed.Step));
        var pathsBefore = await PathRowsAsync(instanceId);
        Assert.Equal(2, pathsBefore.Count);
        Assert.All(pathsBefore, path => Assert.Equal(ProcessStarts.Completed, path.State));

        await fixture.SetAmountAsync(request, 1000m);
        await fixture.RetryAsync("ParallelRetryLate", instanceId, model, CancellationToken);

        var instance = await fixture.InstanceAsync(instanceId);
        Assert.Equal((ProcessStarts.Running, "late"), (instance.State, instance.Step));
        Assert.Equal(pathsBefore, await PathRowsAsync(instanceId));
        Assert.DoesNotContain(await RetryRowsAsync(instanceId), row => row.Path is not null);
        var details = JsonNode.Parse((string)(await fixture.ScalarAsync(
            "SELECT details::text FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
            ("id", instanceId),
            ("action", AuditActions.ProcessRetried)))!)!;
        Assert.Null(details["pathIds"]);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(ProcessStarts.Completed, (await fixture.InstanceAsync(instanceId)).State);
        Assert.Equal(400m, await AmountAsync(request));
        Assert.Equal(pathsBefore, await PathRowsAsync(instanceId));
    }

    /// <summary>
    /// A repeat <c>checkLines</c> over the lines of a shipment, one pass at a time, whose decision <c>check</c> divides by the line's quantity, which
    /// fails for a quantity of 0, then goes on to the end <c>done</c>.
    /// </summary>
    private static string InOrderLines(string id, string name) =>
        $$"""
        {
          "id": "{{id}}",
          "kind": "process",
          "name": "{{name}}",
          "title": { "textKey": "processes.reviewLines.title" },
          "formatVersion": 1,
          "entity": "Shipment",
          "start": "checkLines",
          "steps": [
            {
              "name": "checkLines",
              "type": "repeat",
              "forEach": "lines",
              "as": "line",
              "start": "check",
              "next": "done",
              "steps": [
                {
                  "name": "check",
                  "type": "decision",
                  "branches": [{ "name": "positive", "when": "100 / line.item.quantity > 0", "next": "matched" }],
                  "otherwise": "matched"
                },
                { "name": "matched", "type": "end" }
              ]
            },
            { "name": "done", "type": "end" }
          ]
        }
        """;

    [Fact]
    public async Task A_retry_of_a_repeat_that_runs_in_order_runs_the_failed_pass_again_and_the_pass_that_waited_for_its_turn_still_takes_it()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-retry-lines.json", InOrderLines("5b2f7d90-3c14-4e68-8a1d-6f0e9c4b7a35", "ParallelRetryLines")));
        var shipment = await fixture.InsertShipmentAsync(("A", 1), ("B", 0), ("C", 1));
        var instanceId = await fixture.StartOnSubjectAsync("ParallelRetryLines", shipment, release, applicationModel: model);
        await fixture.RunUntilIdleAsync(CancellationToken);

        // The second pass fails, which cancels the third pass that had not started: it has no step.
        Assert.Equal(ProcessStarts.Failed, (await fixture.InstanceAsync(instanceId)).State);
        Assert.Equal(
            [(1, ProcessStarts.Completed), (2, ProcessStarts.Failed), (3, ProcessStarts.Cancelled)],
            await PassesAsync(instanceId));
        var waiting = (await PathRowsAsync(instanceId)).Single(path => path.State == ProcessStarts.Cancelled);
        Assert.Null(waiting.Step);

        await fixture.SetLineQuantityAsync(shipment, "B", 1);
        await fixture.RetryAsync("ParallelRetryLines", instanceId, model, CancellationToken);

        // Only the failed pass runs again. The pass that waited goes back to waiting with no step, no end time and no item.
        var instance = await fixture.InstanceAsync(instanceId);
        Assert.Equal((ProcessStarts.Waiting, "checkLines"), (instance.State, instance.Step));
        Assert.Equal(
            [(1, ProcessStarts.Completed), (2, ProcessStarts.Running), (3, ProcessStarts.Waiting)],
            await PassesAsync(instanceId));
        var again = (await PathRowsAsync(instanceId)).Single(path => path.Id == waiting.Id);
        Assert.Equal((ProcessStarts.Waiting, null, false), (again.State, again.Step, again.Ended));
        Assert.Equal(1L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id AND kind = @kind AND path_id IS NOT NULL",
            ("id", instanceId),
            ("kind", ProcessStarts.StepWorkItemKind)));
        var details = JsonNode.Parse((string)(await fixture.ScalarAsync(
            "SELECT details::text FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
            ("id", instanceId),
            ("action", AuditActions.ProcessRetried)))!)!;
        Assert.Single(details["pathIds"]!.AsArray());

        // The pass that ended takes its turn: the third pass runs, and the repeat goes on only after it.
        await fixture.RunUntilIdleAsync(CancellationToken);

        var completed = await fixture.InstanceAsync(instanceId);
        Assert.Equal((ProcessStarts.Completed, "done"), (completed.State, completed.Step));
        Assert.Equal(
            [(1, ProcessStarts.Completed), (2, ProcessStarts.Completed), (3, ProcessStarts.Completed)],
            await PassesAsync(instanceId));
        Assert.Equal(1L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.process_step_history WHERE process_instance_id = @id AND pass = 3 AND step = 'check' AND error IS NULL",
            ("id", instanceId)));
    }

    private async Task<decimal> AmountAsync(Guid request) =>
        decimal.Parse((await fixture.RequestAsync(request)).Values["amount"]!.ToString(), System.Globalization.CultureInfo.InvariantCulture);

    private async Task<Guid> PathIdAsync(Guid instanceId, string branch) =>
        (Guid)(await fixture.ScalarAsync("SELECT id FROM axis.process_paths WHERE process_instance_id = @id AND branch = @branch", ("id", instanceId), ("branch", branch)))!;

    private async Task<Guid> TaskOnPathAsync(Guid path) =>
        (Guid)(await fixture.ScalarAsync("SELECT id FROM axis.process_tasks WHERE path_id = @path ORDER BY created_at DESC LIMIT 1", ("path", path)))!;

    private async Task<string> TaskStateAsync(Guid task) =>
        (string)(await fixture.ScalarAsync("SELECT state FROM axis.process_tasks WHERE id = @id", ("id", task)))!;

    private async Task<IReadOnlyList<Guid>> OpenTasksAsync(Guid instanceId)
    {
        await using var command = fixture.DataSource.CreateCommand("SELECT id FROM axis.process_tasks WHERE process_instance_id = @id AND state = @open");
        command.Parameters.AddWithValue("id", instanceId);
        command.Parameters.AddWithValue("open", ProcessTasks.Open);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var ids = new List<Guid>();
        while (await reader.ReadAsync(CancellationToken))
        {
            ids.Add(reader.GetGuid(0));
        }

        return ids;
    }

    /// <summary>The pass number and state of each path of the instance, in pass order.</summary>
    private async Task<IReadOnlyList<(int Pass, string State)>> PassesAsync(Guid instanceId)
    {
        await using var command = fixture.DataSource.CreateCommand("SELECT pass, state FROM axis.process_paths WHERE process_instance_id = @id ORDER BY pass");
        command.Parameters.AddWithValue("id", instanceId);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var rows = new List<(int, string)>();
        while (await reader.ReadAsync(CancellationToken))
        {
            rows.Add((reader.GetInt32(0), reader.GetString(1)));
        }

        return rows;
    }

    private Task<long> PathHistoryCountAsync(Guid path) =>
        fixture.CountAsync("SELECT count(*) FROM axis.process_step_history WHERE path_id = @path", ("path", path));

    private async Task<PathRow> PathRowAsync(Guid path)
    {
        await using var command = fixture.DataSource.CreateCommand(
            "SELECT id, state, revision, step, ended_at FROM axis.process_paths WHERE id = @id");
        command.Parameters.AddWithValue("id", path);
        return Assert.Single(await ReadPathsAsync(command));
    }

    private async Task<IReadOnlyList<PathRow>> PathRowsAsync(Guid instanceId)
    {
        await using var command = fixture.DataSource.CreateCommand(
            "SELECT id, state, revision, step, ended_at FROM axis.process_paths WHERE process_instance_id = @id ORDER BY id");
        command.Parameters.AddWithValue("id", instanceId);
        return await ReadPathsAsync(command);
    }

    private static async Task<IReadOnlyList<PathRow>> ReadPathsAsync(Npgsql.NpgsqlCommand command)
    {
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var rows = new List<PathRow>();
        while (await reader.ReadAsync(CancellationToken))
        {
            rows.Add(new PathRow(
                reader.GetGuid(0),
                reader.GetString(1),
                reader.GetInt64(2),
                reader.IsDBNull(3) ? null : reader.GetString(3),
                reader.IsDBNull(4) ? null : reader.GetFieldValue<DateTimeOffset>(4)));
        }

        return rows;
    }

    private async Task<IReadOnlyList<(Guid? Path, string Step)>> RetryRowsAsync(Guid instanceId)
    {
        await using var command = fixture.DataSource.CreateCommand(
            "SELECT path_id, step FROM axis.process_step_history WHERE process_instance_id = @id AND output->>'command' = 'retry'");
        command.Parameters.AddWithValue("id", instanceId);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var rows = new List<(Guid?, string)>();
        while (await reader.ReadAsync(CancellationToken))
        {
            rows.Add((reader.IsDBNull(0) ? null : reader.GetGuid(0), reader.GetString(1)));
        }

        return rows;
    }

    private sealed record PathRow(Guid Id, string State, long Revision, string? Step, DateTimeOffset? EndedAt)
    {
        public bool Ended => EndedAt is not null;
    }
}
