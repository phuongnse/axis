using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Configuration.Tests;
using Axis.Data.Audit;
using Axis.Processes.Instances;
using Axis.Processes.Work;

namespace Axis.Integration.Tests;

/// <summary>
/// A <c>repeat</c> step of the kind <c>forEach</c>, over the lines of a shipment, or <c>times</c> starts one path for each pass. The passes run in
/// order or <c>atOnce</c> together, each reads its own number and item, and the instance goes on to the step's <c>next</c> when the last pass ends,
/// see <c>docs/reference/process-blocks.md#repeat-step</c> and <c>docs/reference/process-execution.md#paths</c>. Each test activates a copy of
/// StepApp with its own process and its own shipment, so the tests of the class do not meet on the unique index of a process and record.
/// </summary>
public sealed class ProcessRepeatTests(ProcessStepFixture fixture) : IClassFixture<ProcessStepFixture>, IAsyncLifetime
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    // The tests share one database and tenant, so an item that one test leaves queued would be claimed by the next test's RunNextAsync.
    public async ValueTask InitializeAsync()
    {
        await using var clear = fixture.DataSource.CreateCommand("DELETE FROM axis.process_work_items");
        await clear.ExecuteNonQueryAsync(CancellationToken);
    }

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    /// <summary>
    /// The repeat <c>checkLines</c> over the lines of a shipment, named <c>line</c> in its body, with <paramref name="properties"/> in its
    /// object and the process variables <paramref name="variables"/>, a JSON list, when it is given. Its body is the decision <c>check</c>, which takes the branch of the line that has the sku and the number of its own pass
    /// (branch 0 for A and 1, 1 for B and 2, 2 for C and 3) and ends on <c>matched</c>, or on <c>unmatched</c> for any other line.
    /// The repeat goes on to <c>done</c>.
    /// </summary>
    private static string Lines(string id, string name, string properties = "\"forEach\": \"lines\", \"as\": \"line\"", string? body = null, string start = "check", string? variables = null) =>
        $$"""
        {
          "id": "{{id}}",
          "kind": "process",
          "name": "{{name}}",
          "title": { "textKey": "processes.reviewLines.title" },
          "formatVersion": 1,
          "entity": "Shipment",
          {{(variables is null ? "" : $"\"variables\": {variables},")}}
          "start": "checkLines",
          "steps": [
            {
              "name": "checkLines",
              "type": "repeat",
              {{properties}},
              "start": "{{start}}",
              "next": "done",
              "steps": {{body ?? Check}}
            },
            { "name": "done", "type": "end" }
          ]
        }
        """;

    /// <summary>A body that ends a pass with a skipping end for a line of quantity 0 and with a plain end for any other.</summary>
    private const string SkipEmptyLines = """
        [
          {
            "name": "check",
            "type": "decision",
            "branches": [{ "name": "empty", "when": "line.item.quantity == 0", "next": "skipLine" }],
            "otherwise": "keep"
          },
          { "name": "skipLine", "type": "end", "skip": true },
          { "name": "keep", "type": "end" }
        ]
        """;

    private const string Check = """
        [
          {
            "name": "check",
            "type": "decision",
            "branches": [
              { "name": "first", "when": "(line.item.sku == 'A' and line.number == 1)", "next": "matched" },
              { "name": "second", "when": "(line.item.sku == 'B' and line.number == 2)", "next": "matched" },
              { "name": "third", "when": "(line.item.sku == 'C' and line.number == 3)", "next": "matched" }
            ],
            "otherwise": "unmatched"
          },
          { "name": "matched", "type": "end" },
          { "name": "unmatched", "type": "end" }
        ]
        """;

    /// <summary>
    /// The decision <c>check</c> of a line whose division by the quantity fails at run time for a quantity of 0, and the end <c>matched</c> that both
    /// of its outcomes reach.
    /// </summary>
    private const string Divide = """
        [
          {
            "name": "check",
            "type": "decision",
            "branches": [{ "name": "positive", "when": "100 / line.item.quantity > 0", "next": "matched" }],
            "otherwise": "matched"
          },
          { "name": "matched", "type": "end" }
        ]
        """;

    /// <summary>A body of the single end <c>check</c>.</summary>
    private const string EndOnly = """[{ "name": "check", "type": "end" }]""";

    /// <summary>A body that sets the title of the shipment to <c>x</c> in <c>mark</c> and then ends its pass on <c>check</c>.</summary>
    private const string MarkThenEnd = """
        [
          { "name": "mark", "type": "operation", "operation": "updateRecord", "set": { "title": "'x'" }, "next": "check" },
          { "name": "check", "type": "end" }
        ]
        """;

    /// <summary>A body whose decision <c>check</c> sends pass 2 to <c>mark</c>, which sets the title of the shipment to <c>x</c>, and any other pass straight to the end <c>keep</c>.</summary>
    private const string MarkOnSecondPass = """
        [
          {
            "name": "check",
            "type": "decision",
            "branches": [{ "name": "second", "when": "pass.number == 2", "next": "mark" }],
            "otherwise": "keep"
          },
          { "name": "mark", "type": "operation", "operation": "updateRecord", "set": { "title": "'x'" }, "next": "keep" },
          { "name": "keep", "type": "end" }
        ]
        """;

    /// <summary>A repeat over the lines whose body is the task <c>reviewLine</c> for <c>maria</c> and the end that its outcome <c>approve</c> reaches.</summary>
    private const string TaskBody = """
        [
          {
            "name": "reviewLine",
            "type": "task",
            "label": { "textKey": "shipment.review" },
            "assignee": { "user": "'maria'" },
            "form": "ShipmentReview",
            "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "lineDone" }]
          },
          { "name": "lineDone", "type": "end" }
        ]
        """;

    /// <summary>
    /// A process without a subject that repeats <c>days</c> times. The decision <c>check</c> of each pass takes <c>first</c> on the pass
    /// number 1 and <c>otherwise</c> on any other.
    /// </summary>
    private const string NoSubject = """
        {
          "id": "c4a0e6b2-8d13-4f57-a9e8-2b6d1f3c7e90",
          "kind": "process",
          "title": { "textKey": "processes.submit.title" },
          "name": "RepeatNoSubject",
          "formatVersion": 1,
          "parameters": [{ "name": "days", "type": "integer" }],
          "start": "rounds",
          "steps": [
            {
              "name": "rounds",
              "type": "repeat",
              "times": "days",
              "start": "check",
              "next": "done",
              "steps": [
                { "name": "check", "type": "decision", "branches": [{ "name": "first", "when": "pass.number == 1", "next": "passEnd" }], "otherwise": "passEnd" },
                { "name": "passEnd", "type": "end" }
              ]
            },
            { "name": "done", "type": "end" }
          ]
        }
        """;

    [Fact]
    public async Task A_for_each_repeat_runs_one_pass_at_a_time_in_item_order_and_each_pass_reads_its_own_item_and_number()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/repeat-lines.json", Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e21", "RepeatLines")));
        var shipment = await fixture.InsertShipmentAsync(("A", 1), ("B", 1), ("C", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatLines", shipment, release, applicationModel: model);

        var items = 0;
        var mostRunning = 0L;
        while (await fixture.RunNextAsync(CancellationToken))
        {
            items++;
            Assert.True(items <= 20, "The repeat needed more than twenty items.");
            var running = await PathCountAsync(instanceId, ProcessStarts.Running);
            Assert.True(running <= 1, "More than one pass is running.");
            mostRunning = Math.Max(mostRunning, running);
        }

        Assert.Equal(1L, mostRunning);
        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Completed), (3, ProcessStarts.Completed)], await PassesAsync(instanceId));

        // Each pass's decision has its own pass and the branch of its own item and number.
        Assert.Equal([(1, "0"), (2, "1"), (3, "2")], await DecisionsAsync(instanceId, "check"));
        Assert.Equal([1, 2, 3], await PassesOfStepAsync(instanceId, "matched"));
        Assert.DoesNotContain(await fixture.HistoryAsync(instanceId), row => row.Error is not null);

        // The repeat's own rows are on the root path and have no pass.
        Assert.Equal([null, null], await PassesOfStepAsync(instanceId, "checkLines"));

        // The three decisions and the repeat each write process.stepCompleted, and the end of the instance writes process.completed.
        var actions = await fixture.SystemAuditActionsAsync(instanceId);
        Assert.Equal(4, actions.Count(action => action == AuditActions.ProcessStepCompleted));
        Assert.Equal(1, actions.Count(action => action == AuditActions.ProcessCompleted));
    }

    [Fact]
    public async Task A_repeat_with_at_once_two_never_runs_more_than_two_passes_and_ends_all_five_before_it_goes_on()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/repeat-at-once.json", Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e22", "RepeatAtOnce", "\"forEach\": \"lines\", \"as\": \"line\", \"atOnce\": 2")));
        var shipment = await fixture.InsertShipmentAsync(("A", 1), ("B", 1), ("C", 1), ("D", 1), ("E", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatAtOnce", shipment, release, applicationModel: model);

        // The first item runs the repeat, which starts two passes and leaves the other three waiting for their turn.
        Assert.True(await fixture.RunNextAsync(CancellationToken));
        Assert.Equal((ProcessStarts.Waiting, "checkLines"), await StateAndStepAsync(instanceId));
        Assert.Equal(
            [(1, ProcessStarts.Running), (2, ProcessStarts.Running), (3, ProcessStarts.Waiting), (4, ProcessStarts.Waiting), (5, ProcessStarts.Waiting)],
            await PassesAsync(instanceId));
        Assert.Equal(2L, await fixture.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id AND path_id IS NOT NULL", ("id", instanceId)));

        var items = 0;
        var mostRunning = 0L;
        var leftRepeatAfterAllEnded = false;
        while (await fixture.RunNextAsync(CancellationToken))
        {
            items++;
            Assert.True(items <= 40, "The repeat needed more than forty items.");
            var running = await PathCountAsync(instanceId, ProcessStarts.Running);
            Assert.True(running <= 2, "More than two passes are running.");
            mostRunning = Math.Max(mostRunning, running);
            if ((await StateAndStepAsync(instanceId)).Step != "checkLines")
            {
                leftRepeatAfterAllEnded = await PathCountAsync(instanceId, ProcessStarts.Completed) == 5;
                break;
            }
        }

        Assert.Equal(2L, mostRunning);
        Assert.True(leftRepeatAfterAllEnded, "The instance left the repeat before all five passes were completed.");
        await fixture.RunUntilIdleAsync(CancellationToken);
        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal(5, (await PassesAsync(instanceId)).Count(pass => pass.State == ProcessStarts.Completed));
        Assert.Equal(5, (await DecisionsAsync(instanceId, "check")).Count);
    }

    [Fact]
    public async Task A_repeat_records_its_total_passes_while_it_waits_and_its_next_when_its_last_pass_ends()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/repeat-total.json", Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e23", "RepeatTotal")));
        var shipment = await fixture.InsertShipmentAsync(("A", 1), ("B", 1), ("C", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatTotal", shipment, release, applicationModel: model);

        Assert.True(await fixture.RunNextAsync(CancellationToken));

        var waiting = Assert.Single(await fixture.HistoryAsync(instanceId));
        Assert.Equal("checkLines", waiting.Step);
        JsonAssert.Equal(new JsonObject { ["state"] = ProcessStarts.Waiting, ["totalPasses"] = 3 }, JsonNode.Parse(waiting.Output!));
        Assert.Empty(await fixture.SystemAuditActionsAsync(instanceId));

        await fixture.RunUntilIdleAsync(CancellationToken);

        var rows = (await fixture.HistoryAsync(instanceId)).Where(row => row.Step == "checkLines").ToList();
        Assert.Equal(2, rows.Count);
        JsonAssert.Equal(new JsonObject { ["next"] = "done" }, JsonNode.Parse(rows[1].Output!));
        Assert.Equal(
            1L,
            await fixture.CountAsync(
                "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action AND details->>'step' = 'checkLines'",
                ("id", instanceId),
                ("action", AuditActions.ProcessStepCompleted)));
    }

    [Fact]
    public async Task A_times_repeat_whose_number_is_zero_goes_on_at_once_with_its_next_and_starts_no_path()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/repeat-none.json", Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e24", "RepeatNone", "\"times\": \"0\"", EndOnly)));
        var shipment = await fixture.InsertShipmentAsync(("A", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatNone", shipment, release, applicationModel: model);

        Assert.True(await fixture.RunNextAsync(CancellationToken));

        Assert.Equal((ProcessStarts.Running, 2L, "done", false), await fixture.InstanceAsync(instanceId));
        Assert.Equal(0L, await PathCountAsync(instanceId));
        var row = Assert.Single(await fixture.HistoryAsync(instanceId));
        Assert.Equal(("checkLines", "done"), (row.Step, row.Next));
        JsonAssert.Equal(new JsonObject { ["next"] = "done" }, JsonNode.Parse(row.Output!));
        Assert.Equal([AuditActions.ProcessStepCompleted], await fixture.SystemAuditActionsAsync(instanceId));

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
    }

    [Fact]
    public async Task A_repeat_gathers_the_value_of_each_pass_that_did_not_skip_into_its_list_variable_in_pass_order()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            (
                "processes/repeat-gather.json",
                Lines(
                    "1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e34",
                    "RepeatGather",
                    """
                    "forEach": "lines", "as": "line", "gather": { "into": "checkedSkus", "value": "line.item.sku" }
                    """,
                    SkipEmptyLines,
                    variables: """[{ "name": "checkedSkus", "type": "text", "list": true }]""")));
        var shipment = await fixture.InsertShipmentAsync(("A", 1), ("B", 0), (null, 1), ("C", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatGather", shipment, release, applicationModel: model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        JsonAssert.Equal(new JsonObject { ["checkedSkus"] = new JsonArray("A", null, "C") }, await VariablesAsync(instanceId));

        // The skipping end completes pass 2 with skipped, and its path gathers nothing, while a null value is stored as JSON null.
        var skip = Assert.Single(await fixture.HistoryAsync(instanceId), row => row.Step == "skipLine");
        JsonAssert.Equal(new JsonObject { ["state"] = ProcessStarts.Completed, ["skipped"] = true }, JsonNode.Parse(skip.Output!));
        Assert.Equal(1L, await fixture.CountAsync("SELECT count(*) FROM axis.process_step_history WHERE process_instance_id = @id AND step = 'skipLine' AND pass = 2", ("id", instanceId)));
        Assert.Equal([(1, "string"), (2, null), (3, "null"), (4, "string")], await GatheredTypesAsync(instanceId));

        // The list reaches no history row and no audit record: the repeat's record holds only its step and its next.
        JsonAssert.Equal(
            new JsonObject { ["step"] = "checkLines", ["next"] = "done" },
            JsonNode.Parse((string)(await fixture.ScalarAsync(
                "SELECT details::text FROM axis.audit_records WHERE process_instance_id = @id AND action = @action AND details->>'step' = 'checkLines'",
                ("id", instanceId),
                ("action", AuditActions.ProcessStepCompleted)))!));
        Assert.DoesNotContain(await fixture.HistoryAsync(instanceId), row => row.Output?.Contains("checkedSkus", StringComparison.Ordinal) == true);
    }

    [Fact]
    public async Task A_gather_value_that_fails_at_run_time_fails_the_end_of_its_pass_and_takes_the_repeats_expression_entry()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            (
                "processes/repeat-gather-failure.json",
                Lines(
                    "1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e35",
                    "RepeatGatherFailure",
                    """
                    "forEach": "lines", "as": "line", "gather": { "into": "ratios", "value": "100 / line.item.quantity" },
                    "onError": [{ "error": "expression", "next": "done" }]
                    """,
                    """[{ "name": "keep", "type": "end" }]""",
                    "keep",
                    """[{ "name": "ratios", "type": "decimal", "list": true }]""")));
        var shipment = await fixture.InsertShipmentAsync(("A", 1), ("B", 0));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatGatherFailure", shipment, release, applicationModel: model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Failed)], await PassesAsync(instanceId));
        var failed = Assert.Single(await fixture.HistoryAsync(instanceId), row => row.Step == "keep" && row.Error is not null);
        Assert.StartsWith("The gather value of the repeat 'checkLines'", failed.Error, StringComparison.Ordinal);
        Assert.Contains("expressionFailed", failed.Problem, StringComparison.Ordinal);
        Assert.Equal(1L, await ActionCountAsync(instanceId, AuditActions.ProcessErrorPathTaken));
        Assert.Equal(
            "expression",
            await fixture.ScalarAsync(
                "SELECT details->>'error' FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
                ("id", instanceId),
                ("action", AuditActions.ProcessErrorPathTaken)));
    }

    [Fact]
    public async Task A_times_repeat_with_no_pass_writes_an_empty_list_to_its_gather_variable_as_it_goes_on()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            (
                "processes/repeat-none-gather.json",
                Lines(
                    "1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e36",
                    "RepeatNoneGather",
                    "\"times\": \"0\", \"gather\": { \"into\": \"checkedSkus\", \"value\": \"'x'\" }",
                    EndOnly,
                    variables: """[{ "name": "checkedSkus", "type": "text", "list": true }]""")));
        var shipment = await fixture.InsertShipmentAsync(("A", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatNoneGather", shipment, release, applicationModel: model);

        // The instance has no stored variables, so the empty list is what the repeat writes.
        await using (var clear = fixture.DataSource.CreateCommand("UPDATE axis.process_instances SET variables = NULL WHERE id = @id"))
        {
            clear.Parameters.AddWithValue("id", instanceId);
            Assert.Equal(1, await clear.ExecuteNonQueryAsync(CancellationToken));
        }

        Assert.True(await fixture.RunNextAsync(CancellationToken));

        Assert.Equal((ProcessStarts.Running, 2L, "done", false), await fixture.InstanceAsync(instanceId));
        Assert.Equal(0L, await PathCountAsync(instanceId));
        JsonAssert.Equal(new JsonObject { ["checkedSkus"] = new JsonArray() }, await VariablesAsync(instanceId));
    }

    [Fact]
    public async Task A_for_each_repeat_over_a_references_field_runs_a_pass_for_each_referenced_record_in_the_order_written()
    {
        var body = """
            [
              {
                "name": "check",
                "type": "decision",
                "branches": [{ "name": "first", "when": "dept.item.manager == 'sales'", "next": "matched" }, { "name": "second", "when": "dept.item.manager == 'legal'", "next": "matched" }],
                "otherwise": "matched"
              },
              { "name": "matched", "type": "end" }
            ]
            """;
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/repeat-departments.json", Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e25", "RepeatDepartments", "\"forEach\": \"departments\", \"as\": \"dept\"", body)));
        var shipment = await fixture.InsertShipmentAsync();
        var legal = await fixture.InsertDepartmentAsync("legal");
        var sales = await fixture.InsertDepartmentAsync("sales");
        await fixture.LinkDepartmentsAsync(shipment, sales, legal);
        var instanceId = await fixture.StartOnSubjectAsync("RepeatDepartments", shipment, release, applicationModel: model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal([(1, "0"), (2, "1")], await DecisionsAsync(instanceId, "check"));
    }

    [Fact]
    public async Task A_times_repeat_in_a_process_without_a_subject_reads_its_pass_number()
    {
        var (releaseId, model) = await fixture.ActivateCopyWithFilesAsync(("processes/repeat-no-subject.json", NoSubject));
        var instanceId = await StartWithoutSubjectAsync(model, releaseId, 2);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal([(1, "0"), (2, "otherwise")], await DecisionsAsync(instanceId, "check"));
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Completed)], await PassesAsync(instanceId));
    }

    [Fact]
    public async Task A_pass_that_fails_with_no_error_path_fails_its_instance_and_cancels_the_pass_still_waiting()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/repeat-failure.json", Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e26", "RepeatFailure", body: Divide)));
        var shipment = await fixture.InsertShipmentAsync(("A", 1), ("B", 0), ("C", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatFailure", shipment, release, applicationModel: model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(ProcessStarts.Failed, (await fixture.InstanceAsync(instanceId)).State);
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Failed), (3, ProcessStarts.Cancelled)], await PassesAsync(instanceId));
        var failed = Assert.Single(await fixture.HistoryAsync(instanceId), row => row.Step == "check" && row.Error is not null);
        Assert.Contains("failed", failed.Error, StringComparison.Ordinal);
        Assert.Contains("expressionFailed", failed.Problem, StringComparison.Ordinal);
        Assert.Equal(1L, await ActionCountAsync(instanceId, AuditActions.ProcessFailed));

        // The pass that waited for its turn is cancelled with its own history row, on the block's name since it has no step.
        Assert.Equal(
            1L,
            await fixture.CountAsync(
                "SELECT count(*) FROM axis.process_step_history WHERE process_instance_id = @id AND pass = 3 AND step = 'checkLines' AND output->>'state' = @state",
                ("id", instanceId),
                ("state", ProcessStarts.Cancelled)));
        Assert.Equal(0L, await fixture.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id", ("id", instanceId)));
    }

    [Fact]
    public async Task A_while_repeat_whose_condition_is_false_at_the_start_runs_no_pass_and_goes_on_with_its_next()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/repeat-while.json", Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e27", "RepeatWhile", "\"while\": \"title == 'x'\", \"maxPasses\": 3", EndOnly)));
        var shipment = await fixture.InsertShipmentAsync(("A", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatWhile", shipment, release, applicationModel: model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal(0L, await PathCountAsync(instanceId));
        var row = Assert.Single(await fixture.HistoryAsync(instanceId), row => row.Step == "checkLines");
        Assert.Null(row.Error);
        JsonAssert.Equal(new JsonObject { ["next"] = "done" }, JsonNode.Parse(row.Output!));
    }

    [Fact]
    public async Task An_until_repeat_whose_body_makes_its_condition_true_runs_one_pass_and_goes_on_with_its_next()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/repeat-until.json", Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e51", "RepeatUntil", "\"until\": \"title == 'x'\", \"maxPasses\": 3", MarkThenEnd, "mark")));
        var shipment = await fixture.InsertShipmentAsync(("A", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatUntil", shipment, release, applicationModel: model);

        Assert.True(await fixture.RunNextAsync(CancellationToken));

        // A while or until repeat does not know its passes ahead, so its row holds no totalPasses.
        var waiting = Assert.Single(await fixture.HistoryAsync(instanceId), row => row.Step == "checkLines");
        JsonAssert.Equal(new JsonObject { ["state"] = ProcessStarts.Waiting }, JsonNode.Parse(waiting.Output!));

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal([(1, ProcessStarts.Completed)], await PassesAsync(instanceId));
        Assert.Contains(
            await fixture.HistoryAsync(instanceId),
            row => row.Step == "checkLines" && row.Output is { } output && JsonNode.Parse(output)?["next"]?.GetValue<string>() == "done");
    }

    [Fact]
    public async Task A_while_repeat_stops_once_its_body_makes_its_condition_false_on_the_second_pass()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            (
                "processes/repeat-while-stops.json",
                Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e52", "RepeatWhileStops", "\"while\": \"title != 'x'\", \"maxPasses\": 5", MarkOnSecondPass)));
        var shipment = await fixture.InsertShipmentAsync(("A", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatWhileStops", shipment, release, applicationModel: model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Completed)], await PassesAsync(instanceId));
    }

    [Fact]
    public async Task An_until_repeat_that_never_becomes_true_fails_its_end_step_with_the_problem_limit_at_max_passes()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/repeat-until-max.json", Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e53", "RepeatUntilMax", "\"until\": \"title == 'never'\", \"maxPasses\": 2", EndOnly)));
        var shipment = await fixture.InsertShipmentAsync(("A", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatUntilMax", shipment, release, applicationModel: model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(ProcessStarts.Failed, (await fixture.InstanceAsync(instanceId)).State);
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Failed)], await PassesAsync(instanceId));
        var failed = Assert.Single(await fixture.HistoryAsync(instanceId), row => row.Step == "check" && row.Error is not null);
        Assert.Equal("The repeat 'checkLines' would pass its maxPasses of 2 passes.", failed.Error);
        Assert.Contains("\"code\": \"limit\"", failed.Problem, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_repeat_that_reaches_max_passes_takes_its_on_error_entry_for_limit()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            (
                "processes/repeat-until-max-handled.json",
                Lines(
                    "1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e54",
                    "RepeatUntilMaxHandled",
                    "\"until\": \"title == 'never'\", \"maxPasses\": 2, \"onError\": [{ \"error\": \"limit\", \"next\": \"done\" }]",
                    EndOnly)));
        var shipment = await fixture.InsertShipmentAsync(("A", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatUntilMaxHandled", shipment, release, applicationModel: model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Failed)], await PassesAsync(instanceId));
        Assert.Equal(1L, await ActionCountAsync(instanceId, AuditActions.ProcessErrorPathTaken));
    }

    [Fact]
    public async Task A_repeat_whose_first_pass_started_longer_ago_than_max_time_fails_its_end_step_with_the_problem_limit()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            (
                "processes/repeat-until-time.json",
                Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e55", "RepeatUntilTime", "\"until\": \"title == 'never'\", \"maxPasses\": 5, \"maxTime\": \"PT1M\"", EndOnly)));
        var shipment = await fixture.InsertShipmentAsync(("A", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatUntilTime", shipment, release, applicationModel: model);

        // The repeat starts its first pass and the pass waits for its step.
        Assert.True(await fixture.RunNextAsync(CancellationToken));
        await fixture.ScalarAsync(
            "UPDATE axis.process_paths SET created_at = now() - interval '2 minutes' WHERE process_instance_id = @id RETURNING 1",
            ("id", instanceId));

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(ProcessStarts.Failed, (await fixture.InstanceAsync(instanceId)).State);
        Assert.Equal([(1, ProcessStarts.Failed)], await PassesAsync(instanceId));
        var failed = Assert.Single(await fixture.HistoryAsync(instanceId), row => row.Step == "check" && row.Error is not null);
        Assert.Equal("The repeat 'checkLines' has run past its maxTime.", failed.Error);
        Assert.Contains("\"code\": \"limit\"", failed.Problem, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_while_or_until_repeat_that_would_pass_max_repeat_passes_fails_its_end_step_with_the_problem_limit()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/repeat-until-worker-limit.json", Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e56", "RepeatUntilWorkerLimit", "\"until\": \"title == 'never'\", \"maxPasses\": 5", EndOnly)));
        var shipment = await fixture.InsertShipmentAsync(("A", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatUntilWorkerLimit", shipment, release, applicationModel: model);

        await using (var worker = fixture.CreateWorker(("Worker:MaxRepeatPasses", "2")))
        {
            while (await fixture.RunNextStepAsync(worker, CancellationToken))
            {
            }
        }

        Assert.Equal(ProcessStarts.Failed, (await fixture.InstanceAsync(instanceId)).State);
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Failed)], await PassesAsync(instanceId));
        var failed = Assert.Single(await fixture.HistoryAsync(instanceId), row => row.Step == "check" && row.Error is not null);
        Assert.Equal("The repeat 'checkLines' would pass the limit Worker:MaxRepeatPasses of 2 passes.", failed.Error);
        Assert.Contains("\"code\": \"limit\"", failed.Problem, StringComparison.Ordinal);
    }

    /// <summary>
    /// A repeat body of the task <c>reviewLine</c>, whose outcome <c>approve</c> reaches the decision <c>route</c>. The decision sends pass 1 to <c>mark</c>,
    /// which sets the title to <c>x</c>, and any other pass straight to the end <c>lineDone</c>.
    /// </summary>
    private const string ReviewThenMarkFirst = """
        [
          {
            "name": "reviewLine",
            "type": "task",
            "label": { "textKey": "shipment.review" },
            "assignee": { "user": "'maria'" },
            "form": "ShipmentReview",
            "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "route" }]
          },
          {
            "name": "route",
            "type": "decision",
            "branches": [{ "name": "first", "when": "line.number == 1", "next": "mark" }],
            "otherwise": "lineDone"
          },
          { "name": "mark", "type": "operation", "operation": "updateRecord", "set": { "title": "'x'" }, "next": "lineDone" },
          { "name": "lineDone", "type": "end" }
        ]
        """;

    [Fact]
    public async Task A_stop_when_ends_a_for_each_repeat_early_cancels_its_running_and_waiting_passes_and_gathers_only_the_completed_ones()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            (
                "processes/repeat-stop-when.json",
                Lines(
                    "1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e61",
                    "RepeatStopWhen",
                    """
                    "forEach": "lines", "as": "line", "atOnce": 2, "stopWhen": "title == 'x'", "gather": { "into": "checkedSkus", "value": "line.item.sku" }
                    """,
                    ReviewThenMarkFirst,
                    "reviewLine",
                    """[{ "name": "checkedSkus", "type": "text", "list": true }]""")));
        var shipment = await fixture.InsertShipmentAsync(("A", 1), ("B", 1), ("C", 1), ("D", 1), ("E", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatStopWhen", shipment, release, applicationModel: model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        var tasks = await fixture.TasksAsync(instanceId);
        Assert.Equal(2, tasks.Count);
        Assert.Equal([1, 2], [await TaskPassAsync(tasks[0].Id), await TaskPassAsync(tasks[1].Id)]);

        var answered = await fixture.AnswerAndCommitAsync(model, release, tasks[0].Id, "maria", "approve", CancellationToken);
        Assert.Equal(TaskCompletionOutcome.Completed, answered.Outcome);
        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal(
            [
                (1, ProcessStarts.Completed),
                (2, ProcessStarts.Cancelled),
                (3, ProcessStarts.Cancelled),
                (4, ProcessStarts.Cancelled),
                (5, ProcessStarts.Cancelled),
            ],
            await PassesAsync(instanceId));
        Assert.Equal(ProcessTasks.Closed, Assert.Single(await fixture.TasksAsync(instanceId), task => task.Id == tasks[1].Id).State);
        JsonAssert.Equal(new JsonObject { ["checkedSkus"] = new JsonArray("A") }, await VariablesAsync(instanceId));
        Assert.Equal(0L, await fixture.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id", ("id", instanceId)));
    }

    [Fact]
    public async Task A_stop_when_that_fails_at_run_time_fails_the_end_of_its_pass_and_takes_the_repeats_expression_entry()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            (
                "processes/repeat-stop-when-failure.json",
                Lines(
                    "1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e62",
                    "RepeatStopWhenFailure",
                    """
                    "forEach": "lines", "as": "line", "stopWhen": "1 / 0 > 0",
                    "onError": [{ "error": "expression", "next": "done" }]
                    """,
                    EndOnly)));
        var shipment = await fixture.InsertShipmentAsync(("A", 1), ("B", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatStopWhenFailure", shipment, release, applicationModel: model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal([(1, ProcessStarts.Failed), (2, ProcessStarts.Cancelled)], await PassesAsync(instanceId));
        var failed = Assert.Single(await fixture.HistoryAsync(instanceId), row => row.Step == "check" && row.Error is not null);
        Assert.StartsWith("The stopWhen of the step 'check' failed", failed.Error, StringComparison.Ordinal);
        Assert.Contains("expressionFailed", failed.Problem, StringComparison.Ordinal);
        Assert.Equal(1L, await ActionCountAsync(instanceId, AuditActions.ProcessErrorPathTaken));
        Assert.Equal(
            "expression",
            await fixture.ScalarAsync(
                "SELECT details->>'error' FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
                ("id", instanceId),
                ("action", AuditActions.ProcessErrorPathTaken)));
    }

    [Fact]
    public async Task An_until_repeat_whose_stop_when_holds_goes_on_before_its_max_passes_check()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            (
                "processes/repeat-stop-when-limit.json",
                Lines(
                    "1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e63",
                    "RepeatStopWhenLimit",
                    "\"until\": \"title == 'never'\", \"maxPasses\": 1, \"stopWhen\": \"title == 'x'\"",
                    MarkThenEnd,
                    "mark")));
        var shipment = await fixture.InsertShipmentAsync(("A", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatStopWhenLimit", shipment, release, applicationModel: model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal([(1, ProcessStarts.Completed)], await PassesAsync(instanceId));
        Assert.DoesNotContain(await fixture.HistoryAsync(instanceId), row => row.Error is not null);
    }

    [Fact]
    public async Task An_until_repeat_with_wait_between_queues_a_timer_after_its_pass_and_starts_the_next_pass_only_from_its_resume()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            (
                "processes/repeat-until-wait.json",
                Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e71", "RepeatUntilWait", "\"until\": \"title == 'x'\", \"maxPasses\": 3, \"waitBetween\": \"PT1H\"", MarkOnSecondPass)));
        var shipment = await fixture.InsertShipmentAsync(("A", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatUntilWait", shipment, release, applicationModel: model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        // Pass 1 ended and pass 2 waits for its turn with no step. One timer for the instance, with no path, is due an hour after pass 1 ended.
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Waiting)], await PassesAsync(instanceId));
        Assert.Equal(1L, await fixture.CountAsync("SELECT count(*) FROM axis.process_paths WHERE process_instance_id = @id AND pass = 2 AND step IS NULL", ("id", instanceId)));
        var instance = await fixture.InstanceAsync(instanceId);
        Assert.Equal((ProcessStarts.Waiting, "checkLines"), (instance.State, instance.Step));
        Assert.Equal(
            1L,
            await fixture.CountAsync(
                """
                SELECT count(*) FROM axis.process_work_items i
                WHERE i.process_instance_id = @id AND i.kind = 'process.timer' AND i.path_id IS NULL AND i.revision = @revision
                  AND i.due_at - (SELECT ended_at FROM axis.process_paths WHERE process_instance_id = @id AND pass = 1) = interval '1 hour'
                """,
                ("id", instanceId),
                ("revision", instance.Revision)));
        Assert.Equal(1L, await fixture.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id", ("id", instanceId)));
        await using (var connection = await fixture.DataSource.OpenConnectionAsync(CancellationToken))
        {
            var dueAt = await InstanceQueries.TimerDueAtAsync(connection, instanceId, instance.Revision, CancellationToken);
            Assert.NotNull(dueAt);
            Assert.True(dueAt > DateTimeOffset.UtcNow.AddMinutes(50));
        }

        await MakeTimerDueAsync(instanceId);
        await fixture.RunUntilIdleAsync(CancellationToken);

        // The resume wrote no history row and no audit record of its own: the repeat's rows are waiting and next.
        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Completed)], await PassesAsync(instanceId));
        var outputs = (await fixture.HistoryAsync(instanceId)).Where(row => row.Step == "checkLines").Select(row => JsonNode.Parse(row.Output!)!.ToJsonString()).ToList();
        Assert.Equal(["{\"state\":\"waiting\"}", "{\"next\":\"done\"}"], outputs);
        Assert.Equal(
            1L,
            await fixture.CountAsync(
                "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action AND details ->> 'step' = 'checkLines'",
                ("id", instanceId),
                ("action", AuditActions.ProcessStepCompleted)));
    }

    [Fact]
    public async Task A_for_each_repeat_with_wait_between_starts_each_next_pass_only_from_its_timer()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/repeat-each-wait.json", Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e72", "RepeatEachWait", "\"forEach\": \"lines\", \"as\": \"line\", \"waitBetween\": \"PT1H\"", EndOnly)));
        var shipment = await fixture.InsertShipmentAsync(("A", 1), ("B", 1), ("C", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatEachWait", shipment, release, applicationModel: model);

        await fixture.RunUntilIdleAsync(CancellationToken);
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Waiting), (3, ProcessStarts.Waiting)], await PassesAsync(instanceId));
        Assert.Equal(1L, await TimerCountAsync(instanceId));

        await MakeTimerDueAsync(instanceId);
        await fixture.RunUntilIdleAsync(CancellationToken);
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Completed), (3, ProcessStarts.Waiting)], await PassesAsync(instanceId));
        Assert.Equal(ProcessStarts.Waiting, (await fixture.InstanceAsync(instanceId)).State);
        Assert.Equal(1L, await TimerCountAsync(instanceId));

        await MakeTimerDueAsync(instanceId);
        await fixture.RunUntilIdleAsync(CancellationToken);
        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Completed), (3, ProcessStarts.Completed)], await PassesAsync(instanceId));
        Assert.Equal(0L, await TimerCountAsync(instanceId));
    }

    [Fact]
    public async Task A_timer_resume_of_a_repeat_that_throws_cancels_the_due_pass_at_its_start_step_and_fails_the_instance_and_a_retry_runs_it_again()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            (
                "processes/repeat-until-wait-failure.json",
                Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e73", "RepeatUntilWaitFailure", "\"until\": \"title == 'x'\", \"maxPasses\": 3, \"waitBetween\": \"PT1H\"", MarkOnSecondPass)));
        var shipment = await fixture.InsertShipmentAsync(("A", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatUntilWaitFailure", shipment, release, applicationModel: model);
        await fixture.RunUntilIdleAsync(CancellationToken);
        await MakeTimerDueAsync(instanceId);

        // The resume starts pass 2 and queues its step item. The trigger refuses that item, so the resume throws.
        await fixture.ScalarAsync(
            $$"""
            CREATE FUNCTION axis.test_injected_pass_start_failure() RETURNS trigger LANGUAGE plpgsql AS $body$
            BEGIN
                IF NEW.kind = 'process.step' AND NEW.path_id IS NOT NULL AND NEW.process_instance_id = '{{instanceId}}' THEN
                    RAISE EXCEPTION 'injected pass start failure';
                END IF;
                RETURN NEW;
            END
            $body$;
            CREATE TRIGGER test_injected_pass_start_failure BEFORE INSERT ON axis.process_work_items
                FOR EACH ROW EXECUTE FUNCTION axis.test_injected_pass_start_failure();
            """);
        try
        {
            await fixture.RunUntilIdleAsync(CancellationToken);
        }
        finally
        {
            await fixture.ScalarAsync(
                """
                DROP TRIGGER test_injected_pass_start_failure ON axis.process_work_items;
                DROP FUNCTION axis.test_injected_pass_start_failure();
                """);
        }

        Assert.Equal((ProcessStarts.Failed, "checkLines", true), await StateStepEndedAsync(instanceId));
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Cancelled)], await PassesAsync(instanceId));
        Assert.Equal("check", await fixture.ScalarAsync("SELECT step FROM axis.process_paths WHERE process_instance_id = @id AND pass = 2", ("id", instanceId)));
        Assert.Equal(1L, await ActionCountAsync(instanceId, AuditActions.ProcessFailed));

        await fixture.RetryAsync("RepeatUntilWaitFailure", instanceId, model, CancellationToken);
        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Completed)], await PassesAsync(instanceId));
    }

    [Fact]
    public async Task A_for_each_repeat_over_more_items_than_max_repeat_items_fails_its_step_with_the_problem_limit_and_starts_no_path()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/repeat-items-limit.json", Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e41", "RepeatItemsLimit", body: EndOnly)));
        var shipment = await fixture.InsertShipmentAsync(("A", 1), ("B", 1), ("C", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatItemsLimit", shipment, release, applicationModel: model);

        await using (var worker = fixture.CreateWorker(("Worker:MaxRepeatItems", "2")))
        {
            while (await fixture.RunNextStepAsync(worker, CancellationToken))
            {
            }
        }

        Assert.Equal((ProcessStarts.Failed, "checkLines", true), await StateStepEndedAsync(instanceId));
        Assert.Equal(0L, await PathCountAsync(instanceId));
        var row = Assert.Single(await fixture.HistoryAsync(instanceId));
        Assert.Contains("\"code\": \"limit\"", row.Problem, StringComparison.Ordinal);
        Assert.Equal("The repeat 'checkLines' would pass the limit Worker:MaxRepeatItems of 2 items.", row.Error);
    }

    [Fact]
    public async Task A_times_repeat_over_more_passes_than_max_repeat_passes_fails_its_step_with_the_problem_limit_and_starts_no_path()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/repeat-passes-limit.json", Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e42", "RepeatPassesLimit", "\"times\": \"3\"", EndOnly)));
        var shipment = await fixture.InsertShipmentAsync(("A", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatPassesLimit", shipment, release, applicationModel: model);

        await using (var worker = fixture.CreateWorker(("Worker:MaxRepeatPasses", "2")))
        {
            while (await fixture.RunNextStepAsync(worker, CancellationToken))
            {
            }
        }

        Assert.Equal((ProcessStarts.Failed, "checkLines", true), await StateStepEndedAsync(instanceId));
        Assert.Equal(0L, await PathCountAsync(instanceId));
        var row = Assert.Single(await fixture.HistoryAsync(instanceId));
        Assert.Contains("\"code\": \"limit\"", row.Problem, StringComparison.Ordinal);
        Assert.Equal("The repeat 'checkLines' would pass the limit Worker:MaxRepeatPasses of 2 passes.", row.Error);
    }

    [Fact]
    public async Task A_repeat_whose_items_and_passes_fit_under_the_repeat_limits_runs_to_its_next()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/repeat-limits-allowed.json", Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e43", "RepeatLimitsAllowed")));
        var shipment = await fixture.InsertShipmentAsync(("A", 1), ("B", 1), ("C", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatLimitsAllowed", shipment, release, applicationModel: model);

        await using (var worker = fixture.CreateWorker(("Worker:MaxRepeatItems", "3"), ("Worker:MaxRepeatPasses", "3")))
        {
            while (await fixture.RunNextStepAsync(worker, CancellationToken))
            {
            }
        }

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Completed), (3, ProcessStarts.Completed)], await PassesAsync(instanceId));
        Assert.DoesNotContain(await fixture.HistoryAsync(instanceId), row => row.Error is not null);
    }

    [Fact]
    public async Task A_task_in_a_repeat_body_belongs_to_its_pass_and_its_answer_starts_the_next_pass()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/repeat-task.json", Lines("1d6b3f84-2a09-4c75-b8e1-9f4a7c0d5e28", "RepeatTask", body: TaskBody, start: "reviewLine")));
        var shipment = await fixture.InsertShipmentAsync(("A", 1), ("B", 1));
        var instanceId = await fixture.StartOnSubjectAsync("RepeatTask", shipment, release, applicationModel: model);

        await fixture.RunUntilIdleAsync(CancellationToken);

        var first = Assert.Single(await fixture.TasksAsync(instanceId));
        Assert.Equal(1, await TaskPassAsync(first.Id));
        Assert.Equal([(1, ProcessStarts.Waiting), (2, ProcessStarts.Waiting)], await PassesAsync(instanceId));

        // The second pass has no step yet, so it has no task until the first pass ends.
        var denied = await fixture.AnswerAndCommitAsync(model, release, first.Id, "carl", "approve", CancellationToken);
        Assert.Equal(TaskCompletionOutcome.Denied, denied.Outcome);
        var answered = await fixture.AnswerAndCommitAsync(model, release, first.Id, "maria", "approve", CancellationToken);
        Assert.Equal(TaskCompletionOutcome.Completed, answered.Outcome);
        await fixture.RunUntilIdleAsync(CancellationToken);

        var tasks = await fixture.TasksAsync(instanceId);
        Assert.Equal(2, tasks.Count);
        var second = tasks[1];
        Assert.Equal(2, await TaskPassAsync(second.Id));
        Assert.Equal((ProcessStarts.Waiting, "checkLines"), await StateAndStepAsync(instanceId));
        await fixture.AnswerAndCommitAsync(model, release, second.Id, "maria", "approve", CancellationToken);
        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal((ProcessStarts.Completed, "done", true), await StateStepEndedAsync(instanceId));
        Assert.Equal([(1, ProcessStarts.Completed), (2, ProcessStarts.Completed)], await PassesAsync(instanceId));
    }

    /// <summary>Starts <c>RepeatNoSubject</c> with <paramref name="days"/> as the only parameter and commits it.</summary>
    private async Task<Guid> StartWithoutSubjectAsync(ApplicationModel model, Guid releaseId, long days)
    {
        Assert.True(model.TryGetProcess("RepeatNoSubject", out var process));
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
        await transaction.CommitAsync(CancellationToken);
        Assert.Equal(ProcessStartOutcome.Started, result.Outcome);
        return instanceId;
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

    private Task<long> TimerCountAsync(Guid instanceId) =>
        fixture.CountAsync("SELECT count(*) FROM axis.process_work_items WHERE process_instance_id = @id AND kind = 'process.timer'", ("id", instanceId));

    /// <summary>Makes the timer items of the instance due now.</summary>
    private async Task MakeTimerDueAsync(Guid instanceId) =>
        await fixture.ScalarAsync("UPDATE axis.process_work_items SET due_at = now() WHERE process_instance_id = @id AND kind = 'process.timer' RETURNING 1", ("id", instanceId));

    private Task<long> ActionCountAsync(Guid instanceId, string action) =>
        fixture.CountAsync(
            "SELECT count(*) FROM axis.audit_records WHERE process_instance_id = @id AND action = @action",
            ("id", instanceId),
            ("action", action));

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

    /// <summary>The pass and the decision of each history row of <paramref name="step"/>, in pass order.</summary>
    private async Task<IReadOnlyList<(int Pass, string Decision)>> DecisionsAsync(Guid instanceId, string step)
    {
        await using var command = fixture.DataSource.CreateCommand(
            "SELECT pass, decision FROM axis.process_step_history WHERE process_instance_id = @id AND step = @step ORDER BY pass");
        command.Parameters.AddWithValue("id", instanceId);
        command.Parameters.AddWithValue("step", step);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var rows = new List<(int, string)>();
        while (await reader.ReadAsync(CancellationToken))
        {
            rows.Add((reader.GetInt32(0), reader.GetString(1)));
        }

        return rows;
    }

    /// <summary>The <c>pass</c> of each history row of <paramref name="step"/>, in the order of the rows, null for a row of the root path.</summary>
    private async Task<IReadOnlyList<int?>> PassesOfStepAsync(Guid instanceId, string step)
    {
        await using var command = fixture.DataSource.CreateCommand(
            "SELECT pass FROM axis.process_step_history WHERE process_instance_id = @id AND step = @step ORDER BY started_at, finished_at");
        command.Parameters.AddWithValue("id", instanceId);
        command.Parameters.AddWithValue("step", step);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var rows = new List<int?>();
        while (await reader.ReadAsync(CancellationToken))
        {
            rows.Add(reader.IsDBNull(0) ? null : reader.GetInt32(0));
        }

        return rows;
    }

    private async Task<JsonNode?> VariablesAsync(Guid instanceId) =>
        JsonNode.Parse((string)(await fixture.ScalarAsync("SELECT variables::text FROM axis.process_instances WHERE id = @id", ("id", instanceId)))!);

    /// <summary>The pass and the JSON type of the <c>gathered</c> value of each path, in pass order, null for a SQL null.</summary>
    private async Task<IReadOnlyList<(int Pass, string? Type)>> GatheredTypesAsync(Guid instanceId)
    {
        await using var command = fixture.DataSource.CreateCommand("SELECT pass, jsonb_typeof(gathered) FROM axis.process_paths WHERE process_instance_id = @id ORDER BY pass");
        command.Parameters.AddWithValue("id", instanceId);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var rows = new List<(int, string?)>();
        while (await reader.ReadAsync(CancellationToken))
        {
            rows.Add((reader.GetInt32(0), reader.IsDBNull(1) ? null : reader.GetString(1)));
        }

        return rows;
    }

    private async Task<int?> TaskPassAsync(Guid taskId) =>
        await fixture.ScalarAsync("SELECT pass FROM axis.process_tasks WHERE id = @id", ("id", taskId)) as int?;
}
