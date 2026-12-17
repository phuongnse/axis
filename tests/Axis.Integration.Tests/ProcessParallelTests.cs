using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Configuration.Tests;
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

    /// <summary>
    /// The block <c>reviews</c> with the branches <c>fix</c>, listed first, and <c>legal</c>. The step <c>fixUpdate</c> of <c>fix</c> refuses its write
    /// with the problem <c>record</c>, and <paramref name="branchOnError"/> and <paramref name="blockOnError"/> are the entries of its optional
    /// <c>onError</c> list on <c>fixUpdate</c> and on the block. The block goes on to <c>done</c>. The ends <c>fixNoted</c> and <c>handled</c> exist only
    /// when an entry goes to them, since the compiler refuses a step that nothing reaches.
    /// </summary>
    private static string BranchRefused(string id, string name, string? branchOnError, string? blockOnError) =>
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
              {{(blockOnError is null ? "" : $"\"onError\": [{blockOnError}],")}}
              "completion": { "rule": "all" },
              "branches": [
                {
                  "name": "fix",
                  "start": "fixUpdate",
                  "steps": [
                    {
                      "name": "fixUpdate",
                      "type": "operation",
                      "operation": "updateRecord",
                      "set": { "amount": "-1", "status": "'submitted'" },
                      {{(branchOnError is null ? "" : $"\"onError\": [{branchOnError}],")}}
                      "next": "fixDone"
                    },
                    { "name": "fixDone", "type": "end" }{{(branchOnError is null ? "" : ", { \"name\": \"fixNoted\", \"type\": \"end\" }")}}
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
            { "name": "done", "type": "end" }{{(blockOnError is null ? "" : ", { \"name\": \"handled\", \"type\": \"end\" }")}}
          ]
        }
        """;

    /// <summary>The block <c>reviews</c> with a branch that holds a nested <c>parallel</c> step, which a path does not run yet.</summary>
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
                      "type": "parallel",
                      "next": "manualDone",
                      "branches": [
                        {
                          "name": "inner",
                          "start": "innerDone",
                          "steps": [{ "name": "innerDone", "type": "end" }]
                        }
                      ]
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

    /// <summary>
    /// The block <c>reviews</c> under <paramref name="completion"/> with two branches that each hold a task for one person and a
    /// deadline: <c>legal</c> for <c>maria</c> and <c>finance</c> for <c>carl</c>. Each task has the outcome <c>approve</c> and ends its branch.
    /// </summary>
    private static string TwoTasks(string id, string name, string completion) =>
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
                  "start": "legalReview",
                  "steps": [
                    {
                      "name": "legalReview",
                      "type": "task",
                      "label": { "textKey": "request.approve" },
                      "assignee": { "user": "'maria'" },
                      "form": "RequestReview",
                      "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "legalDone" }],
                      "deadline": { "after": "P1D", "next": "legalLate" }
                    },
                    { "name": "legalDone", "type": "end" },
                    { "name": "legalLate", "type": "end" }
                  ]
                },
                {
                  "name": "finance",
                  "start": "financeReview",
                  "steps": [
                    {
                      "name": "financeReview",
                      "type": "task",
                      "label": { "textKey": "request.approve" },
                      "assignee": { "user": "'carl'" },
                      "form": "RequestReview",
                      "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "financeDone" }],
                      "deadline": { "after": "P1D", "next": "financeLate" }
                    },
                    { "name": "financeDone", "type": "end" },
                    { "name": "financeLate", "type": "end" }
                  ]
                }
              ]
            },
            { "name": "done", "type": "end" }
          ]
        }
        """;

    /// <summary>
    /// The block <c>reviews</c> under <paramref name="completion"/> with the branch <c>fulfilment</c>, whose <c>fulfil</c> step starts the
    /// process <paramref name="child"/> for the same record, and <paramref name="sibling"/>, a second branch.
    /// </summary>
    private static string SubProcessAnd(string id, string name, string child, string completion, string sibling) =>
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
                  "name": "fulfilment",
                  "start": "fulfil",
                  "steps": [
                    { "name": "fulfil", "type": "subProcess", "process": "{{child}}", "next": "fulfilDone" },
                    { "name": "fulfilDone", "type": "end" }
                  ]
                },
                {{sibling}}
              ]
            },
            { "name": "done", "type": "end" }
          ]
        }
        """;

    /// <summary>A branch <c>legal</c> with a task for <c>maria</c> that has a deadline, and the end steps that follow it.</summary>
    private const string LegalTaskBranch = """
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
              "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "legalDone" }],
              "deadline": { "after": "P1D", "next": "legalLate" }
            },
            { "name": "legalDone", "type": "end" },
            { "name": "legalLate", "type": "end" }
          ]
        }
        """;

    /// <summary>A branch <c>quick</c> that decides and ends at once.</summary>
    private const string QuickBranch = """
        {
          "name": "quick",
          "start": "quickCheck",
          "steps": [
            {
              "name": "quickCheck",
              "type": "decision",
              "branches": [{ "name": "large", "when": "amount > 0", "next": "quickDone" }],
              "otherwise": "quickDone"
            },
            { "name": "quickDone", "type": "end" }
          ]
        }
        """;

    /// <summary>A process on Request named <paramref name="name"/> that decides and ends.</summary>
    private static string DecisionChild(string id, string name) =>
        $$"""
        {
          "id": "{{id}}",
          "kind": "process",
          "title": { "textKey": "processes.submit.title" },
          "name": "{{name}}",
          "formatVersion": 1,
          "entity": "Request",
          "start": "check",
          "steps": [
            {
              "name": "check",
              "type": "decision",
              "branches": [{ "name": "large", "when": "amount > 0", "next": "done" }],
              "otherwise": "done"
            },
            { "name": "done", "type": "end" }
          ]
        }
        """;

    /// <summary>A process on Request named <paramref name="name"/> whose task step <c>approve</c> waits for <c>maria</c>.</summary>
    private static string TaskChild(string id, string name) =>
        $$"""
        {
          "id": "{{id}}",
          "kind": "process",
          "title": { "textKey": "processes.approve.title" },
          "name": "{{name}}",
          "formatVersion": 1,
          "entity": "Request",
          "start": "approve",
          "steps": [
            {
              "name": "approve",
              "type": "task",
              "label": { "textKey": "request.approve" },
              "assignee": { "user": "'maria'" },
              "form": "RequestReview",
              "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "done" }]
            },
            { "name": "done", "type": "end" }
          ]
        }
        """;

    /// <summary>The block <c>reviews</c> with a branch that holds a nested <c>parallel</c> step, which a path does not run yet, and a <c>legal</c> branch.</summary>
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
                      "type": "parallel",
                      "next": "manualDone",
                      "branches": [
                        {
                          "name": "inner",
                          "start": "innerDone",
                          "steps": [{ "name": "innerDone", "type": "end" }]
                        }
                      ]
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

    private const string WaitTimer = """{ "name": "waitStep", "type": "timer", "wait": "PT1H", "next": "waitDone" }""";

    private const string WaitNoted =
        """
        {
          "name": "waitStep",
          "type": "waitEvent",
          "label": { "textKey": "request.await" },
          "event": "RequestNoted",
          "when": "ratio > 1",
          "timeout": { "after": "PT1H", "next": "waitLate" },
          "next": "waitDone"
        }
        """;

    /// <summary>
    /// The block <c>reviews</c> under <c>all</c> with a branch <c>wait</c>, which holds <paramref name="waitStep"/> named <c>waitStep</c> and the
    /// end <c>waitDone</c>, and the end <c>waitLate</c> when the step names it, and a branch <c>legal</c>, which holds a task for <c>maria</c> with no deadline.
    /// </summary>
    private static string WaitAndTask(string id, string name, string waitStep) =>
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
                  "name": "wait",
                  "start": "waitStep",
                  "steps": [
                    {{waitStep}},
                    { "name": "waitDone", "type": "end" }{{(waitStep.Contains("waitLate", StringComparison.Ordinal) ? ", { \"name\": \"waitLate\", \"type\": \"end\" }" : string.Empty)}}
                  ]
                },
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
    public async Task A_nested_block_inside_a_branch_fails_the_path_and_the_instance_with_a_fixed_text()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(("processes/parallel-nested.json", Manual));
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
        Assert.Equal("The engine does not run the step 'manualReview' of type 'ParallelStepModel' on a path yet.", row.Error);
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
    public async Task A_timer_on_a_branch_resumes_only_its_path_while_the_task_of_the_other_branch_stays_open()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-wait-timer.json", WaitAndTask("8f3d0b52-6e19-4c47-b2a8-3c9e5d7f1a01", "ParallelWaitTimer", WaitTimer)));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelWaitTimer", request, release, model);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var wait = await PathIdAsync(instanceId, "wait");
        var legal = await PathIdAsync(instanceId, "legal");
        var legalTask = await TaskOnPathAsync(legal);
        Assert.Equal((ProcessStarts.Waiting, 2L), await PathStateAndRevisionAsync(wait));
        Assert.Equal(
            (wait, 2L),
            await TimerItemAsync(instanceId));

        await MakeTimerDueAsync(instanceId);
        Assert.True(await fixture.RunNextAsync(CancellationToken));

        Assert.Equal((ProcessStarts.Running, 3L), await PathStateAndRevisionAsync(wait));
        Assert.Equal("waitDone", await StepOfPathAsync(wait));
        var row = Assert.Single(await PathOutputsAsync(wait, "waitStep", 2));
        Assert.Equal("waitDone", JsonNode.Parse(row)!["next"]!.GetValue<string>());
        Assert.Equal(1L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id AND kind = @kind AND path_id = @path",
            ("id", instanceId),
            ("kind", ProcessStarts.StepWorkItemKind),
            ("path", wait)));
        Assert.Equal((ProcessStarts.Waiting, 2L), await PathStateAndRevisionAsync(legal));
        Assert.Equal(ProcessTasks.Open, await TaskStateAsync(legalTask));
        Assert.Equal((ProcessStarts.Waiting, "reviews"), await StateAndStepAsync(instanceId));

        await fixture.RunUntilIdleAsync(CancellationToken);
        Assert.Equal((ProcessStarts.Completed, 4L), await PathStateAndRevisionAsync(wait));
        Assert.Equal(ProcessTasks.Open, await TaskStateAsync(legalTask));
        Assert.Equal((ProcessStarts.Waiting, "reviews"), await StateAndStepAsync(instanceId));

        var answered = await fixture.AnswerAndCommitAsync(model, release, legalTask, "maria", "approve", CancellationToken);
        Assert.Equal(TaskCompletionOutcome.Completed, answered.Outcome);
        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, 4L, "done", true), await fixture.InstanceAsync(instanceId));
    }

    [Fact]
    public async Task An_event_that_a_branch_waits_for_resumes_only_that_path_on_the_entrys_next()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-wait-event.json", WaitAndTask("8f3d0b52-6e19-4c47-b2a8-3c9e5d7f1a02", "ParallelWaitEvent", WaitNoted)));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelWaitEvent", request, release, model);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var wait = await PathIdAsync(instanceId, "wait");
        var legal = await PathIdAsync(instanceId, "legal");
        Assert.Equal((ProcessStarts.Waiting, 2L), await PathStateAndRevisionAsync(wait));
        Assert.Equal((wait, 2L), await TimerItemAsync(instanceId));

        // An occurrence whose when is false wakes no path.
        await RaiseAndDeliverAsync(request, instanceId, release, model, """{"title":"x","ratio":0}""");
        Assert.Equal((ProcessStarts.Waiting, 2L), await PathStateAndRevisionAsync(wait));
        Assert.Equal(0L, await MatchCountAsync(instanceId));

        var eventId = await RaiseAndDeliverAsync(request, instanceId, release, model, """{"title":"x","ratio":2}""");

        Assert.Equal((ProcessStarts.Running, 3L), await PathStateAndRevisionAsync(wait));
        Assert.Equal("waitDone", await StepOfPathAsync(wait));
        var output = JsonNode.Parse(Assert.Single(await PathOutputsAsync(wait, "waitStep", 2)))!;
        Assert.Equal(
            ("waitDone", "RequestNoted", eventId),
            (output["next"]!.GetValue<string>(), output["event"]!.GetValue<string>(), output["eventId"]!.GetValue<Guid>()));
        Assert.Equal(1L, await MatchCountAsync(instanceId));
        Assert.Equal(1L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action AND details->>'step' = 'waitStep' AND details->>'next' = 'waitDone'",
            ("id", instanceId),
            ("action", AuditActions.ProcessStepCompleted)));
        Assert.Equal(1L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id AND kind = @kind AND path_id = @path",
            ("id", instanceId),
            ("kind", ProcessStarts.StepWorkItemKind),
            ("path", wait)));
        Assert.Equal((ProcessStarts.Waiting, 2L), await PathStateAndRevisionAsync(legal));
        Assert.Equal(ProcessTasks.Open, await TaskStateAsync(await TaskOnPathAsync(legal)));
        Assert.Equal((ProcessStarts.Waiting, "reviews"), await StateAndStepAsync(instanceId));
    }

    [Fact]
    public async Task A_timeout_on_a_branch_resumes_the_path_on_the_timeouts_next_and_a_later_event_changes_nothing()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-wait-timeout.json", WaitAndTask("8f3d0b52-6e19-4c47-b2a8-3c9e5d7f1a03", "ParallelWaitTimeout", WaitNoted)));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelWaitTimeout", request, release, model);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var wait = await PathIdAsync(instanceId, "wait");

        await MakeTimerDueAsync(instanceId);
        Assert.True(await fixture.RunNextAsync(CancellationToken));

        Assert.Equal((ProcessStarts.Running, 3L), await PathStateAndRevisionAsync(wait));
        Assert.Equal("waitLate", await StepOfPathAsync(wait));
        var output = JsonNode.Parse(Assert.Single(await PathOutputsAsync(wait, "waitStep", 2)))!;
        Assert.Equal("""{"next":"waitLate","timeout":true}""", output.ToJsonString());

        await fixture.RunUntilIdleAsync(CancellationToken);
        var path = await PathStateAndRevisionAsync(wait);
        Assert.Equal((ProcessStarts.Completed, 4L), path);
        var history = await fixture.HistoryAsync(instanceId);

        await RaiseAndDeliverAsync(request, instanceId, release, model, """{"title":"x","ratio":2}""");

        Assert.Equal(path, await PathStateAndRevisionAsync(wait));
        Assert.Equal(0L, await MatchCountAsync(instanceId));
        Assert.Equal(history.Count, (await fixture.HistoryAsync(instanceId)).Count);
        Assert.Equal((ProcessStarts.Waiting, "reviews"), await StateAndStepAsync(instanceId));
    }

    [Fact]
    public async Task A_timer_resume_that_throws_fails_its_path_cancels_the_sibling_and_fails_the_instance()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-wait-failure.json", WaitAndTask("8f3d0b52-6e19-4c47-b2a8-3c9e5d7f1a04", "ParallelWaitFailure", WaitTimer)));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelWaitFailure", request, release, model);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var wait = await PathIdAsync(instanceId, "wait");
        var legal = await PathIdAsync(instanceId, "legal");
        var legalTask = await TaskOnPathAsync(legal);
        await MakeTimerDueAsync(instanceId);

        // The resume writes the path's history row. The failure's own row has an error, so it still goes in.
        await fixture.ScalarAsync(
            $$"""
            CREATE FUNCTION axis.test_injected_path_timer_failure() RETURNS trigger LANGUAGE plpgsql AS $body$
            BEGIN
                IF NEW.path_id = '{{wait}}' AND NEW.error IS NULL THEN
                    RAISE EXCEPTION 'injected path history failure';
                END IF;
                RETURN NEW;
            END
            $body$;
            CREATE TRIGGER test_injected_path_timer_failure BEFORE INSERT ON axis.process_step_history
                FOR EACH ROW EXECUTE FUNCTION axis.test_injected_path_timer_failure();
            """);
        try
        {
            await fixture.RunUntilIdleAsync(CancellationToken);
        }
        finally
        {
            await fixture.ScalarAsync(
                """
                DROP TRIGGER test_injected_path_timer_failure ON axis.process_step_history;
                DROP FUNCTION axis.test_injected_path_timer_failure();
                """);
        }

        Assert.Equal(ProcessStarts.Failed, (await PathRowAsync(wait)).State);
        Assert.Equal("waitStep", await StepOfPathAsync(wait));
        Assert.Equal(ProcessStarts.Cancelled, (await PathRowAsync(legal)).State);
        Assert.Equal(ProcessTasks.Closed, await TaskStateAsync(legalTask));
        var instance = await fixture.InstanceAsync(instanceId);
        Assert.Equal((ProcessStarts.Failed, "reviews", true), (instance.State, instance.Step, instance.Ended));
        Assert.Equal(1L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.process_step_history WHERE process_instance_id = @id AND path_id = @path AND error IS NOT NULL",
            ("id", instanceId),
            ("path", wait)));
        Assert.Equal(1L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
            ("id", instanceId),
            ("action", AuditActions.ProcessFailed)));
        Assert.Equal(0L, await fixture.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id", ("id", instanceId)));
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
        Assert.Equal(
            "The engine does not run the step 'manualReview' of type 'ParallelStepModel' on a path yet.",
            (await fixture.HistoryAsync(instanceId)).Single(history => history.Error is not null).Error);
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
    public async Task A_branch_step_with_its_own_entry_takes_it_and_its_path_goes_on_while_the_sibling_runs()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            (
                "processes/parallel-refused-own.json",
                BranchRefused("5b9d2e70-4c1a-4f38-8e6d-1a7c3b0f9d21", "ParallelRefusedOwn", """{ "error": "record", "next": "fixNoted" }""", null)));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelRefusedOwn", request, release, model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(("completed", "done"), await StateAndStepAsync(instanceId));
        Assert.Equal(ProcessStarts.Completed, await fixture.ScalarAsync("SELECT state FROM axis.process_paths WHERE id = @id", ("id", await PathIdAsync(instanceId, "fix"))));
        Assert.Equal(ProcessStarts.Completed, await fixture.ScalarAsync("SELECT state FROM axis.process_paths WHERE id = @id", ("id", await PathIdAsync(instanceId, "legal"))));
        var row = Assert.Single(await fixture.HistoryAsync(instanceId), history => history.Step == "fixUpdate");
        Assert.Equal("The record update was rejected: /values/amount: request.amountNegative", row.Error);
        JsonAssert.Equal(new JsonObject { ["code"] = "writeRefused", ["values"] = new JsonObject() }, JsonNode.Parse(row.Problem!));
        JsonAssert.Equal(new JsonObject { ["error"] = "record", ["next"] = "fixNoted" }, JsonNode.Parse(row.Output!));
        Assert.Contains(await fixture.HistoryAsync(instanceId), history => history.Step == "fixNoted");
        Assert.DoesNotContain(await fixture.HistoryAsync(instanceId), history => history.Step == "fixDone");
        Assert.Equal(1L, await ActionCountAsync(instanceId, AuditActions.ProcessErrorPathTaken));
        JsonAssert.Equal(
            new JsonObject { ["step"] = "fixUpdate", ["error"] = "record", ["next"] = "fixNoted" },
            JsonNode.Parse((string)(await fixture.ScalarAsync(
                "SELECT details::text FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
                ("id", instanceId),
                ("action", AuditActions.ProcessErrorPathTaken)))!));
        Assert.Equal(0L, await ActionCountAsync(instanceId, AuditActions.ProcessFailed));
        Assert.Equal(1L, (await fixture.RequestAsync(request)).Version);
    }

    [Fact]
    public async Task A_refused_branch_step_with_no_entry_fails_its_path_and_the_block_takes_its_own_entry()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            (
                "processes/parallel-refused-block.json",
                BranchRefused("0c4f8a63-7e2d-4b19-9a5c-6d1e3f7b2a84", "ParallelRefusedBlock", null, """{ "error": "record", "next": "handled" }""")));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelRefusedBlock", request, release, model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(("completed", "handled"), await StateAndStepAsync(instanceId));
        Assert.Equal(ProcessStarts.Failed, await fixture.ScalarAsync("SELECT state FROM axis.process_paths WHERE id = @id", ("id", await PathIdAsync(instanceId, "fix"))));
        var legal = await PathIdAsync(instanceId, "legal");
        Assert.Equal((ProcessStarts.Cancelled, true), await CancelledRowAsync(legal));
        Assert.Equal(["""{"block": "reviews", "state": "cancelled"}"""], await CancelRowsAsync(instanceId, legal));
        var row = Assert.Single(await fixture.HistoryAsync(instanceId), history => history.Step == "reviews" && history.Revision == 2);
        Assert.Equal("The record update was rejected: /values/amount: request.amountNegative", row.Error);
        JsonAssert.Equal(new JsonObject { ["code"] = "writeRefused", ["values"] = new JsonObject() }, JsonNode.Parse(row.Problem!));
        JsonAssert.Equal(new JsonObject { ["error"] = "record", ["next"] = "handled" }, JsonNode.Parse(row.Output!));
        Assert.Equal(1L, await ActionCountAsync(instanceId, AuditActions.ProcessErrorPathTaken));
        JsonAssert.Equal(
            new JsonObject { ["step"] = "reviews", ["error"] = "record", ["next"] = "handled" },
            JsonNode.Parse((string)(await fixture.ScalarAsync(
                "SELECT details::text FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
                ("id", instanceId),
                ("action", AuditActions.ProcessErrorPathTaken)))!));
        Assert.Equal(0L, await ActionCountAsync(instanceId, AuditActions.ProcessFailed));
        Assert.Equal(0L, await CountItemsAsync(instanceId));
        Assert.Equal(1L, (await fixture.RequestAsync(request)).Version);
    }

    [Fact]
    public async Task A_refused_branch_step_with_no_entry_on_the_step_or_the_block_fails_the_instance()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            (
                "processes/parallel-refused-none.json",
                BranchRefused("9e3a6c15-2d8b-4f70-b4a1-5c0d7e1f8b36", "ParallelRefusedNone", null, null)));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelRefusedNone", request, release, model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(ProcessStarts.Failed, (await fixture.InstanceAsync(instanceId)).State);
        Assert.Equal(ProcessStarts.Failed, await fixture.ScalarAsync("SELECT state FROM axis.process_paths WHERE id = @id", ("id", await PathIdAsync(instanceId, "fix"))));
        Assert.Equal((ProcessStarts.Cancelled, true), await CancelledRowAsync(await PathIdAsync(instanceId, "legal")));
        Assert.Equal(1L, await ActionCountAsync(instanceId, AuditActions.ProcessFailed));
        Assert.Equal(0L, await ActionCountAsync(instanceId, AuditActions.ProcessErrorPathTaken));
        Assert.DoesNotContain(await fixture.HistoryAsync(instanceId), history => history.Step == "reviews" && history.Revision > 1);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_task_on_each_of_two_branches_resumes_its_own_path_in_either_order(bool legalFirst)
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            (
                "processes/parallel-two-tasks.json",
                TwoTasks(
                    legalFirst ? "7e2c9a41-5d08-4b36-a1f7-2b8d4c6e9f01" : "7e2c9a41-5d08-4b36-a1f7-2b8d4c6e9f02",
                    legalFirst ? "ParallelTwoTasksLegalFirst" : "ParallelTwoTasksFinanceFirst",
                    """{ "rule": "all" }""")));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync(legalFirst ? "ParallelTwoTasksLegalFirst" : "ParallelTwoTasksFinanceFirst", request, release, model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        var legal = await PathIdAsync(instanceId, "legal");
        var finance = await PathIdAsync(instanceId, "finance");
        var legalTask = await TaskOnPathAsync(legal);
        var financeTask = await TaskOnPathAsync(finance);
        Assert.Equal([ProcessTasks.Open, ProcessTasks.Open], (await fixture.TasksAsync(instanceId)).Select(task => task.State));
        foreach (var path in new[] { legal, finance })
        {
            Assert.Equal((ProcessStarts.Waiting, 2L), await PathStateAndRevisionAsync(path));
        }

        Assert.Equal(ProcessStarts.Waiting, (await fixture.InstanceAsync(instanceId)).State);

        // A user who is not the assignee is denied, and the path keeps waiting.
        var denied = await fixture.AnswerAndCommitAsync(model, release, legalTask, "carl", "approve", CancellationToken);
        Assert.Equal(TaskCompletionOutcome.Denied, denied.Outcome);
        Assert.Equal((ProcessStarts.Waiting, 2L), await PathStateAndRevisionAsync(legal));
        Assert.Equal(ProcessTasks.Open, await TaskStateAsync(legalTask));

        var (first, firstTask, firstUser, second, secondTask, secondUser) = legalFirst
            ? (legal, legalTask, "maria", finance, financeTask, "carl")
            : (finance, financeTask, "carl", legal, legalTask, "maria");
        var firstStep = legalFirst ? "legalReview" : "financeReview";
        var firstEnd = legalFirst ? "legalDone" : "financeDone";

        var answered = await fixture.AnswerAndCommitAsync(model, release, firstTask, firstUser, "approve", CancellationToken);

        Assert.Equal(TaskCompletionOutcome.Completed, answered.Outcome);
        Assert.Equal((ProcessStarts.Running, 3L), await PathStateAndRevisionAsync(first));
        Assert.Equal(firstEnd, await fixture.ScalarAsync("SELECT step FROM axis.process_paths WHERE id = @id", ("id", first)));
        Assert.Equal((ProcessStarts.Waiting, 2L), await PathStateAndRevisionAsync(second));
        var instance = await fixture.InstanceAsync(instanceId);
        Assert.Equal((ProcessStarts.Waiting, "reviews"), (instance.State, instance.Step));
        Assert.Equal(firstUser, await fixture.ScalarAsync("SELECT accountable_user FROM axis.process_instances WHERE id = @id", ("id", instanceId)));
        Assert.Equal(firstTask, await fixture.ScalarAsync("SELECT decision_task FROM axis.process_instances WHERE id = @id", ("id", instanceId)));

        // The task's history row and the path's next step item name the path, and the row is at the path's revision.
        var answerRow = Assert.Single(await PathHistoryAsync(first, firstStep));
        Assert.Equal((2L, "approve"), answerRow);
        Assert.Equal(1L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id AND kind = @kind AND path_id = @path",
            ("id", instanceId),
            ("kind", ProcessStarts.StepWorkItemKind),
            ("path", first)));
        Assert.Equal(0L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id AND kind = @kind AND path_id IS NULL",
            ("id", instanceId),
            ("kind", ProcessStarts.StepWorkItemKind)));

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(ProcessStarts.Completed, (await PathRowAsync(first)).State);
        Assert.Equal((ProcessStarts.Waiting, 2L), await PathStateAndRevisionAsync(second));
        Assert.Equal((ProcessStarts.Waiting, "reviews"), await StateAndStepAsync(instanceId));

        await fixture.AnswerAndCommitAsync(model, release, secondTask, secondUser, "approve", CancellationToken);
        Assert.Equal((ProcessStarts.Running, 3L), await PathStateAndRevisionAsync(second));
        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal(2L, await PathCountAsync(instanceId, ProcessStarts.Completed));
        Assert.Equal(0L, await fixture.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id AND task_id IS NOT NULL", ("id", instanceId)));
    }

    [Fact]
    public async Task A_deadline_that_runs_while_a_completion_holds_the_task_lock_moves_the_path_once()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-task-race.json", TwoTasks("7e2c9a41-5d08-4b36-a1f7-2b8d4c6e9f03", "ParallelTaskRace", """{ "rule": "all" }""")));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelTaskRace", request, release, model);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var legal = await PathIdAsync(instanceId, "legal");
        var legalTask = await TaskOnPathAsync(legal);
        await using (var due = fixture.DataSource.CreateCommand("UPDATE axis.process_work_items SET due_at = now() - interval '1 minute' WHERE task_id = @task"))
        {
            due.Parameters.AddWithValue("task", legalTask);
            Assert.Equal(1, await due.ExecuteNonQueryAsync(CancellationToken));
        }

        await using var holder = await fixture.DataSource.OpenConnectionAsync(CancellationToken);
        await using var transaction = await holder.BeginTransactionAsync(CancellationToken);
        Assert.NotNull(await TaskQueries.LockAsync(transaction, legalTask, CancellationToken));

        // The deadline handler claims its item and waits for the task lock, which the completion holds.
        var run = Task.Run(() => fixture.RunNextAsync(CancellationToken), CancellationToken);
        await fixture.WaitUntilBlockedOnLockAsync(run);
        Assert.False(run.IsCompleted);

        var answered = await fixture.AnswerAsync(transaction, model, release, legalTask, "maria", "approve", CancellationToken);
        Assert.Equal(TaskCompletionOutcome.Completed, answered.Outcome);
        await transaction.CommitAsync(CancellationToken);
        Assert.True(await run);

        Assert.Equal(ProcessTasks.Completed, await TaskStateAsync(legalTask));
        Assert.Equal((ProcessStarts.Running, 3L), await PathStateAndRevisionAsync(legal));
        Assert.Equal("legalDone", await fixture.ScalarAsync("SELECT step FROM axis.process_paths WHERE id = @id", ("id", legal)));
        Assert.Equal((2L, "approve"), Assert.Single(await PathHistoryAsync(legal, "legalReview")));
        Assert.Equal(0L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
            ("id", instanceId),
            ("action", AuditActions.TaskExpired)));
        Assert.Equal(0L, await fixture.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE task_id = @task", ("task", legalTask)));
        Assert.Equal(1L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id AND kind = @kind AND path_id = @path",
            ("id", instanceId),
            ("kind", ProcessStarts.StepWorkItemKind),
            ("path", legal)));

        // The path's next step runs, so no due item is left for the tests of the class that count items.
        await fixture.RunUntilIdleAsync(CancellationToken);
        Assert.Equal(ProcessStarts.Completed, (await PathRowAsync(legal)).State);
        Assert.Equal((ProcessStarts.Waiting, "reviews"), await StateAndStepAsync(instanceId));
    }

    [Fact]
    public async Task A_deadline_on_a_branch_resumes_only_that_path_on_the_deadlines_next()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-task-deadline.json", TwoTasks("7e2c9a41-5d08-4b36-a1f7-2b8d4c6e9f04", "ParallelTaskDeadline", """{ "rule": "all" }""")));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelTaskDeadline", request, release, model);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var legal = await PathIdAsync(instanceId, "legal");
        var finance = await PathIdAsync(instanceId, "finance");
        var legalTask = await TaskOnPathAsync(legal);
        var financeTask = await TaskOnPathAsync(finance);
        await using (var due = fixture.DataSource.CreateCommand("UPDATE axis.process_work_items SET due_at = now() - interval '1 minute' WHERE task_id = @task"))
        {
            due.Parameters.AddWithValue("task", legalTask);
            await due.ExecuteNonQueryAsync(CancellationToken);
        }

        Assert.True(await fixture.RunNextAsync(CancellationToken));

        Assert.Equal(ProcessTasks.Expired, await TaskStateAsync(legalTask));
        Assert.Equal(ProcessTasks.Open, await TaskStateAsync(financeTask));
        Assert.Equal((ProcessStarts.Running, 3L), await PathStateAndRevisionAsync(legal));
        Assert.Equal("legalLate", await fixture.ScalarAsync("SELECT step FROM axis.process_paths WHERE id = @id", ("id", legal)));
        Assert.Equal((ProcessStarts.Waiting, 2L), await PathStateAndRevisionAsync(finance));
        Assert.Equal((ProcessStarts.Waiting, "reviews"), await StateAndStepAsync(instanceId));
        Assert.Equal((2L, TaskDeadlineHandler.Decision), Assert.Single(await PathHistoryAsync(legal, "legalReview")));
        Assert.Equal(1L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id AND kind = @kind AND path_id = @path",
            ("id", instanceId),
            ("kind", ProcessStarts.StepWorkItemKind),
            ("path", legal)));

        // The path's next step runs, so no due item is left for the tests of the class that count items.
        await fixture.RunUntilIdleAsync(CancellationToken);
        Assert.Equal(ProcessStarts.Completed, (await PathRowAsync(legal)).State);
        Assert.Equal((ProcessStarts.Waiting, "reviews"), await StateAndStepAsync(instanceId));
        Assert.Equal(ProcessTasks.Open, await TaskStateAsync(financeTask));
    }

    [Fact]
    public async Task A_branch_that_ends_under_any_closes_the_open_task_of_the_other_branch_and_deletes_its_items()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-task-any.json", TwoTasks("7e2c9a41-5d08-4b36-a1f7-2b8d4c6e9f05", "ParallelTaskAny", """{ "rule": "any" }""")));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelTaskAny", request, release, model);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var legal = await PathIdAsync(instanceId, "legal");
        var finance = await PathIdAsync(instanceId, "finance");
        var legalTask = await TaskOnPathAsync(legal);
        var financeTask = await TaskOnPathAsync(finance);
        Assert.Equal(1L, await fixture.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE task_id = @task", ("task", legalTask)));

        await fixture.AnswerAndCommitAsync(model, release, financeTask, "carl", "approve", CancellationToken);
        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal(ProcessStarts.Completed, (await PathRowAsync(finance)).State);
        Assert.Equal((ProcessStarts.Cancelled, true), await CancelledRowAsync(legal));
        Assert.Equal(ProcessTasks.Closed, await TaskStateAsync(legalTask));
        Assert.Equal(0L, await fixture.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE task_id = @task", ("task", legalTask)));

        // The endpoint answers 409 for this outcome.
        var late = await fixture.AnswerAndCommitAsync(model, release, legalTask, "maria", "approve", CancellationToken);
        Assert.Equal(TaskCompletionOutcome.AlreadyCompleted, late.Outcome);
        Assert.Equal(ProcessTasks.Closed, await TaskStateAsync(legalTask));
    }

    [Fact]
    public async Task A_sub_process_on_a_branch_records_its_path_and_its_end_resumes_only_that_path()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-sub-parent.json", SubProcessAnd("8f3d0b52-6e19-4c47-b2a8-3c0e5d7f1a01", "ParallelSubParent", "ParallelSubChild", """{ "rule": "all" }""", LegalTaskBranch)),
            ("processes/parallel-sub-child.json", DecisionChild("8f3d0b52-6e19-4c47-b2a8-3c0e5d7f1a02", "ParallelSubChild")));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelSubParent", request, release, model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        // The child's row holds the path of the step that started it, and the child's end moved that path on.
        var fulfilment = await PathIdAsync(instanceId, "fulfilment");
        var legal = await PathIdAsync(instanceId, "legal");
        var childId = await ChildIdAsync("ParallelSubChild", model);
        Assert.Equal(ProcessStarts.Completed, (await fixture.InstanceAsync(childId)).State);
        Assert.Equal(fulfilment, await fixture.ScalarAsync("SELECT parent_path_id FROM axis.process_instances WHERE id = @id", ("id", childId)));
        Assert.Equal("fulfil", await fixture.ScalarAsync("SELECT parent_step FROM axis.process_instances WHERE id = @id", ("id", childId)));
        Assert.Equal(ProcessStarts.Completed, (await PathRowAsync(fulfilment)).State);
        Assert.Equal(["fulfil", "fulfil", "fulfilDone"], await PathStepsAsync(instanceId, fulfilment));

        // The resume's row carries the path's id, the step's next and the child.
        var resume = await fixture.ScalarAsync(
            "SELECT output::text FROM axis.process_step_history WHERE process_instance_id = @id AND path_id = @path AND step = 'fulfil' AND output->>'next' IS NOT NULL",
            ("id", instanceId),
            ("path", fulfilment));
        var output = JsonNode.Parse((string)resume!)!.AsObject();
        Assert.Equal("fulfilDone", (string?)output["next"]);
        Assert.Equal(childId, (Guid?)output["childInstanceId"]);
        Assert.Equal(0L, await fixture.CountAsync("SELECT count(*) FROM axis.process_step_history WHERE process_instance_id = @id AND step = 'fulfil' AND path_id IS NULL", ("id", instanceId)));

        // The other branch keeps waiting on its task, and the instance on the block.
        Assert.Equal((ProcessStarts.Waiting, 2L), await PathStateAndRevisionAsync(legal));
        Assert.Equal((ProcessStarts.Waiting, "reviews"), await StateAndStepAsync(instanceId));
        var legalTask = await TaskOnPathAsync(legal);
        Assert.Equal(ProcessTasks.Open, await TaskStateAsync(legalTask));

        await fixture.AnswerAndCommitAsync(model, release, legalTask, "maria", "approve", CancellationToken);
        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
    }

    [Fact]
    public async Task Cancelling_the_child_of_a_branch_fails_its_path_closes_the_sibling_task_and_fails_the_instance()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-sub-cancel-parent.json", SubProcessAnd("8f3d0b52-6e19-4c47-b2a8-3c0e5d7f1a03", "ParallelSubCancelParent", "ParallelSubCancelChild", """{ "rule": "all" }""", LegalTaskBranch)),
            ("processes/parallel-sub-cancel-child.json", TaskChild("8f3d0b52-6e19-4c47-b2a8-3c0e5d7f1a04", "ParallelSubCancelChild")));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelSubCancelParent", request, release, model);
        await fixture.RunUntilIdleAsync(CancellationToken);
        var fulfilment = await PathIdAsync(instanceId, "fulfilment");
        var legal = await PathIdAsync(instanceId, "legal");
        var legalTask = await TaskOnPathAsync(legal);
        var childId = await ChildIdAsync("ParallelSubCancelChild", model);
        Assert.Equal(ProcessStarts.Waiting, (await fixture.InstanceAsync(childId)).State);
        Assert.Equal((ProcessStarts.Waiting, 2L), await PathStateAndRevisionAsync(fulfilment));

        var result = await fixture.CancelAsync("ParallelSubCancelChild", childId, model, CancellationToken);

        Assert.Equal(ProcessCancelOutcome.Cancelled, result.Outcome);
        Assert.Equal(ProcessStarts.Cancelled, (await fixture.InstanceAsync(childId)).State);

        // The path failed with the fixed error, on its own history row.
        Assert.Equal((ProcessStarts.Failed, 3L, false, true), await PathRowAsync(fulfilment));
        Assert.Equal(
            "The sub-process of the step 'fulfil' was cancelled.",
            await fixture.ScalarAsync(
                "SELECT error FROM axis.process_step_history WHERE process_instance_id = @id AND path_id = @path AND step = 'fulfil' AND error IS NOT NULL",
                ("id", instanceId),
                ("path", fulfilment)));
        Assert.Equal(
            childId,
            (Guid?)JsonNode.Parse((string)(await fixture.ScalarAsync(
                "SELECT output::text FROM axis.process_step_history WHERE process_instance_id = @id AND path_id = @path AND error IS NOT NULL", ("id", instanceId), ("path", fulfilment)))!)!["childInstanceId"]);

        // The sibling is cancelled with its task closed and its deadline item deleted, and the instance fails.
        Assert.Equal((ProcessStarts.Cancelled, true), await CancelledRowAsync(legal));
        Assert.Equal(ProcessTasks.Closed, await TaskStateAsync(legalTask));
        Assert.Equal(0L, await CountItemsAsync(instanceId));
        Assert.Equal((ProcessStarts.Failed, "reviews", true), await StateStepEndedAsync(instanceId));
        Assert.Equal("system", await fixture.ScalarAsync(
            "SELECT actor FROM axis.audit_records WHERE process_instance_id = @id AND action = @action", ("id", instanceId), ("action", AuditActions.ProcessFailed)));
        Assert.Equal(1L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action", ("id", instanceId), ("action", AuditActions.ProcessFailed)));
    }

    [Fact]
    public async Task A_child_that_completes_after_its_path_was_cancelled_by_the_rule_changes_nothing()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parallel-sub-late-parent.json", SubProcessAnd("8f3d0b52-6e19-4c47-b2a8-3c0e5d7f1a05", "ParallelSubLateParent", "ParallelSubLateChild", """{ "rule": "any" }""", QuickBranch)),
            ("processes/parallel-sub-late-child.json", TaskChild("8f3d0b52-6e19-4c47-b2a8-3c0e5d7f1a06", "ParallelSubLateChild")));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var instanceId = await fixture.StartAsync("ParallelSubLateParent", request, release, model);
        await fixture.RunUntilIdleAsync(CancellationToken);

        // The quick branch ended first, so the rule held and the instance went on while the child still runs.
        var fulfilment = await PathIdAsync(instanceId, "fulfilment");
        var childId = await ChildIdAsync("ParallelSubLateChild", model);
        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal((ProcessStarts.Cancelled, true), await CancelledRowAsync(fulfilment));
        Assert.Equal(ProcessStarts.Waiting, (await fixture.InstanceAsync(childId)).State);
        var childTask = Assert.Single(await fixture.TasksAsync(childId)).Id;
        var rows = await PathRevisionsAsync(instanceId, fulfilment);

        await fixture.AnswerAndCommitAsync(model, release, childTask, "maria", "approve", CancellationToken);
        await fixture.RunUntilIdleAsync(CancellationToken);

        // The child's resume item was discarded: the path stays cancelled and gets no row.
        Assert.Equal(ProcessStarts.Completed, (await fixture.InstanceAsync(childId)).State);
        Assert.Equal((ProcessStarts.Cancelled, true), await CancelledRowAsync(fulfilment));
        Assert.Equal(rows, await PathRevisionsAsync(instanceId, fulfilment));
        Assert.Equal(0L, await fixture.CountAsync(
            "SELECT count(*) FROM axis.process_step_history WHERE process_instance_id = @id AND path_id = @path AND output->>'next' IS NOT NULL", ("id", instanceId), ("path", fulfilment)));
        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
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

    /// <summary>Inserts an <c>open</c> task and a <c>pending</c> connector call on a path, where only the connector call has no step on a path that creates it yet.</summary>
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

        var task = new NewTask(Guid.NewGuid(), instanceId, process, release, application, "archive1", entity, subject, ProcessTasks.UserAssignee, "carl", form.Id, null)
        {
            PathId = pathId,
        };
        await ProcessTasks.InsertAsync(transaction, task, CancellationToken);
        var call = new NewConnectorCall(Guid.NewGuid(), instanceId, "archive1", 1, release, "Archive", "store", new JsonObject());
        await ConnectorCalls.InsertAsync(transaction, call, CancellationToken);
        await using (var attach = new NpgsqlCommand("UPDATE axis.connector_calls SET path_id = @path WHERE id = @id", connection, transaction))
        {
            attach.Parameters.AddWithValue("path", pathId);
            attach.Parameters.AddWithValue("id", call.Id);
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

    private Task<long> ActionCountAsync(Guid instanceId, string action) =>
        fixture.CountAsync(
            "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
            ("id", instanceId),
            ("action", action));

    private Task<long> CountItemsAsync(Guid instanceId) =>
        fixture.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id", ("id", instanceId));

    private Task<long> StepAuditCountAsync(Guid instanceId, string step) =>
        fixture.CountAsync(
            "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND details->>'step' = @step",
            ("id", instanceId),
            ("step", step));

    private async Task<Guid> ChildIdAsync(string process, ApplicationModel model)
    {
        Assert.True(model.TryGetProcess(process, out var found));
        return (Guid)(await fixture.ScalarAsync("SELECT id FROM axis.process_instances WHERE process_id = @process", ("process", found.Id)))!;
    }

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

    private async Task MakeTimerDueAsync(Guid instanceId)
    {
        await using var due = fixture.DataSource.CreateCommand(
            "UPDATE axis.process_work_items SET due_at = now() - interval '1 minute' WHERE process_instance_id = @id AND kind = @kind");
        due.Parameters.AddWithValue("id", instanceId);
        due.Parameters.AddWithValue("kind", ProcessStarts.TimerWorkItemKind);
        Assert.Equal(1, await due.ExecuteNonQueryAsync(CancellationToken));
    }

    /// <summary>The path and the revision the instance's one <c>process.timer</c> item names.</summary>
    private async Task<(Guid? Path, long? Revision)> TimerItemAsync(Guid instanceId)
    {
        await using var command = fixture.DataSource.CreateCommand(
            "SELECT path_id, revision FROM axis.process_work_items WHERE process_instance_id = @id AND kind = @kind");
        command.Parameters.AddWithValue("id", instanceId);
        command.Parameters.AddWithValue("kind", ProcessStarts.TimerWorkItemKind);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        Assert.True(await reader.ReadAsync(CancellationToken));
        return (reader.IsDBNull(0) ? null : reader.GetGuid(0), reader.IsDBNull(1) ? null : reader.GetInt64(1));
    }

    private async Task<string?> StepOfPathAsync(Guid path) =>
        (string?)await fixture.ScalarAsync("SELECT step FROM axis.process_paths WHERE id = @id", ("id", path));

    /// <summary>The outputs of the history rows of <paramref name="step"/> on <paramref name="path"/> at <paramref name="revision"/>.</summary>
    private async Task<IReadOnlyList<string>> PathOutputsAsync(Guid path, string step, long revision)
    {
        await using var command = fixture.DataSource.CreateCommand(
            "SELECT output::text FROM axis.process_step_history WHERE path_id = @path AND step = @step AND revision = @revision AND output->>'next' IS NOT NULL");
        command.Parameters.AddWithValue("path", path);
        command.Parameters.AddWithValue("step", step);
        command.Parameters.AddWithValue("revision", revision);
        return await ReadStringsAsync(command);
    }

    private Task<long> MatchCountAsync(Guid instanceId) =>
        fixture.CountAsync("SELECT count(*) FROM axis.process_event_matches WHERE process_instance_id = @id", ("id", instanceId));

    /// <summary>
    /// Writes an occurrence of <c>RequestNoted</c> about <paramref name="subjectId"/> straight into the table, so no trigger of the
    /// application starts another process, and runs its delivery, which is the one item due, so the step that a wake queues has not run yet.
    /// </summary>
    private async Task<Guid> RaiseAndDeliverAsync(Guid subjectId, Guid raiserId, Guid release, ApplicationModel model, string payload)
    {
        Assert.True(model.TryGetEntity("Request", out var request));
        var eventId = Guid.CreateVersion7();
        await fixture.ScalarAsync(
            """
            INSERT INTO axis.events (id, application_id, event, release_id, entity_id, subject_id, payload, process_instance_id, raised_at)
            VALUES (@id, @application, 'RequestNoted', @release, @entity, @subject, @payload::jsonb, @instance, now()) RETURNING 1
            """,
            ("id", eventId),
            ("application", model.Manifest.Id),
            ("release", release),
            ("entity", request.Id),
            ("subject", subjectId),
            ("payload", payload),
            ("instance", raiserId));
        await using (var connection = await fixture.DataSource.OpenConnectionAsync(CancellationToken))
        {
            await WorkItemQueue.EnqueueAsync(
                connection,
                transaction: null,
                fixture.Tenant,
                ProcessStarts.EventDeliverWorkItemKind,
                DateTimeOffset.UtcNow.AddMinutes(-1),
                CancellationToken,
                eventId: eventId);
        }

        Assert.True(await fixture.RunNextAsync(CancellationToken));
        return eventId;
    }

    private async Task<Guid> TaskOnPathAsync(Guid path) =>
        (Guid)(await fixture.ScalarAsync("SELECT id FROM axis.process_tasks WHERE path_id = @path", ("path", path)))!;

    private async Task<string> TaskStateAsync(Guid task) =>
        (string)(await fixture.ScalarAsync("SELECT state FROM axis.process_tasks WHERE id = @id", ("id", task)))!;

    private async Task<(string State, long Revision)> PathStateAndRevisionAsync(Guid path)
    {
        var row = await PathRowAsync(path);
        return (row.State, row.Revision);
    }

    /// <summary>The revision and decision of the history rows of <paramref name="step"/> on <paramref name="path"/> that record a decision, not the row that opened the task.</summary>
    private async Task<IReadOnlyList<(long Revision, string? Decision)>> PathHistoryAsync(Guid path, string step)
    {
        await using var command = fixture.DataSource.CreateCommand("SELECT revision, decision FROM axis.process_step_history WHERE path_id = @path AND step = @step AND decision IS NOT NULL");
        command.Parameters.AddWithValue("path", path);
        command.Parameters.AddWithValue("step", step);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var rows = new List<(long, string?)>();
        while (await reader.ReadAsync(CancellationToken))
        {
            rows.Add((reader.GetInt64(0), reader.IsDBNull(1) ? null : reader.GetString(1)));
        }

        return rows;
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
