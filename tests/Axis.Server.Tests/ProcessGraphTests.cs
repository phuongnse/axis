using System.Text.Json;
using Axis.Configuration.Model;
using Axis.Configuration.Resources;
using Axis.Server.Processes;

namespace Axis.Server.Tests;

/// <summary>The graph the instance detail shows for a process: each step has a type and its transitions.</summary>
public sealed class ProcessGraphTests
{
    [Fact]
    public void A_sub_process_step_is_an_operation_step_with_one_transition_to_its_next_step()
    {
        var model = new ProcessModel
        {
            Id = Guid.Parse("77777777-7777-4777-8777-777777777701"),
            Name = "OrderReview",
            Title = new TextReference("order.title"),
            File = "processes/order-review.json",
            Start = "fulfil",
            Steps =
            [
                new SubProcessStepModel("fulfil", Guid.Parse("77777777-7777-4777-8777-777777777702"), "Fulfilment", null, [], "done"),
                new EndStepModel("done"),
            ],
        };

        var graph = ProcessInspectionEndpoints.Graph(model, []);

        Assert.Equal("fulfil", graph.Start);
        Assert.Equal(
            [
                new ProcessGraphStep("fulfil", "operation", null, null, null, [new ProcessGraphTransition("done", null, null, null, null)]),
                new ProcessGraphStep("done", "end", null, null, null, []),
            ],
            graph.Steps,
            new GraphStepComparer());
    }

    [Fact]
    public void A_set_variables_step_is_an_operation_step_with_one_transition_to_its_next_step()
    {
        var model = new ProcessModel
        {
            Id = Guid.Parse("77777777-7777-4777-8777-777777777721"),
            Name = "OrderReview",
            Title = new TextReference("order.title"),
            File = "processes/order-review.json",
            Start = "record",
            Steps =
            [
                new SetVariablesStepModel("record", [], "done"),
                new EndStepModel("done"),
            ],
        };

        var graph = ProcessInspectionEndpoints.Graph(model, []);

        Assert.Equal(
            [
                new ProcessGraphStep("record", "operation", null, null, null, [new ProcessGraphTransition("done", null, null, null, null)]),
                new ProcessGraphStep("done", "end", null, null, null, []),
            ],
            graph.Steps,
            new GraphStepComparer());
    }

    [Fact]
    public void A_wait_event_step_has_a_transition_to_its_next_step_and_one_marked_timeout()
    {
        var model = new ProcessModel
        {
            Id = Guid.Parse("77777777-7777-4777-8777-777777777703"),
            Name = "OrderReview",
            Title = new TextReference("order.title"),
            File = "processes/order-review.json",
            Start = "wait",
            Steps =
            [
                new WaitEventStepModel("wait", [new WaitEventEntryModel("OrderPlaced", null, "done")], new WaitTimeoutModel(TimeSpan.FromDays(2), "P2D", "expired")),
                new EndStepModel("done"),
                new EndStepModel("expired"),
            ],
        };

        var graph = ProcessInspectionEndpoints.Graph(model, []);

        Assert.Equal(
            [
                new ProcessGraphStep(
                    "wait",
                    "waitEvent",
                    null,
                    "OrderPlaced",
                    null,
                    [new ProcessGraphTransition("done", null, null, null, null), new ProcessGraphTransition("expired", "timeout", null, null, "P2D")]),
                new ProcessGraphStep("done", "end", null, null, null, []),
                new ProcessGraphStep("expired", "end", null, null, null, []),
            ],
            graph.Steps,
            new GraphStepComparer());
    }

    [Fact]
    public void A_wait_event_step_without_a_timeout_has_one_transition()
    {
        var model = new ProcessModel
        {
            Id = Guid.Parse("77777777-7777-4777-8777-777777777704"),
            Name = "OrderReview",
            Title = new TextReference("order.title"),
            File = "processes/order-review.json",
            Start = "wait",
            Steps = [new WaitEventStepModel("wait", [new WaitEventEntryModel("OrderPlaced", null, "done")], null), new EndStepModel("done")],
        };

        var graph = ProcessInspectionEndpoints.Graph(model, []);

        Assert.Equal([new ProcessGraphTransition("done", null, null, null, null)], graph.Steps[0].Transitions);
    }

    [Fact]
    public void A_step_that_is_not_a_task_gives_its_own_label_key()
    {
        var model = new ProcessModel
        {
            Id = Guid.Parse("77777777-7777-4777-8777-777777777705"),
            Name = "OrderReview",
            Title = new TextReference("order.title"),
            File = "processes/order-review.json",
            Start = "pause",
            Steps =
            [
                new TimerStepModel("pause", TimeSpan.FromHours(1), null, "wait") { Label = new TextReference("step.pause") },
                new WaitEventStepModel("wait", [new WaitEventEntryModel("OrderPlaced", null, "done")], null) { Label = new TextReference("step.wait") },
                new EndStepModel("done") { Label = new TextReference("step.done") },
            ],
        };

        var graph = ProcessInspectionEndpoints.Graph(model, []);

        Assert.Equal(["step.pause", "step.wait", "step.done"], graph.Steps.Select(step => step.LabelKey));
        Assert.Null(graph.Steps[1].EventLabelKey);
    }

    [Fact]
    public void A_wait_event_and_a_raise_event_step_give_the_event_name_and_the_key_of_its_label()
    {
        var model = new ProcessModel
        {
            Id = Guid.Parse("77777777-7777-4777-8777-777777777706"),
            Name = "OrderReview",
            Title = new TextReference("order.title"),
            File = "processes/order-review.json",
            Start = "wait",
            Steps =
            [
                new WaitEventStepModel("wait", [new WaitEventEntryModel("ordershipped", null, "raise")], null),
                new RaiseEventStepModel("raise", "OrderPlaced", [], "done"),
                new EndStepModel("done"),
            ],
        };
        var events = new List<EventModel> { Event("OrderShipped", "events.shipped"), Event("OrderPlaced", null) };

        var graph = ProcessInspectionEndpoints.Graph(model, events);

        Assert.Equal(
            [
                new ProcessGraphStep("wait", "waitEvent", null, "ordershipped", "events.shipped", [new ProcessGraphTransition("raise", null, null, null, null)]),
                new ProcessGraphStep("raise", "operation", null, "OrderPlaced", null, [new ProcessGraphTransition("done", null, null, null, null)]),
                new ProcessGraphStep("done", "end", null, null, null, []),
            ],
            graph.Steps,
            new GraphStepComparer());
    }

    [Fact]
    public void A_wait_event_step_with_two_entries_has_no_event_and_one_transition_per_entry_then_the_timeout()
    {
        var model = new ProcessModel
        {
            Id = Guid.Parse("77777777-7777-4777-8777-777777777707"),
            Name = "OrderReview",
            Title = new TextReference("order.title"),
            File = "processes/order-review.json",
            Start = "wait",
            Steps =
            [
                new WaitEventStepModel(
                    "wait",
                    [new WaitEventEntryModel("OrderShipped", null, "shipped"), new WaitEventEntryModel("OrderPlaced", null, "placed")],
                    new WaitTimeoutModel(TimeSpan.FromDays(2), "P2D", "expired")),
                new EndStepModel("shipped"),
                new EndStepModel("placed"),
                new EndStepModel("expired"),
            ],
        };
        var events = new List<EventModel> { Event("OrderShipped", "events.shipped"), Event("OrderPlaced", null) };

        var graph = ProcessInspectionEndpoints.Graph(model, events);

        Assert.Equal(
            new ProcessGraphStep(
                "wait",
                "waitEvent",
                null,
                null,
                null,
                [
                    new ProcessGraphTransition("shipped", "event:OrderShipped", null, "events.shipped", null),
                    new ProcessGraphTransition("placed", "event:OrderPlaced", null, null, null),
                    new ProcessGraphTransition("expired", "timeout", null, null, "P2D"),
                ]),
            graph.Steps[0],
            new GraphStepComparer());
    }

    [Fact]
    public void A_parallel_block_is_followed_by_the_steps_of_its_branches_and_of_a_repeat_inside_one()
    {
        var model = BlockProcess(namesCompletion: false);

        var graph = ProcessInspectionEndpoints.Graph(model, []);

        Assert.Equal(["reviews", "legal-check", "rounds", "check", "rounds-end", "finance-check", "done"], graph.Steps.Select(step => step.Name));
        Assert.Equal(["parallel", "task", "repeat", "operation", "end", "task", "end"], graph.Steps.Select(step => step.Type));
        Assert.Equal([null, "reviews", "reviews", "rounds", "rounds", "reviews", null], graph.Steps.Select(step => step.Block));
        Assert.Equal([null, "legal", "legal", null, null, "finance", null], graph.Steps.Select(step => step.Branch));
        Assert.Equal([new ProcessGraphTransition("done", null, null, null, null)], graph.Steps[0].Transitions);
        Assert.Equal([new ProcessGraphTransition("done", null, null, null, null)], graph.Steps[2].Transitions);
    }

    [Fact]
    public void A_parallel_block_that_names_no_rule_has_no_completion_and_one_that_does_has_its_rule_and_count()
    {
        var unnamed = ProcessInspectionEndpoints.Graph(BlockProcess(namesCompletion: false), []);
        var named = ProcessInspectionEndpoints.Graph(BlockProcess(namesCompletion: true), []);

        Assert.Null(unnamed.Steps[0].Completion);
        Assert.Equal(new ProcessGraphCompletion("count", 2), named.Steps[0].Completion);
        Assert.All(named.Steps.Skip(1), step => Assert.Null(step.Completion));
    }

    [Fact]
    public void A_task_for_several_people_has_its_completion_without_a_count_unless_the_rule_counts()
    {
        var model = new ProcessModel
        {
            Id = Guid.Parse("77777777-7777-4777-8777-777777777732"),
            Name = "OrderReview",
            Title = new TextReference("order.title"),
            File = "processes/order-review.json",
            Start = "vote",
            Steps =
            [
                TaskStep("vote", "done") with { Completion = new TaskCompletionModel(TaskCompletionRules.Majority, null, "approved") },
                TaskStep("quorum", "done") with { Completion = new TaskCompletionModel(TaskCompletionRules.Count, 3, "approved") },
                TaskStep("single", "done"),
                new EndStepModel("done"),
            ],
        };

        var graph = ProcessInspectionEndpoints.Graph(model, []);

        Assert.Equal(new ProcessGraphCompletion("majority", null), graph.Steps[0].Completion);
        Assert.Equal(new ProcessGraphCompletion("count", 3), graph.Steps[1].Completion);
        Assert.Null(graph.Steps[2].Completion);
        Assert.Equal("""{"rule":"majority"}""", JsonSerializer.Serialize(graph.Steps[0].Completion, JsonSerializerOptions.Web));
    }

    [Fact]
    public void Each_on_error_entry_adds_an_error_transition_after_the_step_own_transitions()
    {
        var model = new ProcessModel
        {
            Id = Guid.Parse("77777777-7777-4777-8777-777777777733"),
            Name = "OrderReview",
            Title = new TextReference("order.title"),
            File = "processes/order-review.json",
            Start = "fulfil",
            Steps =
            [
                new SubProcessStepModel("fulfil", Guid.Parse("77777777-7777-4777-8777-777777777734"), "Fulfilment", null, [], "done")
                {
                    OnError = [new StepErrorModel("call", "failed"), new StepErrorModel("limit", "failed")],
                },
                new EndStepModel("done"),
                new EndStepModel("failed"),
            ],
        };

        var graph = ProcessInspectionEndpoints.Graph(model, []);

        Assert.Equal(
            [
                new ProcessGraphTransition("done", null, null, null, null),
                new ProcessGraphTransition("failed", "error:call", null, null, null),
                new ProcessGraphTransition("failed", "error:limit", null, null, null),
            ],
            graph.Steps[0].Transitions);
    }

    // A parallel block "reviews" with a branch "legal" that holds a task and a repeat, and a branch "finance" with a task.
    private static ProcessModel BlockProcess(bool namesCompletion) => new()
    {
        Id = Guid.Parse("77777777-7777-4777-8777-777777777731"),
        Name = "OrderReview",
        Title = new TextReference("order.title"),
        File = "processes/order-review.json",
        Start = "reviews",
        Steps =
        [
            new ParallelStepModel(
                "reviews",
                [
                    new ParallelBranchModel(
                        "legal",
                        null,
                        "legal-check",
                        [
                            TaskStep("legal-check", "rounds"),
                            new RepeatStepModel("rounds", "times", null, null, null, null, null, null, "check", [new OperationStepModel("check", "updateRecord", [], "rounds-end"), new EndStepModel("rounds-end")], null, null, null, null, "done"),
                        ]),
                    new ParallelBranchModel("finance", null, "finance-check", [TaskStep("finance-check", "done")]),
                ],
                new ParallelCompletionModel(namesCompletion ? "count" : "all", namesCompletion ? 2 : null, null),
                "done")
            {
                NamesCompletion = namesCompletion,
            },
            new EndStepModel("done"),
        ],
    };

    private static TaskStepModel TaskStep(string name, string next) => new(
        name,
        new TaskAssigneeModel(null, "reviewer"),
        new FormReference(Guid.Parse("77777777-7777-4777-8777-777777777735"), "Review"),
        null,
        [new TaskOutcomeModel("approved", new TextReference("outcome.approved"), next)],
        null,
        [])
    {
        Label = new TextReference("step." + name),
    };

    private static EventModel Event(string name, string? labelKey) => new()
    {
        Id = Guid.Parse("77777777-7777-4777-8777-777777777710"),
        Name = name,
        Label = labelKey is null ? null : new TextReference(labelKey),
        File = $"events/{name.ToLowerInvariant()}.json",
        Entity = new EntityReference(Guid.Parse("77777777-7777-4777-8777-777777777711"), "Order"),
        Fields = [],
    };

    // The records hold lists, which a record compares by reference, so the steps are compared by their parts.
    private sealed class GraphStepComparer : IEqualityComparer<ProcessGraphStep>
    {
        public bool Equals(ProcessGraphStep? x, ProcessGraphStep? y) =>
            x is not null && y is not null
            && (x.Name, x.Type, x.LabelKey, x.Event, x.EventLabelKey, x.Block, x.Branch, x.Completion) == (y.Name, y.Type, y.LabelKey, y.Event, y.EventLabelKey, y.Block, y.Branch, y.Completion)
            && x.Transitions.SequenceEqual(y.Transitions);

        public int GetHashCode(ProcessGraphStep obj) => obj.Name.GetHashCode(StringComparison.Ordinal);
    }
}
