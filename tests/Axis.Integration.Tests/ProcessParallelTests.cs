using System.Text.Json.Nodes;
using Axis.Data.Audit;
using Axis.Processes.Instances;
using Axis.Processes.Work;

namespace Axis.Integration.Tests;

/// <summary>
/// A <c>parallel</c> block starts one path for each branch that runs and goes on to its <c>next</c> when every branch has
/// ended, see <c>docs/reference/process-execution.md#paths</c>. Each test activates a copy of StepApp with its own process and
/// its own record, so the tests of the class do not meet on the unique index of a process and record.
/// </summary>
public sealed class ProcessParallelTests(ProcessStepFixture fixture) : IClassFixture<ProcessStepFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    /// <summary>
    /// The block <c>reviews</c> with the branches <c>legal</c>, a decision, and <c>finance</c>, which starts when <c>amount &gt; 1000</c>
    /// and updates the title. Both branches end on their own <c>end</c> step, and the block goes on to <c>done</c>.
    /// </summary>
    private static string Review(string id, string name, string financeWhen = "amount > 1000") =>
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
                  "when": "{{financeWhen}}",
                  "start": "financeUpdate",
                  "steps": [
                    { "name": "financeUpdate", "type": "operation", "operation": "updateRecord", "set": { "title": "'Checked'" }, "next": "financeDone" },
                    { "name": "financeDone", "type": "end" }
                  ]
                }
              ]
            },
            { "name": "done", "type": "end" }
          ]
        }
        """;

    /// <summary>The block <c>reviews</c> with a decision branch and a branch that holds a task, which a path does not run yet.</summary>
    private const string Manual = """
        {
          "id": "6d1b4f0e-2c7a-4e93-b8a5-3f9c1e7d4a62",
          "kind": "process",
          "name": "ParallelTask",
          "title": { "textKey": "processes.review.title" },
          "formatVersion": 1,
          "entity": "Request",
          "start": "reviews",
          "steps": [
            {
              "name": "reviews",
              "type": "parallel",
              "next": "done",
              "branches": [
                {
                  "name": "manual",
                  "start": "manualReview",
                  "steps": [
                    {
                      "name": "manualReview",
                      "type": "task",
                      "label": { "textKey": "request.approve" },
                      "assignee": { "role": "finance" },
                      "form": "RequestReview",
                      "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "manualDone" }]
                    },
                    { "name": "manualDone", "type": "end" }
                  ]
                }
              ]
            },
            { "name": "done", "type": "end" }
          ]
        }
        """;

    [Fact]
    public async Task A_block_of_two_branches_goes_on_only_after_both_paths_are_completed_and_each_path_has_its_own_history()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-review.json", Review("4a8e2c10-7b3d-4f59-9e61-0c5d8a2b3f01", "ParallelReview")));
        var request = await fixture.InsertRequestAsync(2000m, 1);
        var instanceId = await fixture.StartAsync("ParallelReview", request, release, model);

        // The first item runs the block, which starts two paths and leaves the instance waiting on it.
        Assert.True(await fixture.RunNextAsync(CancellationToken));
        Assert.Equal((ProcessStarts.Waiting, 2L, "reviews", false), await fixture.InstanceAsync(instanceId));
        Assert.Equal(2L, await PathCountAsync(instanceId));
        Assert.Equal([ProcessStarts.Running, ProcessStarts.Running], await PathStatesAsync(instanceId));
        Assert.Empty(await fixture.SystemAuditActionsAsync(instanceId));

        // The paths run item by item. The instance leaves the block only when both path rows are completed.
        var items = 0;
        while (await PathCountAsync(instanceId, ProcessStarts.Completed) < 2)
        {
            Assert.True(await fixture.RunNextAsync(CancellationToken));
            items++;
            Assert.True(items <= 4, "The two paths needed more than four items.");
            if (await PathCountAsync(instanceId, ProcessStarts.Completed) < 2)
            {
                Assert.Equal((ProcessStarts.Waiting, "reviews"), await StateAndStepAsync(instanceId));
            }
        }

        Assert.Equal(4, items);
        Assert.Equal((ProcessStarts.Running, "done"), await StateAndStepAsync(instanceId));
        await fixture.RunUntilIdleAsync(CancellationToken);
        Assert.Equal((ProcessStarts.Completed, 4L, "done", true), await fixture.InstanceAsync(instanceId));

        var legal = await PathIdAsync(instanceId, "legal");
        var finance = await PathIdAsync(instanceId, "finance");
        Assert.Equal(["legalCheck", "legalDone"], await PathStepsAsync(instanceId, legal));
        Assert.Equal(["financeUpdate", "financeDone"], await PathStepsAsync(instanceId, finance));
        Assert.Equal(["reviews", "reviews", "done"], await RootStepsAsync(instanceId));

        // A path's revision counts its own steps, and its end leaves the path without a step.
        Assert.Equal(
            (ProcessStarts.Completed, 3L, true, true),
            await PathRowAsync(legal));
        Assert.Equal(
            ["1", "2"],
            await PathRevisionsAsync(instanceId, legal));
        var history = await fixture.HistoryAsync(instanceId);
        var root = history.Where(row => row.Step == "reviews").ToList();
        Assert.Equal(new JsonObject { ["state"] = ProcessStarts.Waiting }.ToJsonString(), JsonNode.Parse(root[0].Output!)!.ToJsonString());
        Assert.Equal("done", root[1].Next);
        Assert.Equal(new JsonObject { ["state"] = ProcessStarts.Completed }.ToJsonString(), JsonNode.Parse(history.Single(row => row.Step == "legalDone").Output!)!.ToJsonString());
        Assert.Equal(0L, await CountItemsAsync(instanceId));
    }

    [Fact]
    public async Task A_branch_whose_when_is_false_gets_no_path_row_and_the_block_goes_on_after_the_other_branch()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-review.json", Review("4a8e2c10-7b3d-4f59-9e61-0c5d8a2b3f02", "ParallelReview")));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelReview", request, release, model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, 4L, "done", true), await fixture.InstanceAsync(instanceId));
        Assert.Equal(1L, await PathCountAsync(instanceId));
        Assert.Equal(0L, await fixture.CountAsync("SELECT count(*) FROM axis.process_paths WHERE process_instance_id = @id AND branch = 'finance'", ("id", instanceId)));
        Assert.DoesNotContain(await fixture.HistoryAsync(instanceId), row => row.Step == "financeUpdate");
    }

    [Fact]
    public async Task A_block_with_no_branch_to_run_writes_its_next_and_goes_on_at_once()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-skip.json", Review("4a8e2c10-7b3d-4f59-9e61-0c5d8a2b3f03", "ParallelSkip", financeWhen: "amount > 100000").Replace("\"name\": \"legal\",", "\"name\": \"legal\", \"when\": \"amount > 100000\",", StringComparison.Ordinal)));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelSkip", request, release, model);

        Assert.True(await fixture.RunNextAsync(CancellationToken));

        Assert.Equal((ProcessStarts.Running, 2L, "done", false), await fixture.InstanceAsync(instanceId));
        Assert.Equal(0L, await PathCountAsync(instanceId));
        var block = Assert.Single(await fixture.HistoryAsync(instanceId));
        Assert.Equal(("reviews", "done"), (block.Step, block.Next));
        Assert.Equal([AuditActions.ProcessStepCompleted], await fixture.SystemAuditActionsAsync(instanceId));
        Assert.Equal(1L, await CountItemsAsync(instanceId));

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, 3L, "done", true), await fixture.InstanceAsync(instanceId));
    }

    [Fact]
    public async Task A_task_step_inside_a_branch_fails_the_path_and_the_instance_with_a_fixed_text()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(("processes/parallel-task.json", Manual));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelTask", request, release, model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        var instance = await fixture.InstanceAsync(instanceId);
        Assert.Equal((ProcessStarts.Failed, "reviews", true), (instance.State, instance.Step, instance.Ended));
        var path = await PathIdAsync(instanceId, "manual");
        Assert.Equal(ProcessStarts.Failed, await fixture.ScalarAsync("SELECT state FROM axis.process_paths WHERE id = @id", ("id", path)));
        Assert.Equal("manualReview", await fixture.ScalarAsync("SELECT step FROM axis.process_paths WHERE id = @id", ("id", path)));
        Assert.Empty(await fixture.TasksAsync(instanceId));

        var failed = await fixture.HistoryAsync(instanceId);
        var row = failed.Single(history => history.Error is not null);
        Assert.Equal("manualReview", row.Step);
        Assert.Equal("The engine does not run the step 'manualReview' of type 'TaskStepModel' on a path yet.", row.Error);
        Assert.Equal(path, await fixture.ScalarAsync(
            "SELECT path_id FROM axis.process_step_history WHERE process_instance_id = @id AND error IS NOT NULL",
            ("id", instanceId)));
        Assert.Equal(1L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
            ("id", instanceId),
            ("action", AuditActions.ProcessFailed)));
        Assert.Equal(
            """{"step": "manualReview"}""",
            await fixture.ScalarAsync(
                "SELECT details::text FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
                ("id", instanceId),
                ("action", AuditActions.ProcessFailed)));
    }

    [Fact]
    public async Task The_parallel_step_and_the_path_ends_write_no_audit_record_and_the_resume_of_the_block_writes_one()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-review.json", Review("4a8e2c10-7b3d-4f59-9e61-0c5d8a2b3f04", "ParallelReview")));
        var request = await fixture.InsertRequestAsync(2000m, 1);
        var instanceId = await fixture.StartAsync("ParallelReview", request, release, model);

        Assert.True(await fixture.RunNextAsync(CancellationToken));

        Assert.Equal(0L, await StepAuditCountAsync(instanceId, "reviews"));

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(1L, await StepAuditCountAsync(instanceId, "reviews"));
        Assert.Equal(0L, await StepAuditCountAsync(instanceId, "legalDone"));
        Assert.Equal(0L, await StepAuditCountAsync(instanceId, "financeDone"));
        Assert.Equal(
            """{"next": "done", "step": "reviews"}""",
            await fixture.ScalarAsync(
                "SELECT details::text FROM axis.audit_records WHERE process_instance_id = @id AND action = @action AND details->>'step' = 'reviews'",
                ("id", instanceId),
                ("action", AuditActions.ProcessStepCompleted)));

        // The steps of the paths that are not an end write their usual records, and the instance's end the only completion.
        Assert.Equal(2L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action AND details->>'step' IN ('legalCheck', 'financeUpdate')",
            ("id", instanceId),
            ("action", AuditActions.ProcessStepCompleted)));
        Assert.Equal(1L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
            ("id", instanceId),
            ("action", AuditActions.ProcessCompleted)));
    }

    [Fact]
    public async Task An_item_of_a_path_that_is_not_running_is_skipped_and_writes_nothing()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-review.json", Review("4a8e2c10-7b3d-4f59-9e61-0c5d8a2b3f05", "ParallelReview")));
        var request = await fixture.InsertRequestAsync(2000m, 1);
        var instanceId = await fixture.StartAsync("ParallelReview", request, release, model);

        // The block, then three items of the paths: one path has ended and the other still runs.
        for (var item = 0; item < 4; item++)
        {
            Assert.True(await fixture.RunNextAsync(CancellationToken));
        }

        Assert.Equal((ProcessStarts.Waiting, "reviews"), await StateAndStepAsync(instanceId));
        Assert.Equal(1L, await PathCountAsync(instanceId, ProcessStarts.Completed));
        var ended = (Guid)(await fixture.ScalarAsync(
            "SELECT id FROM axis.process_paths WHERE process_instance_id = @id AND state = @state", ("id", instanceId), ("state", ProcessStarts.Completed)))!;
        var rows = await fixture.CountAsync("SELECT count(*) FROM axis.process_step_history WHERE process_instance_id = @id", ("id", instanceId));
        await using (var connection = await fixture.DataSource.OpenConnectionAsync(CancellationToken))
        {
            await WorkItemQueue.EnqueueAsync(
                connection,
                null,
                fixture.Tenant,
                ProcessStarts.StepWorkItemKind,
                DateTimeOffset.UtcNow.AddMinutes(-1),
                CancellationToken,
                processInstanceId: instanceId,
                pathId: ended);
        }

        Assert.True(await fixture.RunNextAsync(CancellationToken));

        Assert.Equal(rows, await fixture.CountAsync("SELECT count(*) FROM axis.process_step_history WHERE process_instance_id = @id", ("id", instanceId)));
        Assert.Equal((ProcessStarts.Waiting, "reviews"), await StateAndStepAsync(instanceId));
        Assert.Equal(1L, await CountItemsAsync(instanceId));

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, 4L, "done", true), await fixture.InstanceAsync(instanceId));
    }

    private async Task<(string State, string Step)> StateAndStepAsync(Guid instanceId)
    {
        var instance = await fixture.InstanceAsync(instanceId);
        return (instance.State, instance.Step);
    }

    private Task<long> PathCountAsync(Guid instanceId) =>
        fixture.CountAsync("SELECT count(*) FROM axis.process_paths WHERE process_instance_id = @id", ("id", instanceId));

    private Task<long> PathCountAsync(Guid instanceId, string state) =>
        fixture.CountAsync("SELECT count(*) FROM axis.process_paths WHERE process_instance_id = @id AND state = @state", ("id", instanceId), ("state", state));

    private Task<long> CountItemsAsync(Guid instanceId) =>
        fixture.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id", ("id", instanceId));

    private Task<long> StepAuditCountAsync(Guid instanceId, string step) =>
        fixture.CountAsync(
            "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND details->>'step' = @step",
            ("id", instanceId),
            ("step", step));

    private async Task<Guid> PathIdAsync(Guid instanceId, string branch) =>
        (Guid)(await fixture.ScalarAsync("SELECT id FROM axis.process_paths WHERE process_instance_id = @id AND branch = @branch", ("id", instanceId), ("branch", branch)))!;

    private async Task<IReadOnlyList<string>> PathStatesAsync(Guid instanceId)
    {
        await using var command = fixture.DataSource.CreateCommand("SELECT state FROM axis.process_paths WHERE process_instance_id = @id ORDER BY id");
        command.Parameters.AddWithValue("id", instanceId);
        return await ReadStringsAsync(command);
    }

    private async Task<IReadOnlyList<string>> PathStepsAsync(Guid instanceId, Guid path)
    {
        await using var command = fixture.DataSource.CreateCommand(
            "SELECT step FROM axis.process_step_history WHERE process_instance_id = @id AND path_id = @path ORDER BY started_at, finished_at");
        command.Parameters.AddWithValue("id", instanceId);
        command.Parameters.AddWithValue("path", path);
        return await ReadStringsAsync(command);
    }

    private async Task<IReadOnlyList<string>> PathRevisionsAsync(Guid instanceId, Guid path)
    {
        await using var command = fixture.DataSource.CreateCommand(
            "SELECT revision::text FROM axis.process_step_history WHERE process_instance_id = @id AND path_id = @path ORDER BY started_at, finished_at");
        command.Parameters.AddWithValue("id", instanceId);
        command.Parameters.AddWithValue("path", path);
        return await ReadStringsAsync(command);
    }

    private async Task<IReadOnlyList<string>> RootStepsAsync(Guid instanceId)
    {
        await using var command = fixture.DataSource.CreateCommand(
            "SELECT step FROM axis.process_step_history WHERE process_instance_id = @id AND path_id IS NULL ORDER BY started_at, finished_at");
        command.Parameters.AddWithValue("id", instanceId);
        return await ReadStringsAsync(command);
    }

    private async Task<(string State, long Revision, bool NoStep, bool Ended)> PathRowAsync(Guid path)
    {
        await using var command = fixture.DataSource.CreateCommand("SELECT state, revision, step IS NULL, ended_at IS NOT NULL FROM axis.process_paths WHERE id = @id");
        command.Parameters.AddWithValue("id", path);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        Assert.True(await reader.ReadAsync(CancellationToken));
        return (reader.GetString(0), reader.GetInt64(1), reader.GetBoolean(2), reader.GetBoolean(3));
    }

    private static async Task<IReadOnlyList<string>> ReadStringsAsync(Npgsql.NpgsqlCommand command)
    {
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var values = new List<string>();
        while (await reader.ReadAsync(CancellationToken))
        {
            values.Add(reader.GetString(0));
        }

        return values;
    }
}
