using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Data.Audit;
using Axis.Processes.Instances;
using Axis.Processes.Work;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// A <c>parallel</c> block starts one path for each branch that runs and goes on to its <c>next</c> when its rule of completion
/// holds or every branch has ended. It then cancels the branches still running, see <c>docs/reference/process-execution.md#paths</c>. Each test activates a copy of StepApp with its own process and
/// its own record, so the tests of the class do not meet on the unique index of a process and record.
/// </summary>
public sealed class ProcessParallelTests(ProcessStepFixture fixture) : IClassFixture<ProcessStepFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    /// <summary>
    /// The block <c>reviews</c> with the branches <c>legal</c>, a decision, and <c>finance</c>, which starts when <c>amount &gt; 1000</c>
    /// and updates the title. Both branches end on their own <c>end</c> step, and the block goes on to <c>done</c>.
    /// </summary>
    private static string Review(string id, string name, string financeWhen = "amount > 1000", string completion = """{ "rule": "all" }""") =>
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
              "completion": {{completion}},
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

    /// <summary>
    /// The block <c>reviews</c> under <paramref name="completion"/> with three branches. <c>legal</c> is a decision and an end, two items.
    /// <c>finance</c> updates the title to <c>Checked</c> and ends, two items. <c>archive</c> is three decisions and an end, four items.
    /// The items run in queue order: the block, legalCheck, financeUpdate, archive1, legalDone, financeDone, then the rest of archive.
    /// </summary>
    private static string Three(string id, string name, string completion, string financeWhen = "amount > 0", string archiveWhen = "amount > 0") =>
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
              "completion": {{completion}},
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
                },
                {
                  "name": "archive",
                  "when": "{{archiveWhen}}",
                  "start": "archive1",
                  "steps": [
                    { "name": "archive1", "type": "decision", "branches": [{ "name": "a", "when": "amount > 0", "next": "archive2" }], "otherwise": "archive2" },
                    { "name": "archive2", "type": "decision", "branches": [{ "name": "a", "when": "amount > 0", "next": "archive3" }], "otherwise": "archive3" },
                    { "name": "archive3", "type": "decision", "branches": [{ "name": "a", "when": "amount > 0", "next": "archiveDone" }], "otherwise": "archiveDone" },
                    { "name": "archiveDone", "type": "end" }
                  ]
                }
              ]
            },
            { "name": "done", "type": "end" }
          ]
        }
        """;

    /// <summary>The block <c>reviews</c> with a branch that holds a task, which a path does not run yet, and a <c>legal</c> branch.</summary>
    private const string ManualAndLegal = """
        {
          "id": "6d1b4f0e-2c7a-4e93-b8a5-3f9c1e7d4a63",
          "kind": "process",
          "name": "ParallelTaskAndLegal",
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
                },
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
    public async Task A_block_that_would_pass_the_path_limit_fails_the_step_with_the_problem_limit_and_starts_no_path()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-limit-refused.json", Review("8c3f5a21-9d4e-4b70-a1c8-6e2f0b7d9a13", "ParallelLimitRefused")));
        var request = await fixture.InsertRequestAsync(2000m, 1);
        var instanceId = await fixture.StartAsync("ParallelLimitRefused", request, release, model);

        // One branch more than the limit allows: both branches would run, and the limit is 1.
        await using (var worker = fixture.CreateWorker(("Worker:MaxPathsAtOnce", "1")))
        {
            while (await fixture.RunNextStepAsync(worker, CancellationToken))
            {
            }
        }

        var instance = await fixture.InstanceAsync(instanceId);
        Assert.Equal((ProcessStarts.Failed, "reviews", true), (instance.State, instance.Step, instance.Ended));
        Assert.Equal(0L, await PathCountAsync(instanceId));
        Assert.Equal(0L, await CountItemsAsync(instanceId));
        var row = (await fixture.HistoryAsync(instanceId)).Single(history => history.Step == "reviews");
        Assert.Contains("\"code\": \"limit\"", row.Problem, StringComparison.Ordinal);
        Assert.Equal("The block 'reviews' would pass the limit Worker:MaxPathsAtOnce of 1 paths at once.", row.Error);
        Assert.Equal(1L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
            ("id", instanceId),
            ("action", AuditActions.ProcessFailed)));
    }

    [Fact]
    public async Task A_block_whose_paths_fit_under_the_path_limit_runs_to_its_next()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-limit-allowed.json", Review("5e9b1d34-2a6c-4c88-8f07-3d1a7c4e6b25", "ParallelLimitAllowed")));
        var request = await fixture.InsertRequestAsync(2000m, 1);
        var instanceId = await fixture.StartAsync("ParallelLimitAllowed", request, release, model);

        await using (var worker = fixture.CreateWorker(("Worker:MaxPathsAtOnce", "2")))
        {
            while (await fixture.RunNextStepAsync(worker, CancellationToken))
            {
            }
        }

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal([ProcessStarts.Completed, ProcessStarts.Completed], await PathStatesAsync(instanceId));
        Assert.DoesNotContain(await fixture.HistoryAsync(instanceId), history => history.Error is not null);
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

    [Fact]
    public async Task Under_any_the_block_goes_on_after_the_first_branch_ends_and_cancels_every_other_path()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-any.json", Three("4a8e2c10-7b3d-4f59-9e61-0c5d8a2b3f11", "ParallelAny", """{ "rule": "any" }""")));
        var request = await fixture.InsertRequestAsync(2000m, 1);
        var instanceId = await fixture.StartAsync("ParallelAny", request, release, model);
        await RunItemsAsync(1);
        var finance = await PathIdAsync(instanceId, "finance");
        var archive = await PathIdAsync(instanceId, "archive");
        var (task, call) = await SeedAsync(instanceId, archive, release, model);

        // The block, legalCheck, financeUpdate, archive1 and legalDone.
        await RunItemsAsync(4);

        Assert.Equal((ProcessStarts.Running, 3L, "done", false), await fixture.InstanceAsync(instanceId));
        foreach (var cancelled in new[] { finance, archive })
        {
            Assert.Equal((ProcessStarts.Cancelled, true), await CancelledRowAsync(cancelled));
            var rows = await CancelRowsAsync(instanceId, cancelled);
            Assert.Equal(["""{"block": "reviews", "state": "cancelled"}"""], rows);
            Assert.Equal(0L, await fixture.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE path_id = @path", ("path", cancelled)));
        }

        Assert.Equal(ProcessStarts.Completed, await fixture.ScalarAsync("SELECT state FROM axis.process_paths WHERE id = @id", ("id", await PathIdAsync(instanceId, "legal"))));
        Assert.Equal(ProcessTasks.Closed, await fixture.ScalarAsync("SELECT state FROM axis.process_tasks WHERE id = @id", ("id", task)));
        Assert.Equal(ConnectorCalls.Cancelled, await fixture.ScalarAsync("SELECT state FROM axis.connector_calls WHERE id = @id", ("id", call)));
        Assert.Equal(1L, await CountItemsAsync(instanceId));

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, 4L, "done", true), await fixture.InstanceAsync(instanceId));
        Assert.Equal(0L, await CountItemsAsync(instanceId));
    }

    [Fact]
    public async Task Under_count_the_block_waits_for_the_second_ended_branch_and_then_cancels_the_third()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-count.json", Three("4a8e2c10-7b3d-4f59-9e61-0c5d8a2b3f12", "ParallelCount", """{ "rule": "count", "count": 2 }""")));
        var request = await fixture.InsertRequestAsync(2000m, 1);
        var instanceId = await fixture.StartAsync("ParallelCount", request, release, model);

        // The block, legalCheck, financeUpdate, archive1 and legalDone: one branch has ended, so the rule does not hold yet.
        await RunItemsAsync(5);

        Assert.Equal((ProcessStarts.Waiting, "reviews"), await StateAndStepAsync(instanceId));
        Assert.Equal(1L, await PathCountAsync(instanceId, ProcessStarts.Completed));
        Assert.Equal(0L, await PathCountAsync(instanceId, ProcessStarts.Cancelled));

        await RunItemsAsync(1);

        Assert.Equal((ProcessStarts.Running, "done"), await StateAndStepAsync(instanceId));
        var archive = await PathIdAsync(instanceId, "archive");
        Assert.Equal((ProcessStarts.Cancelled, true), await CancelledRowAsync(archive));
        Assert.Single(await CancelRowsAsync(instanceId, archive));

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(ProcessStarts.Completed, (await fixture.InstanceAsync(instanceId)).State);
    }

    [Fact]
    public async Task Under_count_the_block_waits_for_all_when_fewer_branches_run_than_the_count()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-count-few.json", Three("4a8e2c10-7b3d-4f59-9e61-0c5d8a2b3f13", "ParallelCountFew", """{ "rule": "count", "count": 2 }""", financeWhen: "amount < 0", archiveWhen: "amount < 0")));
        var request = await fixture.InsertRequestAsync(2000m, 1);
        var instanceId = await fixture.StartAsync("ParallelCountFew", request, release, model);

        await RunItemsAsync(3);

        Assert.Equal((ProcessStarts.Running, "done"), await StateAndStepAsync(instanceId));
        Assert.Equal(1L, await PathCountAsync(instanceId));
        Assert.Equal(1L, await PathCountAsync(instanceId, ProcessStarts.Completed));

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(ProcessStarts.Completed, (await fixture.InstanceAsync(instanceId)).State);
    }

    [Fact]
    public async Task Under_condition_a_true_condition_moves_the_block_on_and_cancels_the_sibling_paths()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-condition.json", Three("4a8e2c10-7b3d-4f59-9e61-0c5d8a2b3f14", "ParallelCondition", """{ "rule": "condition", "condition": "title == 'Checked'" }""")));
        var request = await fixture.InsertRequestAsync(2000m, 1);
        var instanceId = await fixture.StartAsync("ParallelCondition", request, release, model);

        // The block, legalCheck, financeUpdate, archive1 and legalDone: the title is already Checked, so the first end moves the block on.
        await RunItemsAsync(5);

        Assert.Equal((ProcessStarts.Running, "done"), await StateAndStepAsync(instanceId));
        var archive = await PathIdAsync(instanceId, "archive");
        Assert.Equal((ProcessStarts.Cancelled, true), await CancelledRowAsync(archive));
        Assert.Equal(["""{"block": "reviews", "state": "cancelled"}"""], await CancelRowsAsync(instanceId, archive));
        Assert.Equal(0L, await fixture.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE path_id = @path", ("path", archive)));

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(ProcessStarts.Completed, (await fixture.InstanceAsync(instanceId)).State);
    }

    [Fact]
    public async Task Under_condition_a_false_condition_keeps_the_block_waiting_until_every_branch_has_ended()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-condition-false.json", Three("4a8e2c10-7b3d-4f59-9e61-0c5d8a2b3f15", "ParallelConditionFalse", """{ "rule": "condition", "condition": "title == 'Never'" }""")));
        var request = await fixture.InsertRequestAsync(2000m, 1);
        var instanceId = await fixture.StartAsync("ParallelConditionFalse", request, release, model);

        // legalDone and financeDone have run. The archive branch still runs.
        await RunItemsAsync(6);

        Assert.Equal((ProcessStarts.Waiting, "reviews"), await StateAndStepAsync(instanceId));
        Assert.Equal(2L, await PathCountAsync(instanceId, ProcessStarts.Completed));

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, 4L, "done", true), await fixture.InstanceAsync(instanceId));
        Assert.Equal(0L, await PathCountAsync(instanceId, ProcessStarts.Cancelled));
        Assert.Equal(3L, await PathCountAsync(instanceId, ProcessStarts.Completed));
    }

    [Fact]
    public async Task Under_condition_a_condition_that_fails_at_run_time_fails_the_ending_path_and_cancels_its_sibling()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-condition-error.json", Three("4a8e2c10-7b3d-4f59-9e61-0c5d8a2b3f16", "ParallelConditionError", """{ "rule": "condition", "condition": "amount / divisor > 1" }""")));
        var request = await fixture.InsertRequestAsync(2000m, 0);
        var instanceId = await fixture.StartAsync("ParallelConditionError", request, release, model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        var instance = await fixture.InstanceAsync(instanceId);
        Assert.Equal((ProcessStarts.Failed, "reviews", true), (instance.State, instance.Step, instance.Ended));
        var legal = await PathIdAsync(instanceId, "legal");
        Assert.Equal(ProcessStarts.Failed, await fixture.ScalarAsync("SELECT state FROM axis.process_paths WHERE id = @id", ("id", legal)));
        var failed = (await fixture.HistoryAsync(instanceId)).Single(row => row.Error is not null);
        Assert.Equal("legalDone", failed.Step);
        Assert.Contains("expressionFailed", failed.Problem, StringComparison.Ordinal);
        Assert.Equal(1L, await PathCountAsync(instanceId, ProcessStarts.Failed));
        Assert.Equal(2L, await PathCountAsync(instanceId, ProcessStarts.Cancelled));
        Assert.Equal(0L, await CountItemsAsync(instanceId));
    }

    [Fact]
    public async Task Two_branches_that_end_at_once_queue_on_the_instance_lock_and_move_the_block_on_once()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-race.json", Review("4a8e2c10-7b3d-4f59-9e61-0c5d8a2b3f17", "ParallelRace", completion: """{ "rule": "any" }""")));
        var request = await fixture.InsertRequestAsync(2000m, 1);
        var instanceId = await fixture.StartAsync("ParallelRace", request, release, model);

        // The block, legalCheck and financeUpdate: legalDone and financeDone are queued.
        await RunItemsAsync(3);
        Assert.Equal(2L, await CountItemsAsync(instanceId));

        Task<bool> runA;
        Task<bool> runB;
        await using (var connection = await fixture.DataSource.OpenConnectionAsync(CancellationToken))
        await using (var transaction = await connection.BeginTransactionAsync(CancellationToken))
        {
            await using (var hold = new NpgsqlCommand("SELECT 1 FROM axis.process_instances WHERE id = @id FOR UPDATE", connection, transaction))
            {
                hold.Parameters.AddWithValue("id", instanceId);
                await hold.ExecuteScalarAsync(CancellationToken);
            }

            runA = fixture.RunNextAsync(CancellationToken);
            await fixture.WaitUntilBlockedOnLockAsync(runA);
            runB = fixture.RunNextAsync(CancellationToken);
            await fixture.WaitUntilBlockedOnLockAsync(runB, sessions: 2);
            await transaction.CommitAsync(CancellationToken);
        }

        await Task.WhenAll(runA, runB);

        Assert.Equal(1L, await PathCountAsync(instanceId, ProcessStarts.Completed));
        Assert.Equal(1L, await PathCountAsync(instanceId, ProcessStarts.Cancelled));
        Assert.Equal(1L, (await fixture.HistoryAsync(instanceId)).Count(row => row.Step == "reviews" && row.Next == "done"));
        Assert.Equal(1L, await StepAuditCountAsync(instanceId, "reviews"));
        Assert.Equal((ProcessStarts.Running, "done"), await StateAndStepAsync(instanceId));

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(ProcessStarts.Completed, (await fixture.InstanceAsync(instanceId)).State);
        Assert.Equal(1L, (await fixture.HistoryAsync(instanceId)).Count(row => row.Step == "done"));
        Assert.Equal(1L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
            ("id", instanceId),
            ("action", AuditActions.ProcessCompleted)));
    }

    [Fact]
    public async Task A_failed_branch_cancels_its_sibling_path_before_the_instance_fails()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(("processes/parallel-task-legal.json", ManualAndLegal));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelTaskAndLegal", request, release, model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(ProcessStarts.Failed, (await fixture.InstanceAsync(instanceId)).State);
        Assert.Equal(ProcessStarts.Failed, await fixture.ScalarAsync("SELECT state FROM axis.process_paths WHERE id = @id", ("id", await PathIdAsync(instanceId, "manual"))));
        var legal = await PathIdAsync(instanceId, "legal");
        Assert.Equal((ProcessStarts.Cancelled, true), await CancelledRowAsync(legal));
        Assert.Equal(["""{"block": "reviews", "state": "cancelled"}"""], await CancelRowsAsync(instanceId, legal));
        Assert.Equal(0L, await CountItemsAsync(instanceId));
        Assert.Equal(1L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
            ("id", instanceId),
            ("action", AuditActions.ProcessFailed)));
    }

    [Fact]
    public async Task An_operators_cancel_cancels_every_live_path_and_leaves_a_completed_path_alone()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-cancel.json", Three("4a8e2c10-7b3d-4f59-9e61-0c5d8a2b3f18", "ParallelCancel", """{ "rule": "all" }""")));
        var request = await fixture.InsertRequestAsync(2000m, 1);
        var instanceId = await fixture.StartAsync("ParallelCancel", request, release, model);

        // The block, legalCheck, financeUpdate, archive1 and legalDone: legal has ended, finance and archive are live.
        await RunItemsAsync(5);
        var legal = await PathIdAsync(instanceId, "legal");
        Assert.Equal(ProcessStarts.Completed, (await PathRowAsync(legal)).State);

        var result = await fixture.CancelAsync("ParallelCancel", instanceId, model, CancellationToken);

        Assert.Equal(ProcessCancelOutcome.Cancelled, result.Outcome);
        Assert.Equal(ProcessStarts.Cancelled, (await fixture.InstanceAsync(instanceId)).State);
        foreach (var branch in new[] { "finance", "archive" })
        {
            var path = await PathIdAsync(instanceId, branch);
            Assert.Equal((ProcessStarts.Cancelled, true), await CancelledRowAsync(path));
            Assert.Equal(["""{"block": "reviews", "state": "cancelled"}"""], await CancelRowsAsync(instanceId, path));
        }

        Assert.Equal((ProcessStarts.Completed, true), await CancelledRowAsync(legal));
        Assert.Empty(await CancelRowsAsync(instanceId, legal));
    }

    [Fact]
    public async Task An_operators_cancel_deletes_the_steps_queued_for_the_paths_so_none_runs_after_it()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-cancel-items.json", Three("4a8e2c10-7b3d-4f59-9e61-0c5d8a2b3f19", "ParallelCancelItems", """{ "rule": "all" }""")));
        var request = await fixture.InsertRequestAsync(2000m, 1);
        var instanceId = await fixture.StartAsync("ParallelCancelItems", request, release, model);

        // The block, then the two steps of the first branches: the other paths still have an item queued.
        await RunItemsAsync(3);
        Assert.True(await fixture.CountAsync(
            "SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id AND path_id IS NOT NULL", ("id", instanceId)) > 0);

        var result = await fixture.CancelAsync("ParallelCancelItems", instanceId, model, CancellationToken);

        Assert.Equal(ProcessCancelOutcome.Cancelled, result.Outcome);
        Assert.Equal(ProcessStarts.Cancelled, (await fixture.InstanceAsync(instanceId)).State);
        Assert.Equal(0L, await CountItemsAsync(instanceId));
        var states = await PathStatesAsync(instanceId);
        var revisions = new List<long>();
        foreach (var branch in new[] { "legal", "finance", "archive" })
        {
            revisions.Add((await PathRowAsync(await PathIdAsync(instanceId, branch))).Revision);
        }

        Assert.False(await fixture.RunNextAsync(CancellationToken));

        Assert.Equal(states, await PathStatesAsync(instanceId));
        var after = new List<long>();
        foreach (var branch in new[] { "legal", "finance", "archive" })
        {
            after.Add((await PathRowAsync(await PathIdAsync(instanceId, branch))).Revision);
        }

        Assert.Equal(revisions, after);
    }

    [Fact]
    public async Task An_operators_cancel_cancels_the_open_task_and_pending_call_of_a_path_and_audits_them()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-cancel-seeded.json", Three("4a8e2c10-7b3d-4f59-9e61-0c5d8a2b3f1a", "ParallelCancelSeeded", """{ "rule": "all" }""")));
        var request = await fixture.InsertRequestAsync(2000m, 1);
        var instanceId = await fixture.StartAsync("ParallelCancelSeeded", request, release, model);
        await RunItemsAsync(1);
        var (task, call) = await SeedAsync(instanceId, await PathIdAsync(instanceId, "archive"), release, model);

        var result = await fixture.CancelAsync("ParallelCancelSeeded", instanceId, model, CancellationToken);

        Assert.Equal(ProcessCancelOutcome.Cancelled, result.Outcome);
        Assert.Equal(ProcessTasks.Cancelled, await fixture.ScalarAsync("SELECT state FROM axis.process_tasks WHERE id = @id", ("id", task)));
        Assert.Equal(ConnectorCalls.Cancelled, await fixture.ScalarAsync("SELECT state FROM axis.connector_calls WHERE id = @id", ("id", call)));
        const string audit = "SELECT details->'{0}'->>0 FROM axis.audit_records WHERE process_instance_id = @id AND action = @action";
        Assert.Equal(
            task.ToString(),
            await fixture.ScalarAsync(audit.Replace("{0}", "taskIds", StringComparison.Ordinal), ("id", instanceId), ("action", AuditActions.ProcessCancelled)));
        Assert.Equal(
            call.ToString(),
            await fixture.ScalarAsync(audit.Replace("{0}", "operationIds", StringComparison.Ordinal), ("id", instanceId), ("action", AuditActions.ProcessCancelled)));
    }

    [Fact]
    public async Task An_operators_cancel_is_refused_while_a_call_of_a_path_is_in_flight_and_changes_nothing()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-cancel-flight.json", Three("4a8e2c10-7b3d-4f59-9e61-0c5d8a2b3f1b", "ParallelCancelFlight", """{ "rule": "all" }""")));
        var request = await fixture.InsertRequestAsync(2000m, 1);
        var instanceId = await fixture.StartAsync("ParallelCancelFlight", request, release, model);
        await RunItemsAsync(1);
        var (_, call) = await SeedAsync(instanceId, await PathIdAsync(instanceId, "archive"), release, model);
        await using (var command = fixture.DataSource.CreateCommand("UPDATE axis.connector_calls SET state = @state WHERE id = @id"))
        {
            command.Parameters.AddWithValue("state", ConnectorCalls.Unknown);
            command.Parameters.AddWithValue("id", call);
            await command.ExecuteNonQueryAsync(CancellationToken);
        }

        var result = await fixture.CancelAsync("ParallelCancelFlight", instanceId, model, CancellationToken);

        Assert.Equal(ProcessCancelOutcome.CallInFlight, result.Outcome);
        Assert.Equal(call, result.CallId);
        Assert.Equal(ProcessStarts.Waiting, (await fixture.InstanceAsync(instanceId)).State);
        Assert.Equal(await PathCountAsync(instanceId), await PathCountAsync(instanceId, ProcessStarts.Running));

        // The instance stays live, so its queued items would be claimed by the next test of the shared database.
        await using var clean = fixture.DataSource.CreateCommand("DELETE FROM axis.process_work_items WHERE process_instance_id = @id");
        clean.Parameters.AddWithValue("id", instanceId);
        await clean.ExecuteNonQueryAsync(CancellationToken);
    }

    private async Task RunItemsAsync(int count)
    {
        for (var item = 0; item < count; item++)
        {
            Assert.True(await fixture.RunNextAsync(CancellationToken));
        }
    }

    /// <summary>Inserts an <c>open</c> task and a <c>pending</c> connector call on a path, which no step on a path creates yet.</summary>
    private async Task<(Guid Task, Guid Call)> SeedAsync(Guid instanceId, Guid pathId, Guid release, ApplicationModel model)
    {
        Assert.True(model.TryGetForm("RequestReview", out var form));
        await using var connection = await fixture.DataSource.OpenConnectionAsync(CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);
        Guid process;
        Guid application;
        Guid entity;
        Guid subject;
        await using (var read = new NpgsqlCommand("SELECT process_id, application_id, subject_entity_id, subject_id FROM axis.process_instances WHERE id = @id", connection, transaction))
        {
            read.Parameters.AddWithValue("id", instanceId);
            await using var reader = await read.ExecuteReaderAsync(CancellationToken);
            Assert.True(await reader.ReadAsync(CancellationToken));
            (process, application, entity, subject) = (reader.GetGuid(0), reader.GetGuid(1), reader.GetGuid(2), reader.GetGuid(3));
        }

        var task = new NewTask(Guid.NewGuid(), instanceId, process, release, application, "archive1", entity, subject, ProcessTasks.UserAssignee, "carl", form.Id, null);
        await ProcessTasks.InsertAsync(transaction, task, CancellationToken);
        var call = new NewConnectorCall(Guid.NewGuid(), instanceId, "archive1", 1, release, "Archive", "store", new JsonObject());
        await ConnectorCalls.InsertAsync(transaction, call, CancellationToken);
        foreach (var table in new[] { "axis.process_tasks", "axis.connector_calls" })
        {
            await using var attach = new NpgsqlCommand($"UPDATE {table} SET path_id = @path WHERE id = @id", connection, transaction);
            attach.Parameters.AddWithValue("path", pathId);
            attach.Parameters.AddWithValue("id", table == "axis.process_tasks" ? task.Id : call.Id);
            await attach.ExecuteNonQueryAsync(CancellationToken);
        }

        await transaction.CommitAsync(CancellationToken);
        return (task.Id, call.Id);
    }

    /// <summary>The state of a path and whether its end time is set.</summary>
    private async Task<(string State, bool Ended)> CancelledRowAsync(Guid path)
    {
        await using var command = fixture.DataSource.CreateCommand("SELECT state, ended_at IS NOT NULL FROM axis.process_paths WHERE id = @id");
        command.Parameters.AddWithValue("id", path);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        Assert.True(await reader.ReadAsync(CancellationToken));
        return (reader.GetString(0), reader.GetBoolean(1));
    }

    /// <summary>The outputs of a path's history rows that say it was cancelled.</summary>
    private async Task<IReadOnlyList<string>> CancelRowsAsync(Guid instanceId, Guid path)
    {
        await using var command = fixture.DataSource.CreateCommand(
            "SELECT output::text FROM axis.process_step_history WHERE process_instance_id = @id AND path_id = @path AND output->>'state' = 'cancelled'");
        command.Parameters.AddWithValue("id", instanceId);
        command.Parameters.AddWithValue("path", path);
        return await ReadStringsAsync(command);
    }

    private async Task<(string State, string Step, bool Ended)> StateStepEndedAsync(Guid instanceId)
    {
        var instance = await fixture.InstanceAsync(instanceId);
        return (instance.State, instance.Step, instance.Ended);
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
