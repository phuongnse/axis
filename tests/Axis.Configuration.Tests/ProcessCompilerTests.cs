using Axis.Configuration.Compilation;
using Axis.Configuration.Diagnostics;
using Axis.Configuration.Model;
using Axis.Configuration.Resources;
using Axis.Expressions.Diagnostics;
using Axis.Expressions.Evaluation;
using Axis.Expressions.Typing;

namespace Axis.Configuration.Tests;

public sealed class ProcessCompilerTests
{
    private const string OrderId = "11111111-1111-4111-8111-111111111111";
    private const string ProcessId = "77777777-7777-4777-8777-777777777701";
    private const string OrderReviewFormId = "99999999-9999-4999-8999-999999999901";
    private const string PurchasingId = "33333333-3333-4333-8333-333333333301";

    /// <summary>
    /// The connector <c>Purchasing</c>, whose POST operation <c>createOrder</c> takes the required
    /// inputs <c>reference</c> (text) and <c>amount</c> (decimal) and the optional <c>note</c> (text),
    /// and gives the outputs <c>orderNumber</c> (text), <c>flag</c> (boolean) and <c>count</c> (integer).
    /// </summary>
    private const string Purchasing = $$"""
        { "id": "{{PurchasingId}}", "kind": "connector", "name": "Purchasing", "formatVersion": 1,
          "baseUrl": { "binding": "PurchasingUrl" },
          "operations": [
            { "name": "createOrder", "method": "POST", "path": "/orders",
              "input": [
                { "name": "reference", "type": "text", "required": true },
                { "name": "amount", "type": "decimal", "required": true },
                { "name": "note", "type": "text" }
              ],
              "output": [
                { "name": "orderNumber", "type": "text" },
                { "name": "flag", "type": "boolean" },
                { "name": "count", "type": "integer" }
              ] }
          ] }
        """;

    /// <summary>The event <c>OrderPlaced</c> about an <c>Order</c>, with the payload fields <c>amount</c> (decimal) and <c>status</c> (text).</summary>
    private const string OrderPlaced = """
        { "id": "12121212-1212-4212-8212-121212121201", "kind": "event", "name": "OrderPlaced", "formatVersion": 1, "entity": "Order",
          "fields": [ { "name": "amount", "type": "decimal" }, { "name": "status", "type": "text" } ] }
        """;

    /// <summary>The event <c>OrderShipped</c> about an <c>Order</c>, with the payload field <c>carrier</c> (text).</summary>
    private const string OrderShipped = """
        { "id": "12121212-1212-4212-8212-121212121203", "kind": "event", "name": "OrderShipped", "formatVersion": 1, "entity": "Order",
          "fields": [ { "name": "carrier", "type": "text" } ] }
        """;

    /// <summary>
    /// The entity <c>Note</c> with a <c>ticket</c> reference to <c>Customer</c>, a required <c>text</c>, a
    /// <c>kind</c> with a default and an <c>author</c> that the server sets to the creator.
    /// </summary>
    private const string Note = """
        { "id": "11111111-1111-4111-8111-111111111114", "kind": "entity", "name": "Note", "formatVersion": 1,
          "fields": [
            { "name": "ticket", "type": "reference", "target": "Customer" },
            { "name": "text", "type": "text", "required": true },
            { "name": "kind", "type": "text", "default": "'note'" },
            { "name": "author", "type": "text", "creator": true }
          ] }
        """;

    private const string CallCreateOrder = """ "connector": { "name": "Purchasing", "operation": "createOrder" }, """;
    private const string CreateOrderInput = """ "input": { "reference": "status", "amount": "amount" }, """;

    private const string Texts = """
        { "id": "55555555-5555-4555-8555-555555555555", "kind": "text", "name": "TextsEn", "formatVersion": 1, "locale": "en",
          "texts": {
            "order.big": "Large order",
            "order.cannotStart": "This order cannot be started.",
            "order.pause": "Cooling off",
            "order.review": "Review the order",
            "order.title": "Order review",
            "role.finance": "Finance",
            "task.approve": "Approve",
            "task.reject": "Reject"
          } }
        """;

    private const string NeedsReview = """
        { "id": "66666666-6666-4666-8666-666666666601", "kind": "rule", "name": "NeedsReview", "formatVersion": 1,
          "parameters": [{ "name": "total", "type": "decimal" }], "resultType": "boolean", "expression": "total >= 10000" }
        """;

    private const string ReviewSteps = """
        [
          { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "NeedsReview(amount)", "next": "big" }], "otherwise": "small" },
          { "name": "big", "type": "end" },
          { "name": "small", "type": "end" }
        ]
        """;

    [Fact]
    public void A_process_with_a_decision_that_calls_a_threshold_rule_compiles_into_the_model()
    {
        using var folder = Folder(Process("Order", ReviewSteps, startCondition: "status is null"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        Assert.True(result.Model.TryGetProcess("orderReview", out var process));
        Assert.Equal(
            (Guid.Parse(ProcessId), "OrderReview", "processes/order-review.json", new EntityReference(Guid.Parse(OrderId), "Order"), "check"),
            (process.Id, process.Name, process.File, process.Entity, process.Start));
        Assert.Equal(new TextReference("order.title"), process.Title);
        Assert.NotNull(process.StartCondition);
        Assert.Equal("status is null", process.StartCondition.Expression.Expression);
        Assert.Equal(new TextReference("order.cannotStart"), process.StartCondition.Message);

        Assert.Equal(["check", "big", "small"], process.Steps.Select(step => step.Name));
        var check = Assert.IsType<DecisionStepModel>(process.Steps[0]);
        var branch = Assert.Single(check.Branches);
        Assert.Equal(("NeedsReview(amount)", "big", "small"), (branch.When.Expression, branch.Next, check.Otherwise));
        Assert.Equal(true, Evaluate(branch.When, 10000m));
        Assert.Equal(false, Evaluate(branch.When, 9999.99m));
        Assert.IsType<EndStepModel>(process.Steps[1]);
        Assert.IsType<EndStepModel>(process.Steps[2]);
        Assert.True(process.TryGetStep("BIG", out var big));
        Assert.Equal("big", big.Name);
    }

    [Fact]
    public void A_process_without_a_subject_compiles_a_decision_over_a_parameter_and_a_rule_call()
    {
        using var folder = Folder(SubjectlessProcess("""[{ "name": "limit", "type": "decimal" }]""", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "NeedsReview(limit)", "next": "big" }], "otherwise": "small" },
              { "name": "big", "type": "end" },
              { "name": "small", "type": "end" }
            ]
            """));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var process = Assert.Single(result.Model.Processes);
        Assert.Null(process.Entity);
        Assert.Equal([new ProcessParameterModel("limit", FieldType.Decimal)], process.Parameters);
        var check = Assert.IsType<DecisionStepModel>(process.Steps[0]);
        Assert.Equal("NeedsReview(limit)", Assert.Single(check.Branches).When.Expression);
    }

    [Fact]
    public void A_process_without_a_subject_checks_connector_inputs_over_its_parameters()
    {
        using var folder = Folder(
            SubjectlessProcess("""[{ "name": "reference", "type": "text" }, { "name": "limit", "type": "decimal" }]""", $$"""
                [
                  { "name": "call", "type": "operation", "operation": "callConnector", {{CallCreateOrder}}
                    "input": { "reference": "reference", "amount": "limit * 2" }, "next": "done" },
                  { "name": "done", "type": "end" }
                ]
                """, start: "call"),
            Purchasing);

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var call = Assert.IsType<CallConnectorStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Equal(["reference", "amount"], call.Input.Select(input => input.Input));
        Assert.Empty(call.Output);
    }

    [Fact]
    public void A_process_without_a_subject_sees_no_field_and_no_id()
    {
        using var folder = Folder(SubjectlessProcess("""[{ "name": "limit", "type": "decimal" }]""", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "amount > limit", "next": "big" }], "otherwise": "small" },
              { "name": "big", "type": "end" },
              { "name": "small", "type": "end" }
            ]
            """, startCondition: "id is not null"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Equal(
            [("/startCondition/expression", ExpressionDiagnosticCodes.UnknownName), ("/steps/0/branches/0/when", ExpressionDiagnosticCodes.UnknownName)],
            result.Diagnostics.Select(diagnostic => (diagnostic.Path, diagnostic.Code)));
    }

    [Fact]
    public void A_process_with_both_an_entity_and_parameters_is_reported_at_the_parameters()
    {
        using var folder = Folder($$"""
            { "id": "{{ProcessId}}", "kind": "process", "name": "OrderReview", "title": { "textKey": "order.title" }, "formatVersion": 1,
              "entity": "Order", "parameters": [{ "name": "limit", "type": "decimal" }], "start": "check", "steps": {{ReviewSteps}} }
            """);

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidProcessSubject, "/parameters"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void A_process_with_neither_an_entity_nor_parameters_is_reported_once_at_the_root()
    {
        using var folder = Folder($$"""
            { "id": "{{ProcessId}}", "kind": "process", "name": "OrderReview", "title": { "textKey": "order.title" }, "formatVersion": 1,
              "start": "check", "steps": {{ReviewSteps}} }
            """);

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidProcessSubject, ""), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void A_process_parameter_name_repeated_ignoring_letter_case_is_reported_at_the_repeat()
    {
        using var folder = Folder(SubjectlessProcess(
            """[{ "name": "DailyJob", "type": "text" }, { "name": "limit", "type": "decimal" }, { "name": "dailyjob", "type": "integer" }]""",
            """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "limit > 0", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.DuplicateProcessParameter, "/parameters/2/name", "The parameter name 'dailyjob' is already used by parameter 'DailyJob' at '/parameters/0'."),
            (diagnostic.Code, diagnostic.Path, diagnostic.Message));
    }

    [Fact]
    public void A_task_step_in_a_process_without_a_subject_is_reported_at_its_type_and_not_checked_further()
    {
        using var folder = Folder(SubjectlessProcess(
            """[{ "name": "limit", "type": "decimal" }]""",
            TaskSteps(assignee: """{ "user": "nope" }""", form: "Missing"),
            start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.StepNeedsSubject, "/steps/0/type"), (diagnostic.Code, diagnostic.Path));
    }

    [Theory]
    [InlineData("updateRecord", """ "set": { "status": "'x'" }, """)]
    [InlineData("raiseEvent", """ "event": "OrderPlaced", "fields": {}, """)]
    public void An_update_or_raise_event_step_in_a_process_without_a_subject_is_reported_at_its_operation(string operation, string properties)
    {
        using var folder = Folder(SubjectlessProcess(
            """[{ "name": "limit", "type": "decimal" }]""",
            $$"""
            [
              { "name": "act", "type": "operation", "operation": "{{operation}}", {{properties}} "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """,
            start: "act"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.StepNeedsSubject, "/steps/0/operation"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void A_connector_output_in_a_process_without_a_subject_is_reported_at_the_output()
    {
        using var folder = Folder(
            SubjectlessProcess("""[{ "name": "reference", "type": "text" }]""", $$"""
                [
                  { "name": "call", "type": "operation", "operation": "callConnector", {{CallCreateOrder}}
                    "input": { "reference": "reference", "amount": "1" }, "output": { "orderNumber": "number" }, "next": "done" },
                  { "name": "done", "type": "end" }
                ]
                """, start: "call"),
            Purchasing);

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.StepNeedsSubject, "/steps/0/output"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void Transitions_resolve_ignoring_letter_case_to_the_declared_step_name()
    {
        using var folder = Folder(Process("order", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "amount > 0", "next": "DONE" }], "otherwise": "Done" },
              { "name": "done", "type": "end" }
            ]
            """, start: "CHECK"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var process = Assert.Single(result.Model.Processes);
        Assert.Equal(("Order", "check"), (process.Entity!.Name, process.Start));
        var check = Assert.IsType<DecisionStepModel>(process.Steps[0]);
        Assert.Equal(("done", "done"), (check.Branches[0].Next, check.Otherwise));
    }

    [Fact]
    public void A_branch_without_a_name_is_a_schema_violation_at_its_branch()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "high", "when": "amount > 100", "next": "done" }, { "when": "amount > 0", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Contains(result.Diagnostics, diagnostic => (diagnostic.Code, diagnostic.Path) == (DiagnosticCodes.SchemaViolation, "/steps/0/branches/1"));
        Assert.All(result.Diagnostics, diagnostic => Assert.Equal(DiagnosticCodes.SchemaViolation, diagnostic.Code));
        Assert.Null(result.Model);
    }

    [Fact]
    public void Two_branches_with_the_same_name_ignoring_letter_case_are_a_duplicate_on_the_later_branch()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "high", "when": "amount > 100", "next": "done" }, { "name": "HIGH", "when": "amount > 0", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.DuplicateProcessElementName, "/steps/0/branches/1/name", "The branch name 'HIGH' is already used by the branch at '/steps/0/branches/0'."),
            (diagnostic.Code, diagnostic.Path, diagnostic.Message));
        Assert.Null(result.Model);
    }

    [Fact]
    public void Branches_of_two_decisions_may_share_a_name()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "high", "when": "amount > 100", "next": "again" }], "otherwise": "done" },
              { "name": "again", "type": "decision", "branches": [{ "name": "high", "when": "amount > 200", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
    }

    [Fact]
    public void A_repeated_escalation_name_is_reported_in_a_process_without_a_subject()
    {
        using var folder = Folder(SubjectlessProcess(
            """[{ "name": "limit", "type": "decimal" }]""",
            TaskSteps(escalations: """[{ "name": "remind", "after": "P1D" }, { "name": "Remind", "after": "P2D" }]"""),
            start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Equal(
            [(DiagnosticCodes.StepNeedsSubject, "/steps/0/type"), (DiagnosticCodes.DuplicateProcessElementName, "/steps/0/escalations/1/name")],
            result.Diagnostics.Select(diagnostic => (diagnostic.Code, diagnostic.Path)).Order());
    }

    [Fact]
    public void Every_graph_error_of_a_process_is_reported_at_its_path_in_one_pass()
    {
        using var folder = Folder(Process("Nope", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "true", "next": "loopA" }], "otherwise": "missing" },
              { "name": "loopA", "type": "decision", "branches": [{ "name": "branch1", "when": "true", "next": "loopB" }], "otherwise": "loopB" },
              { "name": "loopB", "type": "decision", "branches": [{ "name": "branch1", "when": "true", "next": "loopA" }], "otherwise": "loopA" },
              { "name": "orphan", "type": "end" },
              { "name": "CHECK", "type": "end" }
            ]
            """));

        var result = ApplicationCompiler.Compile(folder.Path);

        // The duplicate 'CHECK' is not also unreachable, and 'check' leads to an unknown step, so it
        // is not also without an end. Each transition that closes the cycle is reported once.
        Assert.Equal(
            [
                (DiagnosticCodes.UnknownProcessEntity, "/entity", "The entity 'Nope' was not found. No loaded entity has that name."),
                (DiagnosticCodes.UnknownStep, "/steps/0/otherwise", "The step 'missing' was not found. No step of this process has that name."),
                (DiagnosticCodes.StepWithoutEnd, "/steps/1", "The step 'loopA' has no path to an 'end' step."),
                (DiagnosticCodes.StepWithoutEnd, "/steps/2", "The step 'loopB' has no path to an 'end' step."),
                (DiagnosticCodes.ProcessStepCycle, "/steps/2/branches/0/next", "Steps 'loopA' → 'loopB' → 'loopA' form a cycle with no waiting step, so the process would run for ever."),
                (DiagnosticCodes.UnreachableStep, "/steps/3", "The step 'orphan' cannot be reached from the start step 'check'."),
                (DiagnosticCodes.DuplicateStepName, "/steps/4/name", "The step name 'CHECK' is already used by step 'check' at '/steps/0'."),
            ],
            result.Diagnostics.Select(diagnostic => (diagnostic.Code, diagnostic.Path, diagnostic.Message)));
        Assert.All(result.Diagnostics, diagnostic => Assert.Equal(("processes/order-review.json", Guid.Parse(ProcessId)), (diagnostic.File, diagnostic.ResourceId)));
        Assert.Null(result.Model);
    }

    [Fact]
    public void An_unknown_start_step_is_reported_at_start_and_leaves_no_step_unreachable()
    {
        using var folder = Folder(Process("Order", ReviewSteps, start: "begin"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.UnknownStep, "/start"), (diagnostic.Code, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_cycle_through_a_task_compiles()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "review", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "user": "'u1'" }, "form": "OrderReview",
                "outcomes": [
                  { "name": "again", "label": { "textKey": "task.reject" }, "next": "prepare" },
                  { "name": "accept", "label": { "textKey": "task.approve" }, "next": "done" }
                ] },
              { "name": "prepare", "type": "operation", "operation": "updateRecord", "set": { "status": "'Reopened'" }, "next": "review" },
              { "name": "done", "type": "end" }
            ]
            """, start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
    }

    [Fact]
    public void A_cycle_through_a_timer_compiles()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "amount > 0", "next": "pause" }], "otherwise": "done" },
              { "name": "pause", "type": "timer", "wait": "PT1H", "next": "check" },
              { "name": "done", "type": "end" }
            ]
            """));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
    }

    [Fact]
    public void A_timer_compiles_with_a_wait_or_an_until()
    {
        using var folder = Folder(Process(
            "Order",
            """
            [
              { "name": "pause", "type": "timer", "wait": "P1DT12H", "next": "until" },
              { "name": "until", "type": "timer", "until": "submittedAt", "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """,
            start: "pause"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var steps = Assert.Single(result.Model.Processes).Steps;
        var pause = Assert.IsType<TimerStepModel>(steps[0]);
        Assert.Equal((TimeSpan.FromHours(36), null, "until"), (pause.Wait, pause.Until, pause.Next));
        var until = Assert.IsType<TimerStepModel>(steps[1]);
        Assert.Equal((null, "submittedAt", "done"), (until.Wait, until.Until?.Expression, until.Next));
        Assert.Equal("date-time", until.Until!.Check.Type?.ToString());
    }

    [Theory]
    [InlineData("""{ "name": "pause", "type": "timer", "wait": "PT1H", "until": "now()", "next": "done" }""")]
    [InlineData("""{ "name": "pause", "type": "timer", "next": "done" }""")]
    public void A_timer_needs_exactly_one_of_wait_and_until(string step)
    {
        using var folder = Folder(Process("Order", $$"""[{{step}}, { "name": "done", "type": "end" }]""", start: "pause"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.InvalidTimerStep, "/steps/0", "A timer step must have exactly one of 'wait' and 'until'."),
            (diagnostic.Code, diagnostic.Path, diagnostic.Message));
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData("P1M")]
    [InlineData("PT0S")]
    [InlineData("soon")]
    public void A_timer_wait_that_is_not_a_positive_fixed_duration_is_reported_at_its_wait(string wait)
    {
        using var folder = Folder(Process(
            "Order", $$"""[{ "name": "pause", "type": "timer", "wait": "{{wait}}", "next": "done" }, { "name": "done", "type": "end" }]""", start: "pause"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidTaskDueIn, "/steps/0/wait"), (diagnostic.Code, diagnostic.Path));
        Assert.Contains($"'{wait}'", diagnostic.Message, StringComparison.Ordinal);
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData("title", ExpressionDiagnosticCodes.UnknownName)]
    [InlineData("status", ExpressionDiagnosticCodes.ResultTypeMismatch)]
    [InlineData("amount", ExpressionDiagnosticCodes.ResultTypeMismatch)]
    [InlineData("submittedAt +", ExpressionDiagnosticCodes.SyntaxError)]
    public void A_timer_until_gets_the_usual_expression_diagnostics_at_its_until(string expression, string code)
    {
        using var folder = Folder(Process(
            "Order", $$"""[{ "name": "pause", "type": "timer", "until": "{{expression}}", "next": "done" }, { "name": "done", "type": "end" }]""", start: "pause"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((code, "/steps/0/until"), (diagnostic.Code, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_cycle_through_a_wait_for_event_compiles_into_a_wait_event_step()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "amount > 0", "next": "wait" }], "otherwise": "done" },
              { "name": "wait", "type": "waitEvent", "event": "orderPLACED", "when": "amount > 10", "timeout": { "after": "P2D", "next": "DONE" }, "next": "check" },
              { "name": "done", "type": "end" }
            ]
            """));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var wait = Assert.IsType<WaitEventStepModel>(Assert.Single(result.Model.Processes).Steps[1]);
        var entry = Assert.Single(wait.Events);
        Assert.Equal(("wait", "OrderPlaced", "check"), (wait.Name, entry.Event, entry.Next));
        Assert.Equal("amount > 10", entry.When!.Expression);
        Assert.Equal("boolean", entry.When.Check.Type?.ToString());
        Assert.Equal((TimeSpan.FromDays(2), "done"), (wait.Timeout!.After, wait.Timeout.Next));
    }

    [Fact]
    public void A_wait_for_event_without_a_when_or_a_timeout_builds_with_neither()
    {
        using var folder = Folder(Process(
            "Order",
            """[{ "name": "wait", "type": "waitEvent", "event": "OrderPlaced", "next": "done" }, { "name": "done", "type": "end" }]""",
            start: "wait"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var wait = Assert.IsType<WaitEventStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Equal((null, null), (Assert.Single(wait.Events).When, wait.Timeout));
    }

    [Fact]
    public void A_wait_for_several_events_builds_one_entry_per_event_in_file_order()
    {
        using var folder = Folder(Process(
            "Order",
            """
            [
              { "name": "wait", "type": "waitEvent", "events": [
                  { "event": "ordershipped", "when": "carrier == 'DHL'", "next": "shipped" },
                  { "event": "OrderPlaced", "next": "done" }
                ], "timeout": { "after": "P2D", "next": "done" } },
              { "name": "shipped", "type": "end" },
              { "name": "done", "type": "end" }
            ]
            """,
            start: "wait")).With("events/order-shipped.json", OrderShipped);

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var wait = Assert.IsType<WaitEventStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Equal(
            [("OrderShipped", "shipped"), ("OrderPlaced", "done")],
            wait.Events.Select(entry => (entry.Event, entry.Next)));
        Assert.Equal("carrier == 'DHL'", wait.Events[0].When!.Expression);
        Assert.Null(wait.Events[1].When);
        Assert.Equal((TimeSpan.FromDays(2), "done"), (wait.Timeout!.After, wait.Timeout.Next));
    }

    [Theory]
    [InlineData("""{ "event": "Nope", "next": "done" }""", DiagnosticCodes.UnknownStepEvent, "/steps/0/events/1/event")]
    [InlineData("""{ "event": "CustomerJoined", "next": "done" }""", DiagnosticCodes.WaitEventOverOtherEntity, "/steps/0/events/1/event")]
    [InlineData("""{ "event": "OrderShipped", "when": "carrier", "next": "done" }""", ExpressionDiagnosticCodes.ResultTypeMismatch, "/steps/0/events/1/when")]
    [InlineData("""{ "event": "OrderShipped", "when": "amount > 1", "next": "done" }""", ExpressionDiagnosticCodes.UnknownName, "/steps/0/events/1/when")]
    [InlineData("""{ "event": "OrderShipped", "when": "carrier ==", "next": "done" }""", ExpressionDiagnosticCodes.SyntaxError, "/steps/0/events/1/when")]
    [InlineData("""{ "event": "OrderShipped", "next": "missing" }""", DiagnosticCodes.UnknownStep, "/steps/0/events/1/next")]
    public void A_problem_in_an_entry_of_several_events_is_reported_at_the_entry_path_and_gives_no_model(string entry, string code, string path)
    {
        using var folder = Folder(Process(
            "Order",
            $$"""
            [
              { "name": "wait", "type": "waitEvent", "events": [{ "event": "OrderPlaced", "when": "amount > 1", "next": "done" }, {{entry}}] },
              { "name": "done", "type": "end" }
            ]
            """,
            start: "wait")).With("events/order-shipped.json", OrderShipped);

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((code, "processes/order-review.json", path), (diagnostic.Code, diagnostic.File, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData(""" "event": "OrderPlaced", "events": [{ "event": "OrderPlaced", "next": "done" }], "next": "done" """, "/steps/0")]
    [InlineData(""" "next": "done" """, "/steps/0")]
    [InlineData(""" "timeout": { "after": "P1D", "next": "done" } """, "/steps/0")]
    [InlineData(""" "events": [], "timeout": { "after": "P1D", "next": "done" } """, "/steps/0")]
    [InlineData(""" "events": [{ "event": "OrderPlaced", "next": "done" }], "when": "amount > 1" """, "/steps/0")]
    [InlineData(""" "events": [{ "event": "OrderPlaced", "next": "done" }], "next": "done" """, "/steps/0")]
    [InlineData(""" "events": [{ "event": "OrderPlaced", "next": "done" }, { "event": "orderplaced", "next": "done" }] """, "/steps/0/events/1")]
    public void A_wait_for_event_that_does_not_hold_one_event_or_a_list_of_events_is_reported_at_its_path(string properties, string path)
    {
        using var folder = Folder(Process(
            "Order",
            $$"""[{ "name": "wait", "type": "waitEvent", {{properties}} }, { "name": "done", "type": "end" }]""",
            start: "wait"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidWaitEventEvents, "processes/order-review.json", path), (diagnostic.Code, diagnostic.File, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData("Nope", "", DiagnosticCodes.UnknownStepEvent, "/steps/0/event")]
    [InlineData("CustomerJoined", "", DiagnosticCodes.WaitEventOverOtherEntity, "/steps/0/event")]
    [InlineData("OrderPlaced", """ "when": "amount", """, ExpressionDiagnosticCodes.ResultTypeMismatch, "/steps/0/when")]
    [InlineData("OrderPlaced", """ "when": "submittedAt", """, ExpressionDiagnosticCodes.UnknownName, "/steps/0/when")]
    [InlineData("OrderPlaced", """ "when": "amount >", """, ExpressionDiagnosticCodes.SyntaxError, "/steps/0/when")]
    [InlineData("OrderPlaced", """ "timeout": { "after": "P1M", "next": "done" }, """, DiagnosticCodes.InvalidTaskDueIn, "/steps/0/timeout/after")]
    [InlineData("OrderPlaced", """ "timeout": { "after": "PT0S", "next": "done" }, """, DiagnosticCodes.InvalidTaskDueIn, "/steps/0/timeout/after")]
    [InlineData("OrderPlaced", """ "timeout": { "after": "P1D", "next": "missing" }, """, DiagnosticCodes.UnknownStep, "/steps/0/timeout/next")]
    public void A_wait_for_event_problem_is_reported_at_its_path_in_the_step_and_gives_no_model(
        string @event, string properties, string code, string path)
    {
        using var folder = Folder(Process(
            "Order",
            $$"""[{ "name": "wait", "type": "waitEvent", "event": "{{@event}}", {{properties}} "next": "done" }, { "name": "done", "type": "end" }]""",
            start: "wait"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((code, "processes/order-review.json", path), (diagnostic.Code, diagnostic.File, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_wait_for_event_about_another_entity_names_both_entities()
    {
        using var folder = Folder(Process(
            "Order",
            """[{ "name": "wait", "type": "waitEvent", "event": "CustomerJoined", "next": "done" }, { "name": "done", "type": "end" }]""",
            start: "wait"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            ("AXC0283", "The event 'CustomerJoined' is about the entity 'Customer'. A step can wait only for an event about the process's entity 'Order'."),
            (diagnostic.Code, diagnostic.Message));
    }

    [Fact]
    public void A_wait_for_event_in_a_process_without_a_subject_is_reported_at_its_type_and_not_checked_further()
    {
        using var folder = Folder(SubjectlessProcess(
            """[{ "name": "limit", "type": "decimal" }]""",
            """
            [
              { "name": "wait", "type": "waitEvent", "event": "Nope", "when": "nope", "timeout": { "after": "P1M", "next": "done" }, "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """,
            start: "wait"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.StepNeedsSubject, "/steps/0/type"), (diagnostic.Code, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_cycle_of_decision_and_operation_steps_is_still_a_cycle()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "amount > 0", "next": "prepare" }], "otherwise": "done" },
              { "name": "prepare", "type": "operation", "operation": "updateRecord", "set": { "status": "'Reopened'" }, "next": "check" },
              { "name": "done", "type": "end" }
            ]
            """));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.ProcessStepCycle, "/steps/1/next", "Steps 'check' → 'prepare' → 'check' form a cycle with no waiting step, so the process would run for ever."),
            (diagnostic.Code, diagnostic.Path, diagnostic.Message));
    }

    [Fact]
    public void A_step_that_loops_to_itself_is_a_cycle_at_that_transition()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "amount > 0", "next": "check" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """));

        var result = ApplicationCompiler.Compile(folder.Path);

        // The step can still reach the end through 'otherwise', so the cycle is its only problem.
        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.ProcessStepCycle, "/steps/0/branches/0/next", "Steps 'check' → 'check' form a cycle with no waiting step, so the process would run for ever."),
            (diagnostic.Code, diagnostic.Path, diagnostic.Message));
    }

    [Fact]
    public void A_process_over_a_child_entity_is_reported_at_its_entity()
    {
        using var folder = Folder(Process("OrderLine", """[{ "name": "done", "type": "end" }]""", start: "done"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.ProcessOverChildEntity, "/entity", "The entity 'OrderLine' is a child entity owned by 'Order.lines'. A process runs for a record of a root entity."),
            (diagnostic.Code, diagnostic.Path, diagnostic.Message));
        Assert.Null(result.Model);
    }

    [Fact]
    public void An_entity_file_that_was_not_loaded_is_not_reported_again_at_the_process()
    {
        using var folder = Folder(Process("Broken", """[{ "name": "done", "type": "end" }]""", start: "done"))
            .With("entities/broken.json", """{ "id": "11111111-1111-4111-8111-111111111199", "kind": "entity", "name": "Broken", "formatVersion": 1, "fields": [] }""");

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.SchemaViolation, "entities/broken.json"), (diagnostic.Code, diagnostic.File));
    }

    [Theory]
    [InlineData(false, "amount", ExpressionDiagnosticCodes.ResultTypeMismatch)]
    [InlineData(false, "nope > 1", ExpressionDiagnosticCodes.UnknownName)]
    [InlineData(false, "amount >", ExpressionDiagnosticCodes.SyntaxError)]
    [InlineData(true, "amount", ExpressionDiagnosticCodes.ResultTypeMismatch)]
    [InlineData(true, "nope > 1", ExpressionDiagnosticCodes.UnknownName)]
    public void A_condition_problem_is_reported_at_that_condition_and_gives_no_model(bool inStartCondition, string expression, string code)
    {
        var steps = $$"""
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "{{(inStartCondition ? "amount > 0" : expression)}}", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """;
        using var folder = Folder(Process("Order", steps, startCondition: inStartCondition ? expression : "status is null"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        var path = inStartCondition ? "/startCondition/expression" : "/steps/0/branches/0/when";
        Assert.Equal((code, "processes/order-review.json", path), (diagnostic.Code, diagnostic.File, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Theory]
    // The fourth '.' is at character 42.
    [InlineData(false, "customer.referredBy.referredBy.referredBy.name == 'x'", ExpressionDiagnosticCodes.TooManyHops, "The path takes 4 hops, at most 3 are allowed at character 42.")]
    [InlineData(true, "customer.referredBy.referredBy.referredBy.name == 'x'", ExpressionDiagnosticCodes.TooManyHops, "The path takes 4 hops, at most 3 are allowed at character 42.")]
    [InlineData(false, "amount.name == 'x'", ExpressionDiagnosticCodes.TypeMismatch, "needs a reference, found decimal")]
    [InlineData(true, "amount.name == 'x'", ExpressionDiagnosticCodes.TypeMismatch, "needs a reference, found decimal")]
    [InlineData(true, "customer.nope == 'x'", ExpressionDiagnosticCodes.UnknownName, "Unknown field 'nope' of 'Customer'")]
    public void A_path_problem_is_reported_at_its_condition(bool inStartCondition, string expression, string code, string messagePart)
    {
        var steps = $$"""
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "{{(inStartCondition ? "amount > 0" : expression)}}", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """;
        using var folder = Folder(Process("Order", steps, startCondition: inStartCondition ? expression : "status is null"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        var path = inStartCondition ? "/startCondition/expression" : "/steps/0/branches/0/when";
        Assert.Equal((code, "processes/order-review.json", path), (diagnostic.Code, diagnostic.File, diagnostic.Path));
        Assert.Contains(messagePart, diagnostic.Message, StringComparison.Ordinal);
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_decision_aggregates_a_collection_of_a_referenced_record_through_a_path()
    {
        using var folder = WithCustomerNotes(Folder(Process("Order", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "count(customer.notes) > 1 and sum(customer.notes, size) > 0", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """, startCondition: "any(customer.notes, size > 1)")));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var check = Assert.IsType<DecisionStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Equal(ExpressionTypeKind.Boolean, Assert.Single(check.Branches).When.Check.Type?.Kind);
        Assert.Equal(2, Assert.Single(check.Branches).When.Check.CollectionPaths.Count);
    }

    [Fact]
    public void A_path_to_a_collection_of_four_hops_is_reported_at_the_condition()
    {
        using var folder = WithCustomerNotes(Folder(Process("Order", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "count(customer.referredBy.referredBy.referredBy.notes) > 0", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """)));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (ExpressionDiagnosticCodes.TooManyHops, "processes/order-review.json", "/steps/0/branches/0/when"),
            (diagnostic.Code, diagnostic.File, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_path_to_a_collection_in_an_entity_validation_is_an_unknown_name()
    {
        using var folder = WithCustomerNotes(Folder(Process("Order", ReviewSteps)))
            .With("entities/order.json", $$"""
                { "id": "{{OrderId}}", "kind": "entity", "name": "Order", "formatVersion": 1,
                  "fields": [
                    { "name": "amount", "type": "decimal" },
                    { "name": "customer", "type": "reference", "target": "Customer" }
                  ],
                  "validations": [ { "name": "needsNotes", "expression": "count(customer.notes) > 1", "message": { "textKey": "order.cannotStart" }, "field": "amount" } ] }
                """);

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(ExpressionDiagnosticCodes.UnknownName, diagnostic.Code);
        Assert.Equal("entities/order.json", diagnostic.File);
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_condition_compares_the_id_of_the_subject_with_a_reference_to_it()
    {
        using var folder = Folder(Process("Customer", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "id == referredBy", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
    }

    [Fact]
    public void A_path_cannot_start_at_the_id_of_the_subject()
    {
        using var folder = Folder(Process("Customer", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "id.name == 'x'", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (ExpressionDiagnosticCodes.TypeMismatch, "processes/order-review.json", "/steps/0/branches/0/when"),
            (diagnostic.Code, diagnostic.File, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_condition_follows_paths_through_reference_fields()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "customer.referredBy.name == 'x'", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """, startCondition: "customer.REFERREDBY is not null"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var process = Assert.Single(result.Model.Processes);
        var when = Assert.IsType<DecisionStepModel>(process.Steps[0]).Branches[0].When;
        Assert.Equal(["Customer", "Customer"], when.Check.PathTargets.Values);
    }

    [Fact]
    public void A_condition_sees_computed_fields_and_child_collections_through_aggregates()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "count(lines) > 0 and large", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
    }

    [Fact]
    public void A_process_title_compiles_into_the_model()
    {
        using var folder = Folder(Process("Order", ReviewSteps, title: "order.title"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        Assert.True(result.Model.TryGetProcess("orderReview", out var process));
        Assert.Equal(new TextReference("order.title"), process.Title);
    }

    [Fact]
    public void A_process_without_a_title_is_one_schema_violation_in_its_file()
    {
        using var folder = Folder(Process("Order", ReviewSteps, title: null));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.SchemaViolation, "processes/order-review.json"), (diagnostic.Code, diagnostic.File));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_missing_process_title_key_is_reported_at_its_text_key()
    {
        using var folder = Folder(Process("Order", ReviewSteps, title: "order.nope"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.MissingTextKey, "processes/order-review.json", "/title/textKey"),
            (diagnostic.Code, diagnostic.File, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void An_unknown_start_condition_text_key_is_reported_at_its_text_key()
    {
        using var folder = Folder(Process("Order", ReviewSteps, startCondition: "status is null", textKey: "order.nope"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.MissingTextKey, "processes/order-review.json", "/startCondition/message/textKey"),
            (diagnostic.Code, diagnostic.File, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void An_update_record_operation_compiles_with_its_fields_in_declaration_order()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "submit", "type": "operation", "operation": "updateRecord",
                "set": { "STATUS": "'submitted'", "amount": "amount * 2" }, "next": "Done" },
              { "name": "done", "type": "end" }
            ]
            """, start: "submit"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var process = Assert.Single(result.Model.Processes);
        var submit = Assert.IsType<OperationStepModel>(process.Steps[0]);
        Assert.Equal(("submit", "updateRecord", "done"), (submit.Name, submit.Operation, submit.Next));
        Assert.Equal(
            [("amount", "amount * 2"), ("status", "'submitted'")],
            submit.Set.Select(assignment => (assignment.Field, assignment.Value.Expression)));
        Assert.Equal(20m, Evaluate(submit.Set[0].Value, 10m));
    }

    [Theory]
    [InlineData("accountableUser() == 'jordan'", "accountableUser")]
    [InlineData("decisionTask() is null", "decisionTask")]
    public void Accountability_in_a_decision_condition_is_reported_at_the_call(string expression, string function)
    {
        using var folder = Folder(Process("Order", $$"""
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "{{expression}}", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (ExpressionDiagnosticCodes.AccountabilityOutsideStepSet, "processes/order-review.json", "/steps/0/branches/0/when"),
            (diagnostic.Code, diagnostic.File, diagnostic.Path));
        Assert.Equal($"Function '{function}' is allowed only in a module contract's expression or the set of an updateRecord or createRecord step at character 1.", diagnostic.Message);
        Assert.Null(result.Model);
    }

    [Fact]
    public void An_update_record_set_can_write_the_accountable_user_and_the_deciding_task()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "stamp", "type": "operation", "operation": "updateRecord",
                "set": { "status": "concat(accountableUser(), ' ', decisionTask())" }, "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """, start: "stamp"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var stamp = Assert.IsType<OperationStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Equal("text", Assert.Single(stamp.Set).Value.Check.Type?.ToString());
    }

    [Fact]
    public void A_create_record_set_can_write_the_accountable_user_and_the_deciding_task()
    {
        using var folder = Folder(Process("Customer", """
            [
              { "name": "log", "type": "operation", "operation": "createRecord", "entity": "Note",
                "set": { "text": "accountableUser()", "kind": "decisionTask()" }, "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """, start: "log"))
            .With("entities/note.json", Note);

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var create = Assert.IsType<CreateRecordStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.All(create.Set, assignment => Assert.Equal("text", assignment.Value.Check.Type?.ToString()));
    }

    [Fact]
    public void A_start_condition_and_a_set_expression_can_use_the_current_time()
    {
        using var folder = Folder(Process(
            "Order",
            """
            [
              { "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "submittedAt": "now()" }, "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """,
            start: "submit",
            startCondition: "submittedAt is null or submittedAt < now()"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var submit = Assert.IsType<OperationStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Equal("date-time", Assert.Single(submit.Set).Value.Check.Type?.ToString());
    }

    [Theory]
    [InlineData("sendEmail", """{ "status": "'x'" }""", DiagnosticCodes.UnknownOperation, "/steps/0/operation", "The operation 'sendEmail' was not found. The built-in operations are 'updateRecord', 'setVariables', 'callConnector', 'raiseEvent', 'createRecord' and 'notify'. A package operation is written '<package>/<operation>'.")]
    [InlineData("UpdateRecord", """{ "status": "'x'" }""", DiagnosticCodes.UnknownOperation, "/steps/0/operation", "The operation 'UpdateRecord' was not found. The built-in operations are 'updateRecord', 'setVariables', 'callConnector', 'raiseEvent', 'createRecord' and 'notify'. A package operation is written '<package>/<operation>'.")]
    [InlineData("updateRecord", """{ "nope": "'x'" }""", DiagnosticCodes.UnknownSetField, "/steps/0/set/nope", "The field 'nope' was not found. The entity 'Order' has no field with that name.")]
    [InlineData("updateRecord", """{ "status": "'x'", "STATUS": "'y'" }""", DiagnosticCodes.UnknownSetField, "/steps/0/set/STATUS", "The field 'status' is already set by 'status' in this step.")]
    [InlineData("updateRecord", """{ "large": "true" }""", DiagnosticCodes.ReadOnlySetField, "/steps/0/set/large", "The field 'large' is computed, so an operation cannot set it.")]
    [InlineData("updateRecord", """{ "number": "'x'" }""", DiagnosticCodes.ReadOnlySetField, "/steps/0/set/number", "The field 'number' is numbered by a sequence, so an operation cannot set it.")]
    [InlineData("updateRecord", """{ "lines": "null" }""", DiagnosticCodes.ReadOnlySetField, "/steps/0/set/lines", "The field 'lines' is a child collection, so an operation cannot set it.")]
    [InlineData("updateRecord", """{ "amount": "'many'" }""", ExpressionDiagnosticCodes.ResultTypeMismatch, "/steps/0/set/amount", "The expression must be decimal, but it is text.")]
    public void An_operation_problem_is_reported_at_its_path_in_the_step_and_gives_no_model(
        string operation, string set, string code, string path, string message)
    {
        using var folder = Folder(Process("Order", $$"""
            [
              { "name": "submit", "type": "operation", "operation": "{{operation}}", "set": {{set}}, "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """, start: "submit"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((code, "processes/order-review.json", path, message), (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.Message));
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData("""[{ "name": "note", "type": "text" }, { "name": "Note", "type": "text" }]""", "/variables/1", "The variable name 'Note' is already used by variable 'note' at '/variables/0'.")]
    [InlineData("""[{ "name": "amount", "type": "decimal" }]""", "/variables/0", "The variable name 'amount' is the name of a field of the subject entity. Choose another name.")]
    [InlineData("""[{ "name": "NeedsReview", "type": "text" }]""", "/variables/0", "The variable name 'NeedsReview' is the name of a rule. Choose another name.")]
    [InlineData("""[{ "name": "note", "type": "reference" }]""", "/variables/0", "The variable type 'reference' is not a scalar type. A variable has the type text, integer, decimal, boolean, date or date-time.")]
    [InlineData("""[{ "name": "note", "type": "money" }]""", "/variables/0", "The variable type 'money' is not a scalar type. A variable has the type text, integer, decimal, boolean, date or date-time.")]
    public void An_invalid_process_variable_is_reported_at_its_declaration(string variables, string path, string message)
    {
        using var folder = Folder(Process("Order", EndOnly, start: "done", variables: variables));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.InvalidProcessVariable, "processes/order-review.json", path, message),
            (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.Message));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_process_variable_named_like_a_parameter_is_reported_at_its_declaration()
    {
        using var folder = Folder(SubjectlessProcess(
            """[{ "name": "limit", "type": "decimal" }]""",
            """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "limit > 0", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """,
            variables: """[{ "name": "Limit", "type": "text" }]"""));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.InvalidProcessVariable, "/variables/0", "The variable name 'Limit' is the name of a parameter of the process. Choose another name."),
            (diagnostic.Code, diagnostic.Path, diagnostic.Message));
    }

    [Theory]
    [InlineData("""{ "nope": "'x'" }""", DiagnosticCodes.UnknownProcessVariable, "/steps/0/set/nope", "The variable 'nope' was not found. The process declares no variable with that name in 'variables'.")]
    [InlineData("""{ "note": "'x'", "NOTE": "'y'" }""", DiagnosticCodes.UnknownProcessVariable, "/steps/0/set/NOTE", "The variable 'note' is already set by 'note' in this step.")]
    [InlineData("""{ "total": "'many'" }""", ExpressionDiagnosticCodes.ResultTypeMismatch, "/steps/0/set/total", "The expression must be decimal, but it is text.")]
    [InlineData("""{ "tags": "'x'" }""", ExpressionDiagnosticCodes.ResultTypeMismatch, "/steps/0/set/tags", "The variable 'tags' is a list, and no expression gives a list, so a step cannot set it.")]
    public void A_set_variables_problem_is_reported_at_its_key_and_gives_no_model(string set, string code, string path, string message)
    {
        using var folder = Folder(Process(
            "Order",
            $$"""
            [
              { "name": "record", "type": "operation", "operation": "setVariables", "set": {{set}}, "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """,
            start: "record",
            variables: """[{ "name": "note", "type": "text" }, { "name": "total", "type": "decimal" }, { "name": "tags", "type": "text", "list": true }]"""));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((code, path, message), (diagnostic.Code, diagnostic.Path, diagnostic.Message));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_set_variables_step_with_another_property_is_reported_as_a_shape_problem()
    {
        using var folder = Folder(Process(
            "Order",
            """
            [
              { "name": "record", "type": "operation", "operation": "setVariables", "set": { "note": "'x'" }, "event": "OrderPlaced", "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """,
            start: "record",
            variables: """[{ "name": "note", "type": "text" }]"""));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Contains(result.Diagnostics, diagnostic => diagnostic.Code == DiagnosticCodes.SchemaViolation);
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_set_variables_step_without_a_set_is_reported_as_a_shape_problem()
    {
        using var folder = Folder(Process(
            "Order",
            """
            [
              { "name": "record", "type": "operation", "operation": "setVariables", "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """,
            start: "record",
            variables: """[{ "name": "note", "type": "text" }]"""));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Contains(result.Diagnostics, diagnostic => diagnostic.Code == DiagnosticCodes.SchemaViolation);
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_set_variables_key_that_names_an_invalid_variable_is_not_reported_again()
    {
        using var folder = Folder(Process(
            "Order",
            """
            [
              { "name": "record", "type": "operation", "operation": "setVariables", "set": { "amount": "1" }, "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """,
            start: "record",
            variables: """[{ "name": "amount", "type": "decimal" }]"""));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidProcessVariable, "/variables/0"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void A_set_variables_step_compiles_and_a_decision_reads_the_variable()
    {
        using var folder = Folder(Process(
            "Order",
            """
            [
              { "name": "record", "type": "operation", "operation": "setVariables", "set": { "TOTAL": "amount * 2", "note": "'big'" }, "next": "check" },
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "total > 10 and note == 'big'", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """,
            start: "record",
            variables: """[{ "name": "note", "type": "text" }, { "name": "total", "type": "decimal" }, { "name": "tags", "type": "text", "list": true }]"""));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var process = Assert.Single(result.Model.Processes);
        Assert.Equal(
            [("note", FieldType.Text, false), ("total", FieldType.Decimal, false), ("tags", FieldType.Text, true)],
            process.Variables.Select(variable => (variable.Name, variable.Type, variable.List)));
        var record = Assert.IsType<SetVariablesStepModel>(process.Steps[0]);
        Assert.Equal("check", record.Next);
        Assert.Equal(
            [("note", "'big'"), ("total", "amount * 2")],
            record.Set.Select(assignment => (assignment.Variable, assignment.Value.Expression)));
    }

    [Fact]
    public void A_set_variables_step_compiles_in_a_process_without_a_subject()
    {
        using var folder = Folder(SubjectlessProcess(
            """[{ "name": "limit", "type": "decimal" }]""",
            """
            [
              { "name": "record", "type": "operation", "operation": "setVariables", "set": { "note": "'big'" }, "next": "check" },
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "note == 'big' and limit > 0", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """,
            start: "record",
            variables: """[{ "name": "note", "type": "text" }]"""));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var process = Assert.Single(result.Model.Processes);
        Assert.Equal([("note", FieldType.Text, false)], process.Variables.Select(variable => (variable.Name, variable.Type, variable.List)));
        var record = Assert.IsType<SetVariablesStepModel>(process.Steps[0]);
        Assert.Equal([("note", "'big'")], record.Set.Select(assignment => (assignment.Variable, assignment.Value.Expression)));
    }

    [Fact]
    public void A_variable_with_an_invalid_declaration_is_an_unknown_name_in_an_expression()
    {
        using var folder = Folder(Process(
            "Order",
            """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "note == 'big'", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """,
            variables: """[{ "name": "note", "type": "money" }]"""));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Equal(2, result.Diagnostics.Count);
        Assert.Contains(result.Diagnostics, diagnostic => (diagnostic.Code, diagnostic.Path) == (DiagnosticCodes.InvalidProcessVariable, "/variables/0"));
        Assert.Contains(result.Diagnostics, diagnostic => (diagnostic.Code, diagnostic.Path) == (ExpressionDiagnosticCodes.UnknownName, "/steps/0/branches/0/when"));
    }

    [Fact]
    public void A_list_variable_is_not_in_the_scope_of_an_expression()
    {
        using var folder = Folder(Process(
            "Order",
            """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "branch1", "when": "tags == 'big'", "next": "done" }], "otherwise": "done" },
              { "name": "done", "type": "end" }
            ]
            """,
            variables: """[{ "name": "tags", "type": "text", "list": true }]"""));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((ExpressionDiagnosticCodes.UnknownName, "/steps/0/branches/0/when"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void A_create_record_step_compiles_with_its_entity_and_its_values_in_field_order()
    {
        using var folder = Folder(Process("Customer", """
            [
              { "name": "log", "type": "operation", "operation": "createRecord", "entity": "NOTE",
                "set": { "text": "name", "TICKET": "id" }, "next": "DONE" },
              { "name": "done", "type": "end" }
            ]
            """, start: "log"))
            .With("entities/note.json", Note);

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var create = Assert.IsType<CreateRecordStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Equal(("log", new EntityReference(Guid.Parse("11111111-1111-4111-8111-111111111114"), "Note"), "done"), (create.Name, create.Entity, create.Next));
        Assert.Equal(
            [("ticket", "id"), ("text", "name")],
            create.Set.Select(assignment => (assignment.Field, assignment.Value.Expression)));
    }

    [Fact]
    public void A_create_record_step_compiles_in_a_process_without_a_subject()
    {
        using var folder = Folder(SubjectlessProcess(
            """[{ "name": "message", "type": "text" }]""",
            """
            [
              { "name": "log", "type": "operation", "operation": "createRecord", "entity": "Note", "set": { "text": "message" }, "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """,
            start: "log"))
            .With("entities/note.json", Note);

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var create = Assert.IsType<CreateRecordStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Equal("Note", create.Entity.Name);
        Assert.Equal("message", Assert.Single(create.Set).Value.Expression);
    }

    [Theory]
    [InlineData(
        "Nope", """{ "text": "name" }""",
        DiagnosticCodes.UnknownCreateRecordEntity, "/steps/0/entity", "The entity 'Nope' was not found. No loaded entity has that name.")]
    [InlineData(
        "OrderLine", """{ "quantity": "1" }""",
        DiagnosticCodes.CreateRecordOverChildEntity, "/steps/0/entity", "The entity 'OrderLine' is a child entity owned by 'Order.lines'. A createRecord step creates a record of a root entity.")]
    [InlineData(
        "Note", """{ "nope": "name" }""",
        DiagnosticCodes.UnknownSetField, "/steps/0/set/nope", "The field 'nope' was not found. The entity 'Note' has no field with that name.")]
    [InlineData(
        "Note", """{ "text": "true" }""",
        ExpressionDiagnosticCodes.ResultTypeMismatch, "/steps/0/set/text", "The expression must be text, but it is boolean.")]
    [InlineData(
        "Note", """{ "text": "name", "TEXT": "status" }""",
        DiagnosticCodes.UnknownSetField, "/steps/0/set/TEXT", "The field 'text' is already set by 'text' in this step.")]
    [InlineData(
        "Note", """{ "author": "'someone'" }""",
        DiagnosticCodes.ReadOnlySetField, "/steps/0/set/author", "The field 'author' is set to its creator, so an operation cannot set it.")]
    public void A_create_record_problem_is_reported_at_its_path_in_the_step_and_gives_no_model(
        string entity, string set, string code, string path, string message)
    {
        using var folder = Folder(Process("Customer", $$"""
            [
              { "name": "log", "type": "operation", "operation": "createRecord", "entity": "{{entity}}", "set": {{set}}, "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """, start: "log"))
            .With("entities/note.json", Note);

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((code, "processes/order-review.json", path, message), (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.Message));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_create_record_entity_whose_file_was_not_loaded_is_not_reported_again()
    {
        using var folder = Folder(Process("Customer", """
            [
              { "name": "log", "type": "operation", "operation": "createRecord", "entity": "Broken", "set": { "text": "name" }, "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """, start: "log"))
            .With("entities/broken.json", """{ "id": "11111111-1111-4111-8111-111111111115", "kind": "entity", "name": "Broken", "formatVersion": 1 }""");

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.NotEmpty(result.Diagnostics);
        Assert.All(result.Diagnostics, diagnostic => Assert.Equal(
            (DiagnosticCodes.SchemaViolation, "entities/broken.json"), (diagnostic.Code, diagnostic.File)));
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData("""{ "name": "log", "type": "operation", "operation": "createRecord", "set": { "text": "name" }, "next": "done" }""")]
    [InlineData("""{ "name": "log", "type": "operation", "operation": "createRecord", "entity": "Note", "next": "done" }""")]
    [InlineData("""{ "name": "log", "type": "operation", "operation": "createRecord", "entity": "Note", "set": {}, "next": "done" }""")]
    [InlineData("""{ "name": "log", "type": "operation", "operation": "createRecord", "entity": "Note", "set": { "text": "name" }, "fields": {}, "next": "done" }""")]
    [InlineData("""{ "name": "log", "type": "operation", "operation": "updateRecord", "entity": "Note", "set": { "text": "name" }, "next": "done" }""")]
    [InlineData("""{ "name": "log", "type": "end", "entity": "Note" }""")]
    public void A_create_record_step_without_its_entity_or_set_and_an_entity_elsewhere_are_schema_violations(string step)
    {
        using var folder = Folder(Process("Customer", $$"""
            [
              {{step}},
              { "name": "done", "type": "end" }
            ]
            """, start: "log"))
            .With("entities/note.json", Note);

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Contains(result.Diagnostics, diagnostic => diagnostic.Code == DiagnosticCodes.SchemaViolation);
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData("customer.nope", ExpressionDiagnosticCodes.UnknownName)]
    [InlineData("amount +", ExpressionDiagnosticCodes.SyntaxError)]
    public void A_set_expression_gets_the_usual_expression_diagnostics_at_its_field(string expression, string code)
    {
        using var folder = Folder(Process("Order", $$"""
            [
              { "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "status": "{{expression}}" }, "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """, start: "submit"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((code, "/steps/0/set/status"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void A_connector_output_cannot_write_a_matched_reference()
    {
        using var folder = Folder(
            Process("Order", $$"""
                [
                  { "name": "call", "type": "operation", "operation": "callConnector", {{CallCreateOrder}} {{CreateOrderInput}} "output": { "orderNumber": "approver" }, "next": "done" },
                  { "name": "done", "type": "end" }
                ]
                """, start: "call"),
            Purchasing)
            .With("entities/order.json", $$"""
                { "id": "{{OrderId}}", "kind": "entity", "name": "Order", "formatVersion": 1,
                  "fields": [
                    { "name": "amount", "type": "decimal" },
                    { "name": "status", "type": "text" },
                    { "name": "approver", "type": "reference", "target": "Customer", "match": { "field": "name", "from": "status" } }
                  ] }
                """)
            .With("entities/customer.json", """
                { "id": "11111111-1111-4111-8111-111111111113", "kind": "entity", "name": "Customer", "formatVersion": 1,
                  "displayField": "name", "fields": [ { "name": "name", "type": "text", "required": true, "unique": true } ] }
                """);

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.InvalidOutputField, "processes/order-review.json", "/steps/0/output/orderNumber", "The field 'approver' is set by its match, so an output cannot write it."),
            (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.Message));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_connector_call_compiles_with_declared_names_inputs_in_operation_order_and_the_retry_defaults()
    {
        using var folder = Folder(
            Process("Order", """
                [
                  { "name": "call", "type": "operation", "operation": "callConnector",
                    "connector": { "name": "PURCHASING", "operation": "CreateOrder" },
                    "input": { "Note": "'urgent'", "AMOUNT": "amount * 2", "reference": "status" },
                    "output": { "COUNT": "Amount", "orderNumber": "STATUS" },
                    "next": "DONE" },
                  { "name": "done", "type": "end" }
                ]
                """, start: "call"),
            Purchasing);

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var call = Assert.IsType<CallConnectorStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Equal(("call", "Purchasing", "createOrder", "done"), (call.Name, call.Connector, call.Operation, call.Next));
        Assert.Equal(
            [("reference", "status"), ("amount", "amount * 2"), ("note", "'urgent'")],
            call.Input.Select(input => (input.Input, input.Value!.Expression)));
        Assert.Equal(20m, Evaluate(call.Input[1].Value!, 10m));
        Assert.Equal([new ConnectorOutputModel("orderNumber", "status"), new ConnectorOutputModel("count", "amount")], call.Output);
        Assert.Equal(new RetryPolicyModel(3, TimeSpan.FromSeconds(30)), call.Retry);
    }

    [Fact]
    public void A_connector_call_keeps_its_written_retry_policy_and_may_have_no_inputs_or_outputs()
    {
        var connector = Purchasing.Replace(
            """{ "name": "reference", "type": "text", "required": true },""", "").Replace(
            """{ "name": "amount", "type": "decimal", "required": true },""", "");
        using var folder = Folder(
            Process("Order", $$"""
                [
                  { "name": "call", "type": "operation", "operation": "callConnector", {{CallCreateOrder}}
                    "input": {}, "retry": { "attempts": 10, "backoff": "PT1M" }, "next": "done" },
                  { "name": "done", "type": "end" }
                ]
                """, start: "call"),
            connector);

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var call = Assert.IsType<CallConnectorStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Empty(call.Input);
        Assert.Empty(call.Output);
        Assert.Equal(new RetryPolicyModel(10, TimeSpan.FromMinutes(1)), call.Retry);
    }

    [Fact]
    public void A_connector_call_that_gives_a_list_input_a_plain_expression_is_refused()
    {
        var connector = Purchasing.Replace(
            """{ "name": "note", "type": "text" }""",
            """{ "name": "note", "type": "text" }, { "name": "lines", "type": "list", "fields": [{ "name": "sku", "type": "text" }] }""");
        using var folder = Folder(
            Process("Order", $$"""
                [
                  { "name": "call", "type": "operation", "operation": "callConnector", {{CallCreateOrder}}
                    "input": { "reference": "status", "amount": "amount", "lines": "status" }, "next": "done" },
                  { "name": "done", "type": "end" }
                ]
                """, start: "call"),
            connector);

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.MismatchedInputMapping, "/steps/0/input/lines"), (diagnostic.Code, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData(
        """ "connector": { "name": "Billing", "operation": "createOrder" }, """ + CreateOrderInput,
        DiagnosticCodes.UnknownConnector, "/steps/0/connector/name", "The connector 'Billing' was not found. No loaded connector has that name.")]
    [InlineData(
        """ "connector": { "name": "Purchasing", "operation": "cancelOrder" }, """ + CreateOrderInput,
        DiagnosticCodes.UnknownConnectorOperation, "/steps/0/connector/operation", "The operation 'cancelOrder' was not found. The connector 'Purchasing' has no operation with that name.")]
    [InlineData(
        CallCreateOrder + """ "input": { "reference": "status", "amount": "'many'" }, """,
        ExpressionDiagnosticCodes.ResultTypeMismatch, "/steps/0/input/amount", "The expression must be decimal, but it is text.")]
    [InlineData(
        CallCreateOrder + """ "input": { "reference": "status", "amount": "amount", "nope": "1" }, """,
        DiagnosticCodes.UnknownConnectorInput, "/steps/0/input/nope", "The input 'nope' was not found. The operation 'createOrder' has no input with that name.")]
    [InlineData(
        CallCreateOrder + """ "input": { "reference": "status", "amount": "amount", "AMOUNT": "1" }, """,
        DiagnosticCodes.UnknownConnectorInput, "/steps/0/input/AMOUNT", "The input 'amount' is already given by 'amount' in this step.")]
    [InlineData(
        CallCreateOrder + """ "input": { "amount": "amount" }, """,
        DiagnosticCodes.MissingConnectorInput, "/steps/0/input", "The input 'reference' is required by the operation 'createOrder', but the step does not give it.")]
    [InlineData(
        CallCreateOrder + CreateOrderInput + """ "output": { "nope": "status" }, """,
        DiagnosticCodes.UnknownConnectorOutput, "/steps/0/output/nope", "The output 'nope' was not found. The operation 'createOrder' has no output with that name.")]
    [InlineData(
        CallCreateOrder + CreateOrderInput + """ "output": { "orderNumber": "status", "ORDERNUMBER": "submittedAt" }, """,
        DiagnosticCodes.UnknownConnectorOutput, "/steps/0/output/ORDERNUMBER", "The output 'orderNumber' is already written by 'orderNumber' in this step.")]
    [InlineData(
        CallCreateOrder + CreateOrderInput + """ "output": { "orderNumber": "nope" }, """,
        DiagnosticCodes.UnknownOutputField, "/steps/0/output/orderNumber", "The field 'nope' was not found. The entity 'Order' has no field with that name.")]
    [InlineData(
        CallCreateOrder + CreateOrderInput + """ "output": { "count": "amount", "orderNumber": "AMOUNT" }, """,
        DiagnosticCodes.UnknownOutputField, "/steps/0/output/orderNumber", "The field 'amount' is already written by the output 'count' in this step.")]
    [InlineData(
        CallCreateOrder + CreateOrderInput + """ "output": { "flag": "large" }, """,
        DiagnosticCodes.InvalidOutputField, "/steps/0/output/flag", "The field 'large' is computed, so an output cannot write it.")]
    [InlineData(
        CallCreateOrder + CreateOrderInput + """ "output": { "orderNumber": "number" }, """,
        DiagnosticCodes.InvalidOutputField, "/steps/0/output/orderNumber", "The field 'number' is numbered by a sequence, so an output cannot write it.")]
    [InlineData(
        CallCreateOrder + CreateOrderInput + """ "output": { "count": "lines" }, """,
        DiagnosticCodes.InvalidOutputField, "/steps/0/output/count", "The field 'lines' is a child collection, so an output cannot write it.")]
    [InlineData(
        CallCreateOrder + CreateOrderInput + """ "output": { "flag": "status" }, """,
        DiagnosticCodes.InvalidOutputField, "/steps/0/output/flag", "The output 'flag' is boolean, so it cannot be written to the field 'status', which is text.")]
    [InlineData(
        CallCreateOrder + CreateOrderInput + """ "output": { "orderNumber": "customer" }, """,
        DiagnosticCodes.InvalidOutputField, "/steps/0/output/orderNumber", "The output 'orderNumber' is text, so it cannot be written to the field 'customer', which is reference.")]
    [InlineData(
        CallCreateOrder + CreateOrderInput + """ "retry": { "backoff": "P1M" }, """,
        DiagnosticCodes.InvalidRetryBackoff, "/steps/0/retry/backoff", "The duration 'P1M' is not valid. 'backoff' is a positive ISO 8601 duration in whole numbers: weeks, such as 'P2W', or days with an optional time part, such as 'P1D', 'PT30S' or 'P1DT12H'. Years and months are not allowed.")]
    public void A_connector_call_problem_is_reported_at_its_path_in_the_step_and_gives_no_model(
        string properties, string code, string path, string message)
    {
        using var folder = Folder(
            Process("Order", $$"""
                [
                  { "name": "call", "type": "operation", "operation": "callConnector", {{properties}} "next": "done" },
                  { "name": "done", "type": "end" }
                ]
                """, start: "call"),
            Purchasing);

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((code, "processes/order-review.json", path, message), (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.Message));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_connector_call_over_an_unknown_entity_still_checks_its_connector_and_retry()
    {
        using var folder = Folder(
            Process("Nope", $$"""
                [
                  { "name": "call", "type": "operation", "operation": "callConnector",
                    "connector": { "name": "Billing", "operation": "createOrder" },
                    "input": { "anything": "nope" }, "output": { "anything": "nope" }, "retry": { "backoff": "soon" }, "next": "done" },
                  { "name": "done", "type": "end" }
                ]
                """, start: "call"),
            Purchasing);

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Equal(
            [
                (DiagnosticCodes.UnknownProcessEntity, "/entity"),
                (DiagnosticCodes.UnknownConnector, "/steps/0/connector/name"),
                (DiagnosticCodes.InvalidRetryBackoff, "/steps/0/retry/backoff"),
            ],
            result.Diagnostics.Select(diagnostic => (diagnostic.Code, diagnostic.Path)));
    }

    [Fact]
    public void A_connector_whose_file_was_not_loaded_is_not_reported_again_by_a_call()
    {
        using var folder = Folder(
            Process("Order", $$"""
                [
                  { "name": "call", "type": "operation", "operation": "callConnector", {{CallCreateOrder}} {{CreateOrderInput}} "next": "done" },
                  { "name": "done", "type": "end" }
                ]
                """, start: "call"),
            Purchasing.Replace("\"method\": \"POST\"", "\"method\": \"SEND\""));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.NotEmpty(result.Diagnostics);
        Assert.All(result.Diagnostics, diagnostic => Assert.Equal(
            (DiagnosticCodes.SchemaViolation, "connectors/purchasing.json"), (diagnostic.Code, diagnostic.File)));
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData(
        """{ "name": "submit", "type": "operation", "operation": "callConnector", "connector": { "name": "Purchasing", "operation": "createOrder" }, "input": {}, "set": { "status": "'x'" }, "next": "done" }""",
        "/steps/0/set")]
    [InlineData(
        """{ "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "status": "'x'" }, "connector": { "name": "Purchasing", "operation": "createOrder" }, "next": "done" }""",
        "/steps/0/connector")]
    public void A_set_on_a_connector_call_and_a_connector_on_an_update_are_schema_violations(string step, string path)
    {
        using var folder = Folder(Process("Order", $$"""[{{step}}, { "name": "done", "type": "end" }]""", start: "submit"), Purchasing);

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.SchemaViolation, "processes/order-review.json", path), (diagnostic.Code, diagnostic.File, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_raised_event_compiles_with_its_declared_name_and_its_payload_in_event_order()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "announce", "type": "operation", "operation": "raiseEvent", "event": "orderPLACED",
                "fields": { "STATUS": "status", "Amount": "amount * 2" }, "next": "DONE" },
              { "name": "done", "type": "end" }
            ]
            """, start: "announce"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var raise = Assert.IsType<RaiseEventStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Equal(("announce", "OrderPlaced", "done"), (raise.Name, raise.Event, raise.Next));
        Assert.Equal(
            [("amount", "amount * 2"), ("status", "status")],
            raise.Fields.Select(field => (field.Field, field.Value.Expression)));
        Assert.Equal(20m, Evaluate(raise.Fields[0].Value, 10m));
        Assert.Equal("text", raise.Fields[1].Value.Check.Type?.ToString());
    }

    [Theory]
    [InlineData(
        "Nope", """{ "amount": "amount", "status": "status" }""",
        DiagnosticCodes.UnknownStepEvent, "/steps/0/event", "The event 'Nope' was not found. No loaded event has that name.")]
    [InlineData(
        "CustomerJoined", """{ "name": "status" }""",
        DiagnosticCodes.StepEventOverOtherEntity, "/steps/0/event", "The event 'CustomerJoined' is about the entity 'Customer'. A step can raise only an event about the process's entity 'Order'.")]
    [InlineData(
        "OrderPlaced", """{ "amount": "'many'", "status": "status" }""",
        ExpressionDiagnosticCodes.ResultTypeMismatch, "/steps/0/fields/amount", "The expression must be decimal, but it is text.")]
    [InlineData(
        "OrderPlaced", """{ "amount": "amount", "status": "status", "nope": "1" }""",
        DiagnosticCodes.UnknownEventPayloadField, "/steps/0/fields/nope", "The field 'nope' was not found. The event 'OrderPlaced' has no payload field with that name.")]
    [InlineData(
        "OrderPlaced", """{ "amount": "amount", "status": "status", "AMOUNT": "1" }""",
        DiagnosticCodes.UnknownEventPayloadField, "/steps/0/fields/AMOUNT", "The field 'amount' is already given by 'amount' in this step.")]
    [InlineData(
        "OrderPlaced", """{ "amount": "amount" }""",
        DiagnosticCodes.MissingEventPayloadField, "/steps/0/fields", "The field 'status' is a payload field of the event 'OrderPlaced', but the step does not give it.")]
    public void A_raised_event_problem_is_reported_at_its_path_in_the_step_and_gives_no_model(
        string @event, string fields, string code, string path, string message)
    {
        using var folder = Folder(Process("Order", $$"""
            [
              { "name": "announce", "type": "operation", "operation": "raiseEvent", "event": "{{@event}}", "fields": {{fields}}, "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """, start: "announce"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((code, "processes/order-review.json", path, message), (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.Message));
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData("customer.nope", ExpressionDiagnosticCodes.UnknownName)]
    [InlineData("status +", ExpressionDiagnosticCodes.SyntaxError)]
    public void A_payload_expression_gets_the_usual_expression_diagnostics_at_its_field(string expression, string code)
    {
        using var folder = Folder(Process("Order", $$"""
            [
              { "name": "announce", "type": "operation", "operation": "raiseEvent", "event": "OrderPlaced",
                "fields": { "amount": "amount", "status": "{{expression}}" }, "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """, start: "announce"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((code, "/steps/0/fields/status"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void A_raised_event_over_an_unknown_entity_still_checks_its_event_and_payload_keys()
    {
        using var folder = Folder(Process("Nope", """
            [
              { "name": "announce", "type": "operation", "operation": "raiseEvent", "event": "OrderPlaced",
                "fields": { "amount": "nope", "nope": "nope" }, "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """, start: "announce"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Equal(
            [
                (DiagnosticCodes.UnknownProcessEntity, "/entity"),
                (DiagnosticCodes.MissingEventPayloadField, "/steps/0/fields"),
                (DiagnosticCodes.UnknownEventPayloadField, "/steps/0/fields/nope"),
            ],
            result.Diagnostics.Select(diagnostic => (diagnostic.Code, diagnostic.Path)));
    }

    [Fact]
    public void An_event_whose_file_was_not_loaded_is_not_reported_again_by_a_raise()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "announce", "type": "operation", "operation": "raiseEvent", "event": "OrderShipped", "fields": {}, "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """, start: "announce"))
            .With("events/order-shipped.json", """{ "id": "12121212-1212-4212-8212-121212121209", "kind": "event", "name": "OrderShipped", "formatVersion": 1 }""");

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.NotEmpty(result.Diagnostics);
        Assert.All(result.Diagnostics, diagnostic => Assert.Equal(
            (DiagnosticCodes.SchemaViolation, "events/order-shipped.json"), (diagnostic.Code, diagnostic.File)));
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData(
        """{ "name": "submit", "type": "operation", "operation": "raiseEvent", "event": "OrderPlaced", "fields": {}, "set": { "status": "'x'" }, "next": "done" }""",
        "/steps/0/set")]
    [InlineData(
        """{ "name": "submit", "type": "operation", "operation": "raiseEvent", "event": "OrderPlaced", "fields": {}, "input": {}, "next": "done" }""",
        "/steps/0/input")]
    [InlineData(
        """{ "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "status": "'x'" }, "event": "OrderPlaced", "next": "done" }""",
        "/steps/0/event")]
    [InlineData(
        """{ "name": "submit", "type": "operation", "operation": "callConnector", "connector": { "name": "Purchasing", "operation": "createOrder" }, "input": {}, "fields": {}, "next": "done" }""",
        "/steps/0/fields")]
    public void A_property_of_another_operation_on_a_raise_and_an_event_on_another_operation_are_schema_violations(string step, string path)
    {
        using var folder = Folder(Process("Order", $$"""[{{step}}, { "name": "done", "type": "end" }]""", start: "submit"), Purchasing);

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.SchemaViolation, "processes/order-review.json", path), (diagnostic.Code, diagnostic.File, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void An_operation_next_joins_the_step_graph_checks()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "status": "'x'" }, "next": "missing" },
              { "name": "loop", "type": "operation", "operation": "updateRecord", "set": { "status": "'y'" }, "next": "loop" },
              { "name": "done", "type": "end" }
            ]
            """, start: "submit"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Equal(
            [
                (DiagnosticCodes.UnknownStep, "/steps/0/next"),
                (DiagnosticCodes.UnreachableStep, "/steps/1"),
                (DiagnosticCodes.StepWithoutEnd, "/steps/1"),
                (DiagnosticCodes.ProcessStepCycle, "/steps/1/next"),
                (DiagnosticCodes.UnreachableStep, "/steps/2"),
            ],
            result.Diagnostics.Select(diagnostic => (diagnostic.Code, diagnostic.Path)));
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "status": "'x'" } }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "set": { "status": "'x'" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "updateRecord", "set": {}, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "status": "" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "status": "'x'" }, "next": "done", "otherwise": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "decision", "branches": [{ "name": "branch1", "when": "true", "next": "done" }], "otherwise": "done", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "end", "set": { "status": "'x'" } }""")]
    [InlineData("""{ "name": "submit", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview" }""")]
    [InlineData("""{ "name": "submit", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview", "outcomes": [] }""")]
    [InlineData("""{ "name": "submit", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview", "outcomes": [{ "name": "ok", "label": { "textKey": "task.approve" }, "next": "done" }], "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "" }, "form": "OrderReview", "outcomes": [{ "name": "ok", "label": { "textKey": "task.approve" }, "next": "done" }] }""")]
    [InlineData("""{ "name": "submit", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "queue": "x" }, "form": "OrderReview", "outcomes": [{ "name": "ok", "label": { "textKey": "task.approve" }, "next": "done" }] }""")]
    [InlineData("""{ "name": "submit", "type": "task", "assignee": { "role": "finance" }, "form": "OrderReview", "outcomes": [{ "name": "ok", "label": { "textKey": "task.approve" }, "next": "done" }] }""")]
    [InlineData("""{ "name": "submit", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview", "outcomes": [{ "name": "ok", "next": "done" }] }""")]
    [InlineData("""{ "name": "submit", "type": "decision", "branches": [{ "name": "branch1", "when": "true", "next": "done" }], "otherwise": "done", "form": "OrderReview" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "status": "'x'" }, "next": "done", "outcomes": [{ "name": "ok", "label": { "textKey": "task.approve" }, "next": "done" }] }""")]
    [InlineData("""{ "name": "submit", "type": "end", "dueIn": "P3D" }""")]
    [InlineData("""{ "name": "submit", "type": "end", "wait": "PT1H" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "status": "'x'" }, "until": "now()", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "timer", "wait": "PT1H" }""")]
    [InlineData("""{ "name": "submit", "type": "timer", "wait": "", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "timer", "wait": "PT1H", "set": { "status": "'x'" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "timer", "wait": "PT1H", "dueIn": "P3D", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "timer", "wait": "PT1H", "entity": "Order", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "timer", "wait": "PT1H", "events": [{ "event": "OrderPlaced", "next": "done" }], "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "end", "events": [{ "event": "OrderPlaced", "next": "done" }] }""")]
    [InlineData("""{ "name": "submit", "type": "waitEvent", "events": [{ "event": "OrderPlaced" }] }""")]
    [InlineData("""{ "name": "submit", "type": "waitEvent", "events": [{ "event": "OrderPlaced", "next": "done", "timeout": { "after": "P1D", "next": "done" } }] }""")]
    [InlineData("""{ "name": "submit", "type": "waitEvent", "events": [{ "next": "done" }] }""")]
    [InlineData("""{ "name": "submit", "type": "waitEvent", "events": [{ "event": "OrderPlaced", "when": "", "next": "done" }] }""")]
    [InlineData("""{ "name": "submit", "type": "waitEvent", "event": "OrderPlaced" }""")]
    [InlineData("""{ "name": "submit", "type": "waitEvent", "event": "OrderPlaced", "when": "", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "waitEvent", "event": "OrderPlaced", "timeout": { "after": "P1D" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "waitEvent", "event": "OrderPlaced", "timeout": { "next": "done" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "waitEvent", "event": "OrderPlaced", "timeout": { "after": "P1D", "next": "done", "extra": 1 }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "waitEvent", "event": "OrderPlaced", "wait": "PT1H", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "waitEvent", "event": "OrderPlaced", "deadline": { "after": "P1D", "next": "done" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "timer", "wait": "PT1H", "when": "true", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "timer", "wait": "PT1H", "timeout": { "after": "P1D", "next": "done" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "status": "'x'" }, "when": "true", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "end", "deadline": { "after": "P1D", "next": "done" } }""")]
    [InlineData("""{ "name": "submit", "type": "decision", "branches": [{ "name": "branch1", "when": "true", "next": "done" }], "otherwise": "done", "deadline": { "after": "P1D", "next": "done" } }""")]
    [InlineData("""{ "name": "submit", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview", "outcomes": [{ "name": "ok", "label": { "textKey": "task.approve" }, "next": "done" }], "deadline": { "after": "P1D" } }""")]
    [InlineData("""{ "name": "submit", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview", "outcomes": [{ "name": "ok", "label": { "textKey": "task.approve" }, "next": "done" }], "deadline": { "next": "done" } }""")]
    [InlineData("""{ "name": "submit", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview", "outcomes": [{ "name": "ok", "label": { "textKey": "task.approve" }, "next": "done" }], "deadline": { "after": "", "next": "done" } }""")]
    [InlineData("""{ "name": "submit", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview", "outcomes": [{ "name": "ok", "label": { "textKey": "task.approve" }, "next": "done" }], "deadline": { "after": "P1D", "next": "done", "escalate": true } }""")]
    [InlineData("""{ "name": "submit", "type": "end", "escalations": [{ "name": "escalation1", "after": "P1D", "reassign": { "role": "finance" } }] }""")]
    [InlineData("""{ "name": "submit", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview", "outcomes": [{ "name": "ok", "label": { "textKey": "task.approve" }, "next": "done" }], "escalations": [{ "name": "escalation1", "after": "P1D", "reassign": { "role": "finance" }, "extra": true }] }""")]
    [InlineData("""{ "name": "submit", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview", "outcomes": [{ "name": "ok", "label": { "textKey": "task.approve" }, "next": "done" }], "escalations": [{ "name": "escalation1", "after": "P1D", "notify": { "to": [{ "role": "finance" }], "channels": ["inApp"], "message": { "subject": { "textKey": "a" }, "body": { "textKey": "b" } }, "next": "done" } }] }""")]
    [InlineData("""{ "name": "submit", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview", "outcomes": [{ "name": "ok", "label": { "textKey": "task.approve" }, "next": "done" }], "escalations": [{ "reassign": { "role": "finance" } }] }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "updateRecord", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "status": "'x'" }, "input": { "amount": "1" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "status": "'x'" }, "output": { "count": "amount" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "status": "'x'" }, "retry": { "attempts": 2 }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "callConnector", "input": {}, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "callConnector", "connector": { "name": "Purchasing", "operation": "createOrder" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "callConnector", "connector": { "name": "Purchasing" }, "input": {}, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "callConnector", "connector": { "name": "Purchasing", "operation": "createOrder", "version": "2" }, "input": {}, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "callConnector", "connector": { "name": "Purchasing", "operation": "createOrder" }, "input": { "amount": "" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "callConnector", "connector": { "name": "Purchasing", "operation": "createOrder" }, "input": {}, "output": { "count": "not a name" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "callConnector", "connector": { "name": "Purchasing", "operation": "createOrder" }, "input": {}, "retry": { "attempts": 0 }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "callConnector", "connector": { "name": "Purchasing", "operation": "createOrder" }, "input": {}, "retry": { "attempts": 11 }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "callConnector", "connector": { "name": "Purchasing", "operation": "createOrder" }, "input": {}, "retry": { "attempts": 2.5 }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "callConnector", "connector": { "name": "Purchasing", "operation": "createOrder" }, "input": {}, "retry": { "backoff": "" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "callConnector", "connector": { "name": "Purchasing", "operation": "createOrder" }, "input": {}, "retry": { "delay": "PT1S" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "decision", "branches": [{ "name": "branch1", "when": "true", "next": "done" }], "otherwise": "done", "retry": { "attempts": 2 } }""")]
    [InlineData("""{ "name": "submit", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview", "outcomes": [{ "name": "ok", "label": { "textKey": "task.approve" }, "next": "done" }], "input": {} }""")]
    [InlineData("""{ "name": "submit", "type": "end", "connector": { "name": "Purchasing", "operation": "createOrder" } }""")]
    [InlineData("""{ "name": "submit", "type": "end", "output": {} }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "raiseEvent", "fields": {}, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "raiseEvent", "event": "OrderPlaced", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "raiseEvent", "event": "OrderPlaced", "fields": { "amount": "" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "raiseEvent", "event": "OrderPlaced", "fields": { "not a name": "1" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "raiseEvent", "event": "OrderPlaced", "fields": {}, "retry": { "attempts": 2 }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "raiseEvent", "event": "OrderPlaced", "fields": {}, "output": {}, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "decision", "branches": [{ "name": "branch1", "when": "true", "next": "done" }], "otherwise": "done", "event": "OrderPlaced" }""")]
    [InlineData("""{ "name": "submit", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview", "outcomes": [{ "name": "ok", "label": { "textKey": "task.approve" }, "next": "done" }], "fields": {} }""")]
    [InlineData("""{ "name": "submit", "type": "end", "event": "OrderPlaced" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "status": "'x'" }, "subject": "customer", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "status": "'x'" }, "process": "Child", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "operation", "operation": "updateRecord", "set": { "status": "'x'" }, "parameters": {}, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "decision", "branches": [{ "name": "branch1", "when": "true", "next": "done" }], "otherwise": "done", "process": "Child" }""")]
    [InlineData("""{ "name": "submit", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview", "outcomes": [{ "name": "ok", "label": { "textKey": "task.approve" }, "next": "done" }], "subject": "customer" }""")]
    [InlineData("""{ "name": "submit", "type": "end", "parameters": {} }""")]
    [InlineData("""{ "name": "submit", "type": "decision", "branches": [{ "name": "branch1", "when": "true", "next": "done" }], "otherwise": "done", "completion": { "rule": "any" } }""")]
    [InlineData("""{ "name": "submit", "type": "subProcess", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "subProcess", "process": "Child" }""")]
    [InlineData("""{ "name": "submit", "type": "subProcess", "process": "not a name", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "subProcess", "process": "Child", "subject": "", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "subProcess", "process": "Child", "parameters": { "limit": "" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "subProcess", "process": "Child", "parameters": { "not a name": "1" }, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "subProcess", "process": "Child", "operation": "updateRecord", "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "subProcess", "process": "Child", "input": {}, "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "subProcess", "process": "Child", "branches": [{ "name": "branch1", "when": "true", "next": "done" }], "next": "done" }""")]
    [InlineData("""{ "name": "submit", "type": "subProcess", "process": "Child", "retry": { "attempts": 2 }, "next": "done" }""")]
    public void A_step_shape_the_schema_refuses_is_a_schema_violation(string step)
    {
        using var folder = Folder(Process("Order", $$"""[{{step}}, { "name": "done", "type": "end" }]""", start: "submit"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Contains(result.Diagnostics, diagnostic => diagnostic.Code == DiagnosticCodes.SchemaViolation && diagnostic.File == "processes/order-review.json");
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_task_step_compiles_into_the_model_with_its_assignee_form_due_duration_and_outcomes()
    {
        using var folder = Folder(Process("Order", TaskSteps(), start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var process = Assert.Single(result.Model.Processes);
        var review = Assert.IsType<TaskStepModel>(process.Steps[0]);
        Assert.Equal(
            ("review", new TextReference("order.review"), new FormReference(Guid.Parse(OrderReviewFormId), "OrderReview"), (TimeSpan?)TimeSpan.FromDays(3)),
            (review.Name, review.Label, review.Form, review.DueIn));
        Assert.Null(review.Assignee.Role);
        Assert.NotNull(review.Assignee.User);
        Assert.Equal("'u1'", review.Assignee.User.Expression);
        Assert.Equal("u1", Evaluate(review.Assignee.User, 0m));
        Assert.Equal(
            [("approve", new TextReference("task.approve"), "approved"), ("reject", new TextReference("task.reject"), "rejected")],
            review.Outcomes.Select(outcome => (outcome.Name, outcome.Label, outcome.Next)));
    }

    [Fact]
    public void A_task_deadline_compiles_into_the_model_with_its_duration_and_next_step()
    {
        using var folder = Folder(Process("Order", TaskSteps(deadline: """{ "after": "P1DT12H", "next": "rejected" }"""), start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var review = Assert.IsType<TaskStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Equal(new TaskDeadlineModel(TimeSpan.FromHours(36), "rejected"), review.Deadline);
    }

    [Fact]
    public void A_task_step_without_a_deadline_has_none_in_the_model()
    {
        using var folder = Folder(Process("Order", TaskSteps(), start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.NotNull(result.Model);
        Assert.Null(Assert.IsType<TaskStepModel>(Assert.Single(result.Model.Processes).Steps[0]).Deadline);
    }

    [Theory]
    [InlineData("P1M")]
    [InlineData("P0D")]
    [InlineData("soon")]
    public void A_task_deadline_that_is_not_a_positive_fixed_duration_is_reported_at_its_after(string after)
    {
        using var folder = Folder(Process("Order", TaskSteps(deadline: $$"""{ "after": "{{after}}", "next": "rejected" }"""), start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.InvalidTaskDueIn, "processes/order-review.json", "/steps/0/deadline/after"),
            (diagnostic.Code, diagnostic.File, diagnostic.Path));
        Assert.Contains($"'{after}'", diagnostic.Message, StringComparison.Ordinal);
        Assert.Contains("'deadline.after'", diagnostic.Message, StringComparison.Ordinal);
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_task_deadline_next_that_names_no_step_is_reported_at_its_next()
    {
        using var folder = Folder(Process("Order", TaskSteps(deadline: """{ "after": "P1D", "next": "missing" }"""), start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.UnknownStep, "processes/order-review.json", "/steps/0/deadline/next"),
            (diagnostic.Code, diagnostic.File, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_step_reached_only_through_a_deadline_is_reachable_and_a_deadline_loop_is_allowed()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "review", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview",
                "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "done" }],
                "deadline": { "after": "P1D", "next": "late" } },
              { "name": "late", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview",
                "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "done" }],
                "deadline": { "after": "P1D", "next": "late" } },
              { "name": "done", "type": "end" }
            ]
            """, start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
    }

    /// <summary>
    /// A parallel step <c>reviews</c> with the branches <c>legal</c>, a task, and <c>finance</c>, which starts when <c>amount &gt; 1000</c>,
    /// then the end step <c>done</c>. The arguments replace the transitions that the tests break.
    /// </summary>
    private static string ParallelSteps(
        string reviewsNext = "done", string? legalOutcomeNext = null, string legalForm = "OrderReview", string legalEnd = "legalDone") =>
        $$"""
            [
              { "name": "reviews", "type": "parallel", "next": "{{reviewsNext}}", "branches": [
                { "name": "legal", "start": "legalReview", "steps": [
                  { "name": "legalReview", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "{{legalForm}}",
                    "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "{{legalOutcomeNext ?? legalEnd}}" }] },
                  { "name": "{{legalEnd}}", "type": "end" }
                ] },
                { "name": "finance", "when": "amount > 1000", "start": "financeUpdate", "steps": [
                  { "name": "financeUpdate", "type": "operation", "operation": "updateRecord", "set": { "status": "'Checked'" }, "next": "financeDone" },
                  { "name": "financeDone", "type": "end" }
                ] }
              ] },
              { "name": "done", "type": "end" }
            ]
            """;

    [Fact]
    public void A_parallel_step_with_two_branches_compiles_into_the_model()
    {
        using var folder = Folder(Process("Order", ParallelSteps(), start: "reviews"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var block = Assert.IsType<ParallelStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Equal(("reviews", "done", StepCompletionDefinition.All), (block.Name, block.Next, block.Completion.Rule));
        Assert.Equal(["legal", "finance"], block.Branches.Select(branch => branch.Name));
        Assert.Null(block.Branches[0].When);
        Assert.NotNull(block.Branches[1].When);
        Assert.Equal(("legalReview", "financeUpdate"), (block.Branches[0].Start, block.Branches[1].Start));
        Assert.IsType<TaskStepModel>(block.Branches[0].Steps[0]);
        Assert.IsType<EndStepModel>(block.Branches[0].Steps[1]);
        Assert.IsType<OperationStepModel>(block.Branches[1].Steps[0]);
    }

    [Fact]
    public void A_top_level_transition_that_names_a_step_of_a_branch_is_reported_as_crossing_a_block()
    {
        using var folder = Folder(Process("Order", ParallelSteps(reviewsNext: "legalDone"), start: "reviews"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics, found => found.Code == DiagnosticCodes.TransitionCrossesBlock);
        Assert.Equal(("processes/order-review.json", "/steps/0/next"), (diagnostic.File, diagnostic.Path));
        Assert.Contains("'legalDone'", diagnostic.Message, StringComparison.Ordinal);
        Assert.Contains("'/steps/0/branches/0/steps/1'", diagnostic.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(result.Diagnostics, found => found.Code == DiagnosticCodes.UnknownStep);
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_branch_transition_that_names_a_top_level_step_is_reported_as_crossing_a_block()
    {
        using var folder = Folder(Process("Order", ParallelSteps(legalOutcomeNext: "done"), start: "reviews"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics, found => found.Code == DiagnosticCodes.TransitionCrossesBlock);
        Assert.Equal(("processes/order-review.json", "/steps/0/branches/0/steps/0/outcomes/0/next"), (diagnostic.File, diagnostic.Path));
        Assert.Contains("'/steps/1'", diagnostic.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(result.Diagnostics, found => found.Code == DiagnosticCodes.UnknownStep);
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_branch_step_named_like_a_top_level_step_is_reported_once_at_its_name()
    {
        using var folder = Folder(Process("Order", ParallelSteps(legalEnd: "done"), start: "reviews"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.DuplicateStepName, "processes/order-review.json", "/steps/0/branches/0/steps/1/name"),
            (diagnostic.Code, diagnostic.File, diagnostic.Path));
        Assert.Equal("The step name 'done' is already used by step 'done' at '/steps/1'.", diagnostic.Message);
        Assert.Null(result.Model);
    }

    /// <summary>A parallel step <c>reviews</c> with the given JSON <paramref name="branches"/> and optional <paramref name="completion"/>, then the end step <c>done</c>.</summary>
    private static string ParallelBlock(string branches, string? completion = null) =>
        $$"""
            [
              { "name": "reviews", "type": "parallel", "next": "done", "branches": {{branches}}{{(completion is null ? "" : ", \"completion\": " + completion)}} },
              { "name": "done", "type": "end" }
            ]
            """;

    private const string LegalBranch = """{ "name": "legal", "start": "legalDone", "steps": [{ "name": "legalDone", "type": "end" }] }""";

    /// <summary>The steps of a process that nests <paramref name="depth"/> parallel blocks, one inside the other.</summary>
    private static string NestedBlocks(int depth, int level = 1) =>
        level > depth
            ? """[{ "name": "leaf", "type": "end" }]"""
            : $$"""
                [
                  { "name": "p{{level}}", "type": "parallel", "next": "e{{level}}", "branches": [
                    { "name": "b{{level}}", "start": "{{(level == depth ? "leaf" : $"p{level + 1}")}}", "steps": {{NestedBlocks(depth, level + 1)}} }
                  ] },
                  { "name": "e{{level}}", "type": "end" }
                ]
                """;

    [Fact]
    public void Blocks_nested_past_the_limit_are_reported_once_at_the_first_block_past_it()
    {
        using var folder = Folder(Process("Order", NestedBlocks(6), start: "p1"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.BlockTooDeep, "/steps/0" + string.Concat(Enumerable.Repeat("/branches/0/steps/0", 5))),
            (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void Blocks_nested_to_the_limit_compile()
    {
        using var folder = Folder(Process("Order", NestedBlocks(5), start: "p1"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
    }

    [Fact]
    public void A_parallel_step_with_no_branches_is_reported_at_its_branches()
    {
        using var folder = Folder(Process("Order", ParallelBlock("[]"), start: "reviews"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidParallelBranches, "/steps/0/branches"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void A_branch_without_a_start_is_reported_once_at_the_branch()
    {
        using var folder = Folder(Process(
            "Order",
            ParallelBlock($$"""[{{LegalBranch}}, { "name": "finance", "steps": [{ "name": "financeDone", "type": "end" }] }]"""),
            start: "reviews"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidParallelBranches, "/steps/0/branches/1"), (diagnostic.Code, diagnostic.Path));
    }

    [Theory]
    [InlineData("""{ "name": "legal", "start": "legalDone" }""")]
    [InlineData("""{ "name": "legal", "start": "legalDone", "steps": [] }""")]
    public void A_branch_without_steps_is_reported_once_at_the_branch(string branch)
    {
        using var folder = Folder(Process("Order", ParallelBlock($"[{branch}]"), start: "reviews"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidParallelBranches, "/steps/0/branches/0"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void A_branch_name_that_differs_from_an_earlier_one_only_in_letter_case_is_reported_at_the_later_branch()
    {
        using var folder = Folder(Process(
            "Order",
            ParallelBlock($$"""[{{LegalBranch}}, { "name": "Legal", "start": "otherDone", "steps": [{ "name": "otherDone", "type": "end" }] }]"""),
            start: "reviews"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidParallelBranches, "/steps/0/branches/1"), (diagnostic.Code, diagnostic.Path));
    }

    [Theory]
    [InlineData("""{ "rule": "first" }""")]
    [InlineData("""{ "rule": "count", "count": 0 }""")]
    [InlineData("""{ "rule": "count", "count": 1.5 }""")]
    [InlineData("""{ "rule": "count" }""")]
    [InlineData("""{ "rule": "condition" }""")]
    [InlineData("""{ "rule": "all", "condition": "amount > 1000" }""")]
    public void A_wrong_parallel_completion_is_reported_once_at_the_completion(string completion)
    {
        using var folder = Folder(Process("Order", ParallelBlock($"[{LegalBranch}]", completion), start: "reviews"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidCompletion, "/steps/0/completion"), (diagnostic.Code, diagnostic.Path));
    }

    [Theory]
    [InlineData("""{ "rule": "any" }""")]
    [InlineData("""{ "rule": "count", "count": 1 }""")]
    [InlineData("""{ "rule": "condition", "condition": "amount > 1000" }""")]
    public void A_parallel_completion_that_fits_its_rule_compiles(string completion)
    {
        using var folder = Folder(Process("Order", ParallelBlock($"[{LegalBranch}]", completion), start: "reviews"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
    }

    [Fact]
    public void A_branch_task_that_names_an_unknown_form_is_reported_at_its_nested_form()
    {
        using var folder = Folder(Process("Order", ParallelSteps(legalForm: "Nope"), start: "reviews"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.UnknownTaskForm, "processes/order-review.json", "/steps/0/branches/0/steps/0/form"),
            (diagnostic.Code, diagnostic.File, diagnostic.Path));
        Assert.Null(result.Model);
    }

    /// <summary>
    /// A repeat step <c>loop</c> with the given JSON <paramref name="properties"/> that go with its kind, then the end step <c>done</c>.
    /// Its body is <paramref name="body"/>, which starts at <c>bump</c> by default.
    /// </summary>
    private static string RepeatSteps(string properties, string? body = null, string start = "bump") =>
        $$"""
            [
              { "name": "loop", "type": "repeat", {{properties}}, "start": "{{start}}", "next": "done", "steps": {{body ?? RepeatBody}} },
              { "name": "done", "type": "end" }
            ]
            """;

    private const string RepeatBody = """
        [
          { "name": "bump", "type": "operation", "operation": "updateRecord", "set": { "status": "'Checked'" }, "next": "bumped" },
          { "name": "bumped", "type": "end" }
        ]
        """;

    [Fact]
    public void A_while_repeat_with_max_passes_and_max_time_compiles_into_the_model()
    {
        using var folder = Folder(Process(
            "Order", RepeatSteps("""
                "while": "status != 'Checked'", "maxPasses": 10, "maxTime": "PT1H", "waitBetween": "PT5M", "stopWhen": "amount > 5000"
                """),
            start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var repeat = Assert.IsType<RepeatStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Equal(("loop", "while", "bump", "done", 10), (repeat.Name, repeat.Kind, repeat.Start, repeat.Next, repeat.MaxPasses));
        Assert.Equal((TimeSpan.FromHours(1), TimeSpan.FromMinutes(5)), (repeat.MaxTime, repeat.WaitBetween));
        Assert.Equal("status != 'Checked'", repeat.While?.Expression);
        Assert.Equal("amount > 5000", repeat.StopWhen?.Expression);
        Assert.Null(repeat.Until);
        Assert.Equal(["bump", "bumped"], repeat.Steps.Select(step => step.Name));
        Assert.IsType<OperationStepModel>(repeat.Steps[0]);
    }

    [Fact]
    public void A_for_each_repeat_over_a_child_collection_with_at_once_and_a_skipping_end_compiles_into_the_model()
    {
        using var folder = Folder(Process(
            "Order", RepeatSteps(
                """ "forEach": "lines", "atOnce": 5 """,
                body: """
                    [
                      { "name": "check", "type": "decision", "branches": [{ "name": "big", "when": "amount > 1000", "next": "skipLine" }], "otherwise": "keep" },
                      { "name": "skipLine", "type": "end", "skip": true },
                      { "name": "keep", "type": "end" }
                    ]
                    """,
                start: "check"),
            start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var repeat = Assert.IsType<RepeatStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Equal(("forEach", "lines", 5, null), (repeat.Kind, repeat.ForEachField, repeat.AtOnce, repeat.ForEachDataSource));
        Assert.Null(repeat.MaxPasses);
        Assert.True(Assert.IsType<EndStepModel>(repeat.Steps[1]).Skip);
        Assert.False(Assert.IsType<EndStepModel>(repeat.Steps[2]).Skip);
    }

    [Fact]
    public void A_times_repeat_checks_its_count_as_an_integer_and_a_for_each_over_a_data_source_compiles()
    {
        using var times = Folder(Process("Order", RepeatSteps(""" "times": "3" """), start: "loop"));
        using var dataSource = Folder(Process("Order", RepeatSteps(""" "forEach": { "dataSource": "OrderList" } """), start: "loop"))
            .With("data-sources/order-list.json", """
                { "id": "77777777-7777-4777-8777-777777777771", "kind": "dataSource", "name": "OrderList", "formatVersion": 1, "entity": "Order",
                  "fields": [ { "name": "status", "path": "status" } ] }
                """);

        var timesResult = ApplicationCompiler.Compile(times.Path);
        var dataSourceResult = ApplicationCompiler.Compile(dataSource.Path);

        Assert.Empty(timesResult.Diagnostics);
        Assert.Empty(dataSourceResult.Diagnostics);
        var repeat = Assert.IsType<RepeatStepModel>(Assert.Single(dataSourceResult.Model!.Processes).Steps[0]);
        Assert.Equal(("forEach", null), (repeat.Kind, repeat.ForEachField));
        Assert.Equal("OrderList", repeat.ForEachDataSource?.Name);
        Assert.Equal("3", Assert.IsType<RepeatStepModel>(Assert.Single(timesResult.Model!.Processes).Steps[0]).Times?.Expression);
    }

    [Theory]
    [InlineData(""" "while": "status != 'Done'", "times": "3", "maxPasses": 5 """)]
    [InlineData(""" "forEach": "lines", "until": "true", "maxPasses": 5 """)]
    [InlineData(""" "maxPasses": 5 """)]
    public void A_repeat_without_exactly_one_kind_is_reported_once_at_the_step(string properties)
    {
        using var folder = Folder(Process("Order", RepeatSteps(properties), start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidRepeatKind, "/steps/0"), (diagnostic.Code, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData("status", "The field 'status' is not a child collection or a references field. A repeat goes over one of those, or a data source.")]
    [InlineData("nope", "The field 'nope' was not found. The entity 'Order' has no field with that name. A repeat goes over a child collection or a references field.")]
    public void A_for_each_over_a_field_that_is_not_a_list_is_reported_at_the_for_each(string field, string message)
    {
        using var folder = Folder(Process("Order", RepeatSteps($$""" "forEach": "{{field}}" """), start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidRepeatItems, "/steps/0/forEach", message), (diagnostic.Code, diagnostic.Path, diagnostic.Message));
    }

    [Fact]
    public void A_for_each_over_an_unknown_data_source_is_reported_at_the_for_each()
    {
        using var folder = Folder(Process("Order", RepeatSteps(""" "forEach": { "dataSource": "Nope" } """), start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidRepeatItems, "/steps/0/forEach"), (diagnostic.Code, diagnostic.Path));
        Assert.Contains("'Nope'", diagnostic.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void A_for_each_over_a_name_in_a_process_without_a_subject_is_reported_at_the_for_each()
    {
        using var folder = Folder(Process("Order", """[{ "name": "done", "type": "end" }]""", start: "done"))
            .With("processes/order-review.json", SubjectlessProcess(
                """[{ "name": "count", "type": "integer" }]""",
                RepeatSteps(""" "forEach": "lines" """, body: """[{ "name": "bump", "type": "end" }]"""),
                start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidRepeatItems, "/steps/0/forEach"), (diagnostic.Code, diagnostic.Path));
    }

    [Theory]
    [InlineData(""" "while": "status != 'Done'" """, "/steps/0/maxPasses")]
    [InlineData(""" "while": "status != 'Done'", "maxPasses": 0 """, "/steps/0/maxPasses")]
    [InlineData(""" "until": "true", "maxPasses": 2.5 """, "/steps/0/maxPasses")]
    [InlineData(""" "while": "status != 'Done'", "maxPasses": 5, "atOnce": 2 """, "/steps/0/atOnce")]
    [InlineData(""" "forEach": "lines", "maxPasses": 5 """, "/steps/0/maxPasses")]
    [InlineData(""" "times": "3", "maxTime": "PT1H" """, "/steps/0/maxTime")]
    [InlineData(""" "times": "3", "atOnce": 0 """, "/steps/0/atOnce")]
    [InlineData(""" "forEach": "lines", "atOnce": 1.5 """, "/steps/0/atOnce")]
    public void A_repeat_limit_that_does_not_fit_its_kind_is_reported_at_the_property(string properties, string path)
    {
        using var folder = Folder(Process("Order", RepeatSteps(properties), start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidRepeatLimits, path), (diagnostic.Code, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData(""" "forEach": "lines", "waitBetween": "P1M" """, "/steps/0/waitBetween")]
    [InlineData(""" "forEach": "lines", "waitBetween": "PT0S" """, "/steps/0/waitBetween")]
    [InlineData(""" "while": "status != 'Done'", "maxPasses": 5, "maxTime": "P1Y" """, "/steps/0/maxTime")]
    [InlineData(""" "until": "true", "maxPasses": 5, "maxTime": "soon" """, "/steps/0/maxTime")]
    public void A_repeat_duration_that_is_not_positive_and_fixed_is_reported_at_the_property(string properties, string path)
    {
        using var folder = Folder(Process("Order", RepeatSteps(properties), start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidTaskDueIn, path), (diagnostic.Code, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData("""{ "name": "done", "type": "end", "skip": true }""", "/steps/1/skip")]
    [InlineData("""{ "name": "done", "type": "end", "skip": false }""", "/steps/1/skip")]
    public void An_end_with_skip_outside_a_repeat_body_is_reported_at_the_skip(string end, string path)
    {
        using var folder = Folder(Process(
            "Order", $$"""[{ "name": "loop", "type": "repeat", "times": "2", "start": "bump", "next": "done", "steps": {{RepeatBody}} }, {{end}}]""", start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.SkipOutsideRepeat, path), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void An_end_with_skip_in_a_parallel_branch_inside_a_repeat_body_is_reported_at_its_nested_skip()
    {
        using var folder = Folder(Process(
            "Order", RepeatSteps(
                """ "times": "2" """,
                body: """
                    [
                      { "name": "split", "type": "parallel", "next": "bumped", "branches": [
                        { "name": "one", "start": "inner", "steps": [{ "name": "inner", "type": "end", "skip": true }] }
                      ] },
                      { "name": "bumped", "type": "end", "skip": true }
                    ]
                    """,
                start: "split"),
            start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.SkipOutsideRepeat, "/steps/0/steps/0/branches/0/steps/0/skip"), (diagnostic.Code, diagnostic.Path));
    }

    /// <summary>
    /// The operation step <c>update</c>, with the given JSON <paramref name="onError"/>, then the end steps <c>done</c> and <c>failed</c>.
    /// </summary>
    private static string ErrorPathSteps(string onError) =>
        $$"""
            [
              { "name": "update", "type": "operation", "operation": "updateRecord", "set": { "status": "'Checked'" }, "next": "done", "onError": {{onError}} },
              { "name": "done", "type": "end" },
              { "name": "failed", "type": "end" }
            ]
            """;

    [Fact]
    public void An_onError_entry_with_an_unknown_kind_is_reported()
    {
        using var folder = Folder(Process("Order", ErrorPathSteps("""[{ "error": "timeout", "next": "failed" }]"""), start: "update"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidErrorPath, "/steps/0/onError/0"), (diagnostic.Code, diagnostic.Path));
        Assert.Contains("'timeout'", diagnostic.Message, StringComparison.Ordinal);
        Assert.Null(result.Model);
    }

    [Fact]
    public void An_onError_kind_is_matched_exactly_so_a_kind_in_another_letter_case_is_unknown()
    {
        using var folder = Folder(Process("Order", ErrorPathSteps("""[{ "error": "Call", "next": "failed" }]"""), start: "update"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidErrorPath, "/steps/0/onError/0"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void An_onError_kind_that_an_earlier_entry_has_is_reported_at_the_later_entry()
    {
        using var folder = Folder(Process(
            "Order",
            ErrorPathSteps("""[{ "error": "call", "next": "failed" }, { "error": "any", "next": "failed" }, { "error": "call", "next": "failed" }]"""),
            start: "update"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidErrorPath, "/steps/0/onError/2"), (diagnostic.Code, diagnostic.Path));
        Assert.Contains("'/steps/0/onError/0'", diagnostic.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void An_onError_on_an_end_step_is_reported_at_each_entry()
    {
        using var folder = Folder(Process(
            "Order",
            """
            [
              { "name": "update", "type": "operation", "operation": "updateRecord", "set": { "status": "'Checked'" }, "next": "done" },
              { "name": "done", "type": "end", "onError": [{ "error": "any", "next": "failed" }, { "error": "call", "next": "failed" }] },
              { "name": "failed", "type": "end" }
            ]
            """,
            start: "update"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Equal(
            [(DiagnosticCodes.InvalidErrorPath, "/steps/1/onError/0"), (DiagnosticCodes.InvalidErrorPath, "/steps/1/onError/1")],
            result.Diagnostics.Select(diagnostic => (diagnostic.Code, diagnostic.Path)));
        Assert.Null(result.Model);
    }

    [Fact]
    public void An_onError_next_that_names_no_step_is_reported_as_an_unknown_step()
    {
        using var folder = Folder(Process("Order", ErrorPathSteps("""[{ "error": "any", "next": "nowhere" }]"""), start: "update"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Contains(result.Diagnostics, found => (found.Code, found.Path) == (DiagnosticCodes.UnknownStep, "/steps/0/onError/0/next"));
        Assert.DoesNotContain(result.Diagnostics, found => found.Code == DiagnosticCodes.InvalidErrorPath);
        Assert.Null(result.Model);
    }

    [Fact]
    public void An_onError_next_in_a_branch_that_names_a_top_level_step_is_reported_as_crossing_a_block()
    {
        using var folder = Folder(Process(
            "Order",
            """
            [
              { "name": "reviews", "type": "parallel", "next": "done", "branches": [
                { "name": "legal", "start": "legalDone", "steps": [{ "name": "legalDone", "type": "end" }] },
                { "name": "finance", "start": "financeUpdate", "steps": [
                  { "name": "financeUpdate", "type": "operation", "operation": "updateRecord", "set": { "status": "'Checked'" }, "next": "financeDone",
                    "onError": [{ "error": "any", "next": "done" }] },
                  { "name": "financeDone", "type": "end" }
                ] }
              ] },
              { "name": "done", "type": "end" }
            ]
            """,
            start: "reviews"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.TransitionCrossesBlock, "/steps/0/branches/1/steps/0/onError/0/next"), (diagnostic.Code, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void An_onError_that_leads_back_to_its_step_is_a_cycle()
    {
        using var folder = Folder(Process("Order", ErrorPathSteps("""[{ "error": "any", "next": "update" }]"""), start: "update"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics, found => found.Code == DiagnosticCodes.ProcessStepCycle);
        Assert.Equal("/steps/0/onError/0/next", diagnostic.Path);
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_valid_onError_compiles_on_a_top_level_step_and_on_a_branch_step()
    {
        using var folder = Folder(Process(
            "Order",
            """
            [
              { "name": "update", "type": "operation", "operation": "updateRecord", "set": { "status": "'Checked'" }, "next": "reviews",
                "onError": [{ "error": "record", "next": "fixUp" }, { "error": "any", "next": "failed" }] },
              { "name": "fixUp", "type": "operation", "operation": "updateRecord", "set": { "status": "'Fixed'" }, "next": "failed" },
              { "name": "failed", "type": "end" },
              { "name": "reviews", "type": "parallel", "next": "done", "branches": [
                { "name": "legal", "start": "legalDone", "steps": [{ "name": "legalDone", "type": "end" }] },
                { "name": "finance", "start": "financeUpdate", "steps": [
                  { "name": "financeUpdate", "type": "operation", "operation": "updateRecord", "set": { "status": "'Checked'" }, "next": "financeDone",
                    "onError": [{ "error": "any", "next": "financeFailed" }] },
                  { "name": "financeDone", "type": "end" },
                  { "name": "financeFailed", "type": "end" }
                ] }
              ] },
              { "name": "done", "type": "end" }
            ]
            """,
            start: "update"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var process = Assert.Single(result.Model.Processes);
        Assert.Equal([new StepErrorModel("record", "fixUp"), new StepErrorModel("any", "failed")], process.Steps[0].OnError);
        Assert.Empty(process.Steps[1].OnError);
        var block = Assert.IsType<ParallelStepModel>(process.Steps[3]);
        Assert.Equal([new StepErrorModel("any", "financeFailed")], block.Branches[1].Steps[0].OnError);
    }

    /// <summary>A body that loops from <c>check</c> back to <c>update</c> and <c>check</c>, with no waiting step, and ends at <c>finish</c>.</summary>
    private const string LoopingBody = """
        [
          { "name": "check", "type": "decision", "branches": [{ "name": "again", "when": "status != 'Checked'", "next": "update" }], "otherwise": "finish" },
          { "name": "update", "type": "operation", "operation": "updateRecord", "set": { "status": "'Checked'" }, "next": "check" },
          { "name": "finish", "type": "end" }
        ]
        """;

    [Fact]
    public void A_repeat_body_that_loops_back_to_its_start_without_a_waiting_step_compiles()
    {
        using var folder = Folder(Process("Order", RepeatSteps(""" "times": "3" """, LoopingBody, start: "check"), start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
    }

    [Fact]
    public void The_same_loop_at_the_top_level_is_reported_as_a_cycle()
    {
        using var folder = Folder(Process("Order", LoopingBody, start: "check"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.ProcessStepCycle, "/steps/1/next"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void A_cycle_in_a_repeat_body_that_does_not_return_to_its_start_is_still_reported()
    {
        using var folder = Folder(Process(
            "Order", RepeatSteps(
                """ "times": "3" """,
                body: """
                    [
                      { "name": "first", "type": "operation", "operation": "updateRecord", "set": { "status": "'A'" }, "next": "second" },
                      { "name": "second", "type": "operation", "operation": "updateRecord", "set": { "status": "'B'" }, "next": "third" },
                      { "name": "third", "type": "operation", "operation": "updateRecord", "set": { "status": "'C'" }, "next": "second" },
                      { "name": "bumped", "type": "end" }
                    ]
                    """,
                start: "first"),
            start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Contains(result.Diagnostics, found => (found.Code, found.Path) == (DiagnosticCodes.ProcessStepCycle, "/steps/0/steps/2/next"));
    }

    [Fact]
    public void A_repeat_body_step_whose_next_names_a_top_level_step_is_reported_at_the_nested_path()
    {
        using var folder = Folder(Process(
            "Order", RepeatSteps(
                """ "times": "3" """,
                body: """
                    [
                      { "name": "bump", "type": "operation", "operation": "updateRecord", "set": { "status": "'Checked'" }, "next": "done" },
                      { "name": "bumped", "type": "end" }
                    ]
                    """),
            start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Contains(result.Diagnostics, found => (found.Code, found.Path) == (DiagnosticCodes.TransitionCrossesBlock, "/steps/0/steps/0/next"));
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData(""" "while": "amount", "maxPasses": 3 """, "/steps/0/while")]
    [InlineData(""" "until": "status", "maxPasses": 3 """, "/steps/0/until")]
    [InlineData(""" "times": "status" """, "/steps/0/times")]
    [InlineData(""" "times": "3", "stopWhen": "amount" """, "/steps/0/stopWhen")]
    public void A_repeat_expression_of_the_wrong_type_is_reported_at_the_property(string properties, string path)
    {
        using var folder = Folder(Process("Order", RepeatSteps(properties), start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((ExpressionDiagnosticCodes.ResultTypeMismatch, path), (diagnostic.Code, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void Repeat_blocks_nested_past_the_limit_are_reported_once_at_the_first_block_past_it()
    {
        static string Nested(int level) =>
            level > 6
                ? """[{ "name": "leaf", "type": "end" }]"""
                : $$"""[{ "name": "r{{level}}", "type": "repeat", "times": "2", "as": "p{{level}}", "start": "{{(level == 6 ? "leaf" : $"r{level + 1}")}}", "next": "e{{level}}", "steps": {{Nested(level + 1)}} }, { "name": "e{{level}}", "type": "end" }]""";
        using var folder = Folder(Process("Order", Nested(1), start: "r1"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.BlockTooDeep, "/steps/0" + string.Concat(Enumerable.Repeat("/steps/0", 5))),
            (diagnostic.Code, diagnostic.Path));
    }

    private const string GatherVariables = """[{ "name": "quantities", "type": "integer", "list": true }, { "name": "statuses", "type": "text", "list": true }, { "name": "pairs", "type": "integer", "list": true }]""";

    private const string PassGather = """ "as": "line", "gather": { "into": "quantities", "value": "line.item.quantity" } """;

    [Fact]
    public void Try_find_step_finds_a_step_in_the_body_of_a_repeat_and_try_get_step_does_not()
    {
        using var folder = Folder(Process("Order", RepeatSteps(""" "forEach": "lines" """), start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var process = Assert.Single(result.Model.Processes);
        Assert.True(process.TryFindStep("BUMP", out var found));
        Assert.IsType<OperationStepModel>(found);
        Assert.True(process.TryFindStep("loop", out var repeat));
        Assert.IsType<RepeatStepModel>(repeat);
        Assert.False(process.TryGetStep("bump", out _));
        Assert.False(process.TryFindStep("missing", out _));
    }

    [Fact]
    public void A_for_each_repeat_that_names_its_pass_and_gathers_a_value_compiles_into_the_model()
    {
        using var folder = Folder(Process(
            "Order", RepeatSteps(
                $$""" "forEach": "lines", "atOnce": 5, {{PassGather}} """,
                body: """
                    [
                      { "name": "check", "type": "decision", "branches": [{ "name": "later", "when": "line.number > 2 and line.item.quantity > 1", "next": "skipLine" }], "otherwise": "keep" },
                      { "name": "skipLine", "type": "end", "skip": true },
                      { "name": "keep", "type": "end" }
                    ]
                    """,
                start: "check"),
            start: "loop",
            variables: GatherVariables));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var repeat = Assert.IsType<RepeatStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Equal("line", repeat.As);
        Assert.Equal(("quantities", "line.item.quantity"), (repeat.Gather?.Into, repeat.Gather?.Value.Expression));
        var decision = Assert.IsType<DecisionStepModel>(repeat.Steps[0]);
        Assert.Equal("line.number > 2 and line.item.quantity > 1", decision.Branches[0].When.Expression);
    }

    [Fact]
    public void A_repeat_without_as_names_its_pass_pass_and_gathers_nothing()
    {
        using var folder = Folder(Process(
            "Order", RepeatSteps(
                """ "times": "3" """,
                body: """
                    [
                      { "name": "check", "type": "decision", "branches": [{ "name": "later", "when": "pass.number > 1", "next": "keep" }], "otherwise": "keep" },
                      { "name": "keep", "type": "end" }
                    ]
                    """,
                start: "check"),
            start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        var repeat = Assert.IsType<RepeatStepModel>(Assert.Single(result.Model!.Processes).Steps[0]);
        Assert.Equal("pass", repeat.As);
        Assert.Null(repeat.Gather);
    }

    [Theory]
    [InlineData("status")]
    [InlineData("STATUS")]
    [InlineData("lines")]
    [InlineData("NeedsReview")]
    [InlineData("id")]
    [InlineData("outer")]
    public void A_pass_name_that_is_taken_or_reserved_is_reported_at_the_as(string name)
    {
        using var folder = Folder(Process("Order", RepeatSteps($$""" "times": "3", "as": "{{name}}" """), start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidRepeatPass, "/steps/0/as"), (diagnostic.Code, diagnostic.Path));
        Assert.Contains($"'{name}'", diagnostic.Message, StringComparison.Ordinal);
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_pass_name_that_names_a_parameter_is_reported_at_the_as_in_a_process_without_a_subject()
    {
        using var folder = Folder(Process("Order", """[{ "name": "done", "type": "end" }]""", start: "done"))
            .With("processes/order-review.json", SubjectlessProcess(
                """[{ "name": "count", "type": "integer" }]""",
                RepeatSteps(""" "times": "3", "as": "count" """, body: """[{ "name": "bump", "type": "end" }]"""),
                start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidRepeatPass, "/steps/0/as"), (diagnostic.Code, diagnostic.Path));
        Assert.Contains("parameter 'count'", diagnostic.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("total")]
    [InlineData("TAGS")]
    public void A_pass_name_that_names_a_variable_is_reported_at_the_as(string name)
    {
        using var folder = Folder(Process(
            "Order",
            RepeatSteps($$""" "times": "3", "as": "{{name}}" """),
            start: "loop",
            variables: """[{ "name": "total", "type": "integer" }, { "name": "tags", "type": "text", "list": true }]"""));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidRepeatPass, "/steps/0/as"), (diagnostic.Code, diagnostic.Path));
        Assert.Contains("process variable", diagnostic.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void A_set_variables_step_in_a_repeat_body_reads_the_variables_and_the_pass()
    {
        using var folder = Folder(Process(
            "Order",
            RepeatSteps(
                """ "times": "3" """,
                body: """
                    [
                      { "name": "bump", "type": "operation", "operation": "setVariables", "set": { "total": "total + pass.number" }, "next": "bumped" },
                      { "name": "bumped", "type": "end" }
                    ]
                    """),
            start: "loop",
            variables: """[{ "name": "total", "type": "integer" }]"""));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var repeat = Assert.IsType<RepeatStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        var set = Assert.IsType<SetVariablesStepModel>(repeat.Steps[0]);
        Assert.Equal([("total", "total + pass.number")], set.Set.Select(assignment => (assignment.Variable, assignment.Value.Expression)));
    }

    [Theory]
    [InlineData(""" "as": "line" """, """ "as": "LINE" """)]
    [InlineData("", "")]
    public void A_nested_repeat_that_repeats_an_outer_pass_name_is_reported_at_its_nested_as(string outerAs, string innerAs)
    {
        var outer = outerAs.Length == 0 ? "" : $", {outerAs}";
        var inner = innerAs.Length == 0 ? "" : $", {innerAs}";
        using var folder = Folder(Process(
            "Order", RepeatSteps(
                $$""" "forEach": "lines"{{outer}} """,
                body: $$"""
                    [
                      { "name": "again", "type": "repeat", "times": "2"{{inner}}, "start": "innerEnd", "next": "bumped", "steps": [{ "name": "innerEnd", "type": "end" }] },
                      { "name": "bumped", "type": "end" }
                    ]
                    """,
                start: "again"),
            start: "loop",
            variables: GatherVariables));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidRepeatPass, "/steps/0/steps/0/as"), (diagnostic.Code, diagnostic.Path));
        Assert.Contains("'loop'", diagnostic.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void A_nested_repeat_with_a_name_of_its_own_reads_both_passes()
    {
        using var folder = Folder(Process(
            "Order", RepeatSteps(
                """ "forEach": "lines", "as": "line" """,
                body: """
                    [
                      { "name": "again", "type": "repeat", "times": "line.number", "as": "round", "start": "check", "next": "bumped",
                        "gather": { "into": "pairs", "value": "line.item.quantity * round.number" },
                        "steps": [
                          { "name": "check", "type": "decision", "branches": [{ "name": "late", "when": "round.number > line.number", "next": "stop" }], "otherwise": "stop" },
                          { "name": "stop", "type": "end" }
                        ] },
                      { "name": "bumped", "type": "end" }
                    ]
                    """,
                start: "again"),
            start: "loop",
            variables: GatherVariables));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        var outer = Assert.IsType<RepeatStepModel>(Assert.Single(result.Model!.Processes).Steps[0]);
        var inner = Assert.IsType<RepeatStepModel>(outer.Steps[0]);
        Assert.Equal(("round", "line.number"), (inner.As, inner.Times?.Expression));
        Assert.Equal("line.item.quantity * round.number", inner.Gather?.Value.Expression);
    }

    [Fact]
    public void A_step_after_a_repeat_that_reads_its_pass_is_reported_as_an_unknown_name_at_the_expression()
    {
        using var folder = Folder(Process(
            "Order", $$"""
                [
                  { "name": "loop", "type": "repeat", "forEach": "lines", "as": "line", "start": "bump", "next": "check", "steps": {{RepeatBody}} },
                  { "name": "check", "type": "decision", "branches": [{ "name": "later", "when": "line.number > 1", "next": "done" }], "otherwise": "done" },
                  { "name": "done", "type": "end" }
                ]
                """,
            start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((ExpressionDiagnosticCodes.UnknownName, "/steps/1/branches/0/when"), (diagnostic.Code, diagnostic.Path));
    }

    [Theory]
    [InlineData(""" "while": "line.number < 3", "maxPasses": 3, "as": "line" """, "/steps/0/while")]
    [InlineData(""" "times": "line.number", "as": "line" """, "/steps/0/times")]
    [InlineData(""" "times": "3", "stopWhen": "line.number > 1", "as": "line" """, "/steps/0/stopWhen")]
    public void A_repeats_own_limit_does_not_read_its_own_pass(string properties, string path)
    {
        using var folder = Folder(Process("Order", RepeatSteps(properties), start: "loop"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((ExpressionDiagnosticCodes.UnknownName, path), (diagnostic.Code, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData("line.item.", ExpressionDiagnosticCodes.SyntaxError)]
    [InlineData("line.item.nope", ExpressionDiagnosticCodes.UnknownName)]
    [InlineData("line.nope", ExpressionDiagnosticCodes.UnknownName)]
    [InlineData("pass.number", ExpressionDiagnosticCodes.UnknownName)]
    [InlineData("line.number + 'x'", ExpressionDiagnosticCodes.TypeMismatch)]
    public void A_gathered_value_that_does_not_check_is_reported_at_the_value_with_its_own_code(string value, string code)
    {
        using var folder = Folder(Process(
            "Order", RepeatSteps($$""" "forEach": "lines", "as": "line", "gather": { "into": "quantities", "value": "{{value}}" } """), start: "loop", variables: GatherVariables));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((code, "/steps/0/gather/value"), (diagnostic.Code, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_pass_item_of_a_for_each_over_a_data_source_resolves_the_entitys_fields_in_a_process_without_a_subject()
    {
        using var folder = Folder(Process("Order", """[{ "name": "done", "type": "end" }]""", start: "done"))
            .With("data-sources/order-list.json", """
                { "id": "77777777-7777-4777-8777-777777777771", "kind": "dataSource", "name": "OrderList", "formatVersion": 1, "entity": "Order",
                  "fields": [ { "name": "status", "path": "status" } ] }
                """)
            .With("processes/order-review.json", SubjectlessProcess(
                """[{ "name": "count", "type": "integer" }]""",
                RepeatSteps(
                    """ "forEach": { "dataSource": "OrderList" }, "gather": { "into": "statuses", "value": "pass.item.status" } """,
                    body: """
                        [
                          { "name": "check", "type": "decision", "branches": [{ "name": "big", "when": "pass.item.amount > count and pass.number > 1", "next": "keep" }], "otherwise": "keep" },
                          { "name": "keep", "type": "end" }
                        ]
                        """,
                    start: "check"),
                start: "loop",
                variables: GatherVariables));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        var repeat = Assert.IsType<RepeatStepModel>(Assert.Single(result.Model!.Processes).Steps[0]);
        Assert.Equal(("pass", "pass.item.status"), (repeat.As, repeat.Gather?.Value.Expression));
    }

    [Theory]
    [InlineData("nope", """[{ "name": "quantities", "type": "integer", "list": true }]""")]
    [InlineData("quantities", """[{ "name": "quantities", "type": "integer" }]""")]
    public void A_gather_into_that_is_no_list_variable_is_reported_at_the_into(string into, string variables)
    {
        using var folder = Folder(Process(
            "Order",
            RepeatSteps($$""" "forEach": "lines", "as": "line", "gather": { "into": "{{into}}", "value": "line.item.quantity" } """),
            start: "loop",
            variables: variables));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.UnknownProcessVariable, "/steps/0/gather/into"), (diagnostic.Code, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_gather_into_a_list_variable_finds_it_ignoring_letter_case()
    {
        using var folder = Folder(Process(
            "Order",
            RepeatSteps(""" "forEach": "lines", "as": "line", "gather": { "into": "QUANTITIES", "value": "line.item.quantity" } """),
            start: "loop",
            variables: GatherVariables));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
    }

    [Fact]
    public void A_gather_into_a_variable_with_an_invalid_declaration_is_not_reported_again()
    {
        using var folder = Folder(Process(
            "Order",
            RepeatSteps(""" "forEach": "lines", "as": "line", "gather": { "into": "amount", "value": "line.item.quantity" } """),
            start: "loop",
            variables: """[{ "name": "amount", "type": "integer", "list": true }]"""));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidProcessVariable, "/variables/0"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void A_pass_item_of_a_for_each_over_a_child_collection_does_not_reach_a_field_of_the_subject()
    {
        using var folder = Folder(Process(
            "Order", RepeatSteps(""" "forEach": "lines", "as": "line", "gather": { "into": "statuses", "value": "line.item.status" } """), start: "loop", variables: GatherVariables));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((ExpressionDiagnosticCodes.UnknownName, "/steps/0/gather/value"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void A_task_step_assigned_to_a_role_with_no_due_date_compiles()
    {
        using var folder = Folder(Process("Order", TaskSteps(assignee: """{ "role": "finance" }""", dueIn: null), start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var review = Assert.IsType<TaskStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Equal((null, "finance", null), (review.Assignee.User, review.Assignee.Role, review.DueIn));
    }

    [Theory]
    [InlineData("""{ "user": "'u1'", "role": "finance" }""", "OrderReview", "P3D", "reject", DiagnosticCodes.InvalidTaskAssignee, "/steps/0/assignee", "A task's assignee must have exactly one of 'user' and 'role'.")]
    [InlineData("{}", "OrderReview", "P3D", "reject", DiagnosticCodes.InvalidTaskAssignee, "/steps/0/assignee", "A task's assignee must have exactly one of 'user' and 'role'.")]
    [InlineData("""{ "role": "finance" }""", "Nope", "P3D", "reject", DiagnosticCodes.UnknownTaskForm, "/steps/0/form", "The form 'Nope' was not found. No loaded form has that name.")]
    [InlineData("""{ "role": "finance" }""", "CustomerCard", "P3D", "reject", DiagnosticCodes.TaskFormOverOtherEntity, "/steps/0/form", "The form 'CustomerCard' is over the entity 'Customer'. A task's form must be over the process's entity 'Order'.")]
    [InlineData("""{ "role": "finance" }""", "OrderReview", "P0D", "reject", DiagnosticCodes.InvalidTaskDueIn, "/steps/0/dueIn", null)]
    [InlineData("""{ "role": "finance" }""", "OrderReview", "P1M", "reject", DiagnosticCodes.InvalidTaskDueIn, "/steps/0/dueIn", null)]
    [InlineData("""{ "role": "finance" }""", "OrderReview", "soon", "reject", DiagnosticCodes.InvalidTaskDueIn, "/steps/0/dueIn", null)]
    [InlineData("""{ "role": "finance" }""", "OrderReview", "P3D", "APPROVE", DiagnosticCodes.DuplicateOutcomeName, "/steps/0/outcomes/1/name", "The outcome name 'APPROVE' is already used by outcome 'approve' at '/steps/0/outcomes/0'.")]
    public void A_task_problem_is_reported_with_its_own_code_at_its_path_and_gives_no_model(
        string assignee, string form, string dueIn, string secondOutcome, string code, string path, string? message)
    {
        var steps = TaskSteps(assignee: assignee, form: form, dueIn: dueIn, secondOutcome: secondOutcome);
        using var folder = Folder(Process("Order", steps, start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((code, "processes/order-review.json", path), (diagnostic.Code, diagnostic.File, diagnostic.Path));
        if (message is not null)
        {
            Assert.Equal(message, diagnostic.Message);
        }
        else
        {
            Assert.Contains($"'{dueIn}'", diagnostic.Message, StringComparison.Ordinal);
        }

        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData("amount", ExpressionDiagnosticCodes.ResultTypeMismatch)]
    [InlineData("customer.nope", ExpressionDiagnosticCodes.UnknownName)]
    [InlineData("status +", ExpressionDiagnosticCodes.SyntaxError)]
    public void A_user_assignee_expression_gets_the_usual_expression_diagnostics_at_its_user(string expression, string code)
    {
        using var folder = Folder(Process("Order", TaskSteps(assignee: $$"""{ "user": "{{expression}}" }"""), start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((code, "/steps/0/assignee/user"), (diagnostic.Code, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_user_assignee_follows_paths_through_reference_fields()
    {
        using var folder = Folder(Process("Order", TaskSteps(assignee: """{ "user": "customer.referredBy.name" }"""), start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
    }

    [Fact]
    public void A_user_assignee_can_use_the_current_time()
    {
        using var folder = Folder(Process(
            "Order",
            TaskSteps(assignee: """{ "user": "if(now() > dateTime('2000-01-01T00:00:00Z'), 'u1', 'u2')" }"""),
            start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
    }

    private const string Majority = """{ "rule": "majority", "otherwise": "reject" }""";

    private const string UsersFromLines = """{ "users": { "from": "lines", "user": "approver" } }""";

    /// <summary><paramref name="folder"/> with a text <c>approver</c> on <c>OrderLine</c>, and a <c>reviewers</c> references field to <c>Customer</c> on <c>Order</c>.</summary>
    private static TemporaryFolder WithApprovers(TemporaryFolder folder) =>
        folder
            .With("entities/order-line.json", """
                { "id": "11111111-1111-4111-8111-111111111112", "kind": "entity", "name": "OrderLine", "formatVersion": 1,
                  "fields": [ { "name": "quantity", "type": "integer" }, { "name": "approver", "type": "text" } ] }
                """)
            .With("entities/order.json", $$"""
                { "id": "{{OrderId}}", "kind": "entity", "name": "Order", "formatVersion": 1,
                  "fields": [
                    { "name": "amount", "type": "decimal" },
                    { "name": "status", "type": "text" },
                    { "name": "customer", "type": "reference", "target": "Customer" },
                    { "name": "lines", "type": "child-collection", "target": "OrderLine" },
                    { "name": "reviewers", "type": "references", "target": "Customer" }
                  ] }
                """);

    [Theory]
    [InlineData("""{ "users": { "from": "amount", "user": "approver" } }""", Majority, "/steps/0/assignee/users")]
    [InlineData("""{ "users": { "from": "nope", "user": "approver" } }""", Majority, "/steps/0/assignee/users")]
    [InlineData("""{ "users": { "from": "customer", "user": "name" } }""", Majority, "/steps/0/assignee/users")]
    [InlineData("""{ "user": "'u1'", "users": { "from": "lines", "user": "approver" } }""", Majority, "/steps/0/assignee/users")]
    [InlineData("""{ "role": "finance", "users": { "from": "lines", "user": "approver" } }""", Majority, "/steps/0/assignee/users")]
    [InlineData(UsersFromLines, null, "/steps/0/assignee/users")]
    [InlineData("""{ "user": "'u1'" }""", Majority, "/steps/0/completion")]
    [InlineData("""{ "role": "finance" }""", Majority, "/steps/0/completion")]
    public void A_task_for_several_people_that_is_not_well_formed_is_a_task_users_error(string assignee, string? completion, string path)
    {
        using var folder = WithApprovers(Folder(Process("Order", TaskSteps(assignee: assignee, completion: completion), start: "review")));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidTaskUsers, path), (diagnostic.Code, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Theory]
    [InlineData("""{ "rule": "condition", "otherwise": "reject" }""")]
    [InlineData("""{ "rule": "unanimous", "otherwise": "reject" }""")]
    [InlineData("""{ "rule": "ALL", "otherwise": "reject" }""")]
    [InlineData("""{ "otherwise": "reject" }""")]
    [InlineData("""{ "rule": "count", "otherwise": "reject" }""")]
    [InlineData("""{ "rule": "count", "count": 0, "otherwise": "reject" }""")]
    [InlineData("""{ "rule": "count", "count": 1.5, "otherwise": "reject" }""")]
    [InlineData("""{ "rule": "count", "count": 3000000000, "otherwise": "reject" }""")]
    [InlineData("""{ "rule": "any", "count": 2, "otherwise": "reject" }""")]
    [InlineData("""{ "rule": "all" }""")]
    [InlineData("""{ "rule": "all", "otherwise": "nope" }""")]
    public void A_task_completion_that_is_not_valid_is_a_task_completion_error(string completion)
    {
        using var folder = WithApprovers(Folder(Process("Order", TaskSteps(assignee: UsersFromLines, completion: completion), start: "review")));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidCompletion, "/steps/0/completion"), (diagnostic.Code, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_task_for_several_people_from_a_child_collection_compiles_with_its_users_and_completion()
    {
        using var folder = WithApprovers(Folder(Process(
            "Order",
            TaskSteps(assignee: UsersFromLines, completion: """{ "rule": "count", "count": 2, "otherwise": "Reject" }"""),
            start: "review")));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var review = Assert.IsType<TaskStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.Null(review.Assignee.User);
        Assert.Null(review.Assignee.Role);
        Assert.NotNull(review.Assignee.Users);
        Assert.Equal("lines", review.Assignee.Users.From);
        Assert.Equal("approver", review.Assignee.Users.User.Expression);
        Assert.Equal(new TaskCompletionModel(TaskCompletionRules.Count, 2, "reject"), review.Completion);
    }

    [Fact]
    public void A_task_for_several_people_from_a_references_field_compiles_with_its_users_and_completion()
    {
        using var folder = WithApprovers(Folder(Process(
            "Order",
            TaskSteps(assignee: """{ "users": { "from": "reviewers", "user": "name" } }""", completion: """{ "rule": "any", "otherwise": "reject" }"""),
            start: "review")));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var review = Assert.IsType<TaskStepModel>(Assert.Single(result.Model.Processes).Steps[0]);
        Assert.NotNull(review.Assignee.Users);
        Assert.Equal("reviewers", review.Assignee.Users.From);
        Assert.Equal("name", review.Assignee.Users.User.Expression);
        Assert.Equal(new TaskCompletionModel(TaskCompletionRules.Any, null, "reject"), review.Completion);
    }

    [Fact]
    public void A_users_user_expression_is_checked_over_one_item_of_its_collection()
    {
        using var folder = WithApprovers(Folder(Process(
            "Order",
            TaskSteps(assignee: """{ "users": { "from": "lines", "user": "quantity" } }""", completion: Majority),
            start: "review")));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((ExpressionDiagnosticCodes.ResultTypeMismatch, "/steps/0/assignee/users/user"), (diagnostic.Code, diagnostic.Path));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_reassign_with_users_is_a_schema_violation()
    {
        using var folder = WithApprovers(Folder(Process(
            "Order",
            TaskSteps(escalations: """[{ "name": "remind", "after": "P1D", "reassign": { "users": { "from": "lines", "user": "approver" } } }]"""),
            start: "review")));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Contains(result.Diagnostics, diagnostic => diagnostic.Code == DiagnosticCodes.SchemaViolation && diagnostic.File == "processes/order-review.json");
        Assert.Null(result.Model);
    }

    [Fact]
    public void Missing_task_and_outcome_label_keys_are_reported_at_their_text_keys()
    {
        var steps = TaskSteps().Replace("\"order.review\"", "\"order.nope\"", StringComparison.Ordinal)
            .Replace("\"task.reject\"", "\"task.nope\"", StringComparison.Ordinal);
        using var folder = Folder(Process("Order", steps, start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Equal(
            [
                (DiagnosticCodes.MissingTextKey, "/steps/0/label/textKey", "No locale has the text key 'order.nope'."),
                (DiagnosticCodes.MissingTextKey, "/steps/0/outcomes/1/label/textKey", "No locale has the text key 'task.nope'."),
            ],
            result.Diagnostics.Select(diagnostic => (diagnostic.Code, diagnostic.Path, diagnostic.Message)));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_timer_label_and_a_decision_branch_label_compile_into_the_model()
    {
        using var folder = Folder(Process(
            "Order",
            """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "big", "label": { "textKey": "order.big" }, "when": "amount > 100", "next": "pause" }], "otherwise": "done" },
              { "name": "pause", "type": "timer", "label": { "textKey": "order.pause" }, "wait": "PT1H", "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        var steps = Assert.Single(result.Model.Processes).Steps;
        var decision = Assert.IsType<DecisionStepModel>(steps[0]);
        var branch = Assert.Single(decision.Branches);
        Assert.Equal(("big", new TextReference("order.big")), (branch.Name, branch.Label));
        Assert.Null(decision.Label);
        Assert.Equal(new TextReference("order.pause"), Assert.IsType<TimerStepModel>(steps[1]).Label);
        Assert.Null(steps[2].Label);
    }

    [Fact]
    public void Missing_timer_and_branch_label_keys_are_reported_at_their_text_keys()
    {
        using var folder = Folder(Process(
            "Order",
            """
            [
              { "name": "check", "type": "decision", "branches": [{ "name": "big", "label": { "textKey": "order.nope" }, "when": "amount > 100", "next": "pause" }], "otherwise": "done" },
              { "name": "pause", "type": "timer", "label": { "textKey": "order.gone" }, "wait": "PT1H", "next": "done" },
              { "name": "done", "type": "end" }
            ]
            """));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Equal(
            [
                (DiagnosticCodes.MissingTextKey, "/steps/0/branches/0/label/textKey", "No locale has the text key 'order.nope'."),
                (DiagnosticCodes.MissingTextKey, "/steps/1/label/textKey", "No locale has the text key 'order.gone'."),
            ],
            result.Diagnostics.Select(diagnostic => (diagnostic.Code, diagnostic.Path, diagnostic.Message)));
        Assert.Null(result.Model);
    }

    [Fact]
    public void An_outcome_next_joins_the_step_graph_checks()
    {
        using var folder = Folder(Process("Order", """
            [
              { "name": "review", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview",
                "outcomes": [
                  { "name": "approve", "label": { "textKey": "task.approve" }, "next": "done" },
                  { "name": "reject", "label": { "textKey": "task.reject" }, "next": "missing" }
                ] },
              { "name": "again", "type": "task", "label": { "textKey": "order.review" }, "assignee": { "role": "finance" }, "form": "OrderReview",
                "outcomes": [{ "name": "retry", "label": { "textKey": "task.reject" }, "next": "again" }] },
              { "name": "done", "type": "end" }
            ]
            """, start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Equal(
            [
                (DiagnosticCodes.UnknownStep, "/steps/0/outcomes/1/next"),
                (DiagnosticCodes.UnreachableStep, "/steps/1"),
                (DiagnosticCodes.StepWithoutEnd, "/steps/1"),
            ],
            result.Diagnostics.Select(diagnostic => (diagnostic.Code, diagnostic.Path)));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_task_form_whose_file_was_not_loaded_is_not_reported_again_at_the_step()
    {
        using var folder = Folder(Process("Order", TaskSteps(form: "BrokenForm"), start: "review"))
            .With("forms/broken-form.json", """{ "id": "99999999-9999-4999-8999-999999999909", "kind": "form", "name": "BrokenForm", "formatVersion": 1 }""");

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.SchemaViolation, "forms/broken-form.json"), (diagnostic.Code, diagnostic.File));
    }

    [Theory]
    [InlineData("auditor")]
    [InlineData("FINANCE")]
    public void A_task_role_that_names_no_declared_role_exactly_is_reported_at_the_assignee_role(string role)
    {
        using var folder = Folder(Process("Order", TaskSteps(assignee: $$"""{ "role": "{{role}}" }"""), start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.UnknownTaskRole, "processes/order-review.json", "/steps/0/assignee/role", $"The role '{role}' was not found. No declared role has that name."),
            (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.Message));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_task_role_whose_file_was_not_loaded_is_not_reported_again_at_the_step()
    {
        using var folder = Folder(Process("Order", TaskSteps(assignee: """{ "role": "auditor" }"""), start: "review"))
            .With("roles/auditor.json", """{ "id": "44444444-4444-4444-8444-444444444402", "kind": "role", "name": "auditor", "formatVersion": 1 }""");

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.SchemaViolation, "roles/auditor.json"), (diagnostic.Code, diagnostic.File));
    }

    [Fact]
    public void A_task_over_an_unknown_entity_checks_neither_its_user_expression_nor_its_form_entity()
    {
        using var folder = Folder(Process("Nope", TaskSteps(assignee: """{ "user": "amount" }""", form: "CustomerCard"), start: "review"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.UnknownProcessEntity, "/entity"), (diagnostic.Code, diagnostic.Path));
    }

    [Theory]
    [InlineData("P2W", 14 * 24 * 60 * 60)]
    [InlineData("P3D", 3 * 24 * 60 * 60)]
    [InlineData("PT4H", 4 * 60 * 60)]
    [InlineData("P1DT12H", 36 * 60 * 60)]
    [InlineData("PT1H30M15S", (60 * 60) + (30 * 60) + 15)]
    [InlineData("P0DT1S", 1)]
    public void A_positive_whole_number_duration_in_weeks_or_days_and_time_parses(string text, int seconds)
    {
        Assert.True(IsoDuration.TryParse(text, out var duration));
        Assert.Equal(TimeSpan.FromSeconds(seconds), duration);
    }

    [Theory]
    [InlineData("")]
    [InlineData("P")]
    [InlineData("PT")]
    [InlineData("P1DT")]
    [InlineData("P1M")]
    [InlineData("P1Y")]
    [InlineData("P0D")]
    [InlineData("PT0S")]
    [InlineData("-P1D")]
    [InlineData("P1.5D")]
    [InlineData("P1W2D")]
    [InlineData("p1d")]
    [InlineData("P1D ")]
    [InlineData("P1D\n")]
    [InlineData("P٣D")]
    [InlineData("P99999999999999999999D")]
    [InlineData("P9999999999999D")]
    public void A_duration_outside_the_accepted_form_or_not_positive_does_not_parse(string text)
    {
        Assert.False(IsoDuration.TryParse(text, out var duration));
        Assert.Equal(TimeSpan.Zero, duration);
    }

    private const string CustomerWelcomeId = "77777777-7777-4777-8777-777777777702";
    private const string LimitCheckId = "77777777-7777-4777-8777-777777777703";

    [Fact]
    public void Processes_that_start_each_other_through_sub_process_steps_are_each_reported_at_their_step()
    {
        using var folder = Folder(Process("Order", SubProcessSteps("""" "process": "OrderApproval" """"), start: "run"))
            .With("processes/order-approval.json", ChildProcess(
                "OrderApproval", CustomerWelcomeId, """ "entity": "Order" """, SubProcessSteps("""" "process": "orderreview" """")));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Equal(
            [
                (DiagnosticCodes.SubProcessCycle, "processes/order-approval.json", "/steps/0/process", "Processes 'OrderApproval' → 'OrderReview' → 'OrderApproval' start each other through sub-process steps, so they would never end."),
                (DiagnosticCodes.SubProcessCycle, "processes/order-review.json", "/steps/0/process", "Processes 'OrderReview' → 'OrderApproval' → 'OrderReview' start each other through sub-process steps, so they would never end."),
            ],
            result.Diagnostics.Select(diagnostic => (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.Message)));
        Assert.Null(result.Model);
    }

    [Fact]
    public void A_chain_of_three_processes_that_returns_to_the_first_names_the_whole_chain_at_each_step()
    {
        using var folder = Folder(Process("Order", SubProcessSteps("""" "process": "B" """"), start: "run"))
            .With("processes/b.json", ChildProcess("B", CustomerWelcomeId, """ "entity": "Order" """, SubProcessSteps("""" "process": "C" """")))
            .With("processes/c.json", ChildProcess("C", LimitCheckId, """ "entity": "Order" """, SubProcessSteps("""" "process": "OrderReview" """")));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Equal(
            [
                "Processes 'B' → 'C' → 'OrderReview' → 'B' start each other through sub-process steps, so they would never end.",
                "Processes 'C' → 'OrderReview' → 'B' → 'C' start each other through sub-process steps, so they would never end.",
                "Processes 'OrderReview' → 'B' → 'C' → 'OrderReview' start each other through sub-process steps, so they would never end.",
            ],
            result.Diagnostics.Where(diagnostic => diagnostic.Code == DiagnosticCodes.SubProcessCycle).Select(diagnostic => diagnostic.Message));
    }

    [Fact]
    public void A_process_that_starts_itself_is_reported_at_its_step()
    {
        using var folder = Folder(Process("Order", SubProcessSteps("""" "process": "OrderReview" """"), start: "run"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.SubProcessCycle, "processes/order-review.json", "/steps/0/process", "Processes 'OrderReview' → 'OrderReview' start each other through sub-process steps, so they would never end."),
            (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.Message));
    }

    [Fact]
    public void A_process_that_starts_a_process_in_a_loop_it_is_not_part_of_reports_only_the_steps_in_the_loop()
    {
        using var folder = Folder(Process("Order", SubProcessSteps("""" "process": "B" """"), start: "run"))
            .With("processes/b.json", ChildProcess("B", CustomerWelcomeId, """ "entity": "Order" """, SubProcessSteps("""" "process": "C" """")))
            .With("processes/c.json", ChildProcess("C", LimitCheckId, """ "entity": "Order" """, SubProcessSteps("""" "process": "B" """")));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Equal(
            [("processes/b.json", "/steps/0/process"), ("processes/c.json", "/steps/0/process")],
            result.Diagnostics.Select(diagnostic => (diagnostic.File, diagnostic.Path)));
    }

    [Fact]
    public void A_sub_process_step_without_a_subject_is_reported_when_the_child_is_over_another_entity()
    {
        using var folder = Folder(Process("Order", SubProcessSteps("""" "process": "CustomerWelcome" """"), start: "run"))
            .With("processes/customer-welcome.json", ChildProcess("CustomerWelcome", CustomerWelcomeId, """ "entity": "Customer" """, EndOnly));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.InvalidSubProcessSubject, "processes/order-review.json", "/steps/0",
                "The process 'CustomerWelcome' runs for a record of 'Customer', and this process for one of 'Order'. Give a 'subject' that names the record."),
            (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.Message));
    }

    [Fact]
    public void A_sub_process_step_without_a_subject_is_accepted_when_the_child_is_over_the_same_entity()
    {
        using var folder = Folder(Process("order", SubProcessSteps("""" "process": "OrderApproval" """"), start: "run"))
            .With("processes/order-approval.json", ChildProcess("OrderApproval", CustomerWelcomeId, """ "entity": "Order" """, EndOnly));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
    }

    [Fact]
    public void A_sub_process_step_without_a_subject_in_a_process_without_one_is_reported_when_the_child_has_a_subject()
    {
        using var folder = Folder(SubjectlessProcess("""[{ "name": "limit", "type": "decimal" }]""", SubProcessSteps("""" "process": "OrderApproval" """"), start: "run"))
            .With("processes/order-approval.json", ChildProcess("OrderApproval", CustomerWelcomeId, """ "entity": "Order" """, EndOnly));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidSubProcessSubject, "/steps/0"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void A_sub_process_subject_is_compiled_as_a_reference_to_the_childs_entity()
    {
        using var folder = Folder(Process("Order", SubProcessSteps("""" "process": "CustomerWelcome", "subject": "customer" """"), start: "run"))
            .With("processes/customer-welcome.json", ChildProcess("CustomerWelcome", CustomerWelcomeId, """ "entity": "Customer" """, EndOnly));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        Assert.True(result.Model.TryGetProcess("OrderReview", out var process));
        var step = Assert.IsType<SubProcessStepModel>(process.Steps[0]);
        Assert.NotNull(step.Subject);
        Assert.Equal("customer", step.Subject.Expression);
        Assert.Equal(ExpressionTypeKind.Reference, step.Subject.Check.Type!.Kind);
        Assert.Equal("Customer", step.Subject.Check.Type.Source);
        Assert.Empty(step.Parameters);
    }

    [Theory]
    [InlineData("amount", ExpressionDiagnosticCodes.ResultTypeMismatch)]
    [InlineData("nope", ExpressionDiagnosticCodes.UnknownName)]
    public void A_sub_process_subject_that_does_not_give_a_record_of_the_childs_entity_keeps_its_expression_code(string subject, string code)
    {
        using var folder = Folder(Process("Order", SubProcessSteps($$"""" "process": "CustomerWelcome", "subject": "{{subject}}" """"), start: "run"))
            .With("processes/customer-welcome.json", ChildProcess("CustomerWelcome", CustomerWelcomeId, """ "entity": "Customer" """, EndOnly));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((code, "processes/order-review.json", "/steps/0/subject"), (diagnostic.Code, diagnostic.File, diagnostic.Path));
    }

    [Fact]
    public void A_sub_process_subject_for_a_child_without_a_subject_is_reported_at_the_subject()
    {
        using var folder = Folder(Process("Order", SubProcessSteps("""" "process": "LimitCheck", "subject": "customer", "parameters": { "limit": "amount" } """"), start: "run"))
            .With("processes/limit-check.json", ChildProcess("LimitCheck", LimitCheckId, """ "parameters": [{ "name": "limit", "type": "decimal" }] """, EndOnly));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.InvalidSubProcessSubject, "/steps/0/subject",
                "The process 'LimitCheck' has no subject, so the step cannot give a 'subject'. Give its parameters in 'parameters' instead."),
            (diagnostic.Code, diagnostic.Path, diagnostic.Message));
    }

    [Fact]
    public void Parameters_for_a_child_with_a_subject_are_reported_at_the_parameters()
    {
        using var folder = Folder(Process("Order", SubProcessSteps("""" "process": "OrderApproval", "parameters": { "limit": "amount" } """"), start: "run"))
            .With("processes/order-approval.json", ChildProcess("OrderApproval", CustomerWelcomeId, """ "entity": "Order" """, EndOnly));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.InvalidSubProcessParameters, "/steps/0/parameters",
                "The process 'OrderApproval' has a subject, so the step cannot give 'parameters'. Give the record it runs for in 'subject' instead."),
            (diagnostic.Code, diagnostic.Path, diagnostic.Message));
    }

    [Theory]
    [InlineData("{}", "/steps/0/parameters", "The parameter 'limit' is needed by the process 'LimitCheck', but the step does not give it.")]
    [InlineData("""{ "limit": "amount", "other": "1" }""", "/steps/0/parameters/other", "The parameter 'other' was not found. The process 'LimitCheck' has no parameter with that name.")]
    [InlineData("""{ "limit": "amount", "LIMIT": "amount" }""", "/steps/0/parameters/LIMIT", "The parameter 'limit' is already given by 'limit' in this step.")]
    public void A_child_parameter_that_is_missing_unknown_or_repeated_is_reported_at_the_step(string parameters, string path, string message)
    {
        using var folder = Folder(Process("Order", SubProcessSteps($$"""" "process": "LimitCheck", "parameters": {{parameters}} """"), start: "run"))
            .With("processes/limit-check.json", ChildProcess("LimitCheck", LimitCheckId, """ "parameters": [{ "name": "limit", "type": "decimal" }] """, EndOnly));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.InvalidSubProcessParameters, "processes/order-review.json", path, message),
            (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.Message));
    }

    [Fact]
    public void A_missing_child_parameter_is_reported_when_the_step_has_no_parameters_at_all()
    {
        using var folder = Folder(Process("Order", SubProcessSteps("""" "process": "LimitCheck" """"), start: "run"))
            .With("processes/limit-check.json", ChildProcess("LimitCheck", LimitCheckId, """ "parameters": [{ "name": "limit", "type": "decimal" }] """, EndOnly));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.InvalidSubProcessParameters, "/steps/0/parameters"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void A_child_parameter_expression_that_does_not_fit_its_type_keeps_its_expression_code()
    {
        using var folder = Folder(Process("Order", SubProcessSteps("""" "process": "LimitCheck", "parameters": { "limit": "status" } """"), start: "run"))
            .With("processes/limit-check.json", ChildProcess("LimitCheck", LimitCheckId, """ "parameters": [{ "name": "limit", "type": "decimal" }] """, EndOnly));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((ExpressionDiagnosticCodes.ResultTypeMismatch, "/steps/0/parameters/limit"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void A_sub_process_step_of_a_process_without_a_subject_checks_its_parameters_over_the_parameters()
    {
        using var folder = Folder(SubjectlessProcess(
                """[{ "name": "cap", "type": "decimal" }]""",
                SubProcessSteps("""" "process": "LimitCheck", "parameters": { "limit": "cap * 2" } """"),
                start: "run"))
            .With("processes/limit-check.json", ChildProcess("LimitCheck", LimitCheckId, """ "parameters": [{ "name": "limit", "type": "decimal" }] """, EndOnly));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
    }

    [Fact]
    public void A_sub_process_step_that_names_no_process_is_reported_at_the_process()
    {
        using var folder = Folder(Process("Order", SubProcessSteps("""" "process": "Nope", "subject": "nothing", "parameters": { "x": "1" } """"), start: "run"));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.UnknownSubProcess, "/steps/0/process", "The process 'Nope' was not found. The application has no process with that name."),
            (diagnostic.Code, diagnostic.Path, diagnostic.Message));
    }

    [Fact]
    public void A_sub_process_whose_file_was_not_loaded_is_not_reported_again_at_the_step()
    {
        using var folder = Folder(Process("Order", SubProcessSteps("""" "process": "OrderApproval", "parameters": { "x": "1" } """"), start: "run"))
            .With("processes/order-approval.json", """{ "id": "77777777-7777-4777-8777-777777777702", "kind": "process", "name": "OrderApproval", "title": { "textKey": "order.title" }, "formatVersion": 1 }""");

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.SchemaViolation, "processes/order-approval.json"), (diagnostic.Code, diagnostic.File));
    }

    [Fact]
    public void A_sub_process_step_over_an_unknown_entity_checks_neither_its_subject_nor_its_parameters_expressions()
    {
        using var folder = Folder(Process("Nope", SubProcessSteps("""" "process": "LimitCheck", "parameters": { "limit": "amount" } """"), start: "run"))
            .With("processes/limit-check.json", ChildProcess("LimitCheck", LimitCheckId, """ "parameters": [{ "name": "limit", "type": "decimal" }] """, EndOnly));

        var result = ApplicationCompiler.Compile(folder.Path);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal((DiagnosticCodes.UnknownProcessEntity, "/entity"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void A_valid_sub_process_step_compiles_into_the_model_with_the_childs_declared_names_and_parameter_order()
    {
        using var folder = Folder(Process("Order", """
                [
                  { "name": "run", "type": "subProcess", "process": "limitcheck", "parameters": { "LIMIT": "amount * 2", "reference": "status" }, "next": "DONE" },
                  { "name": "done", "type": "end" }
                ]
                """, start: "run"))
            .With("processes/limit-check.json", ChildProcess(
                "LimitCheck", LimitCheckId, """ "parameters": [{ "name": "reference", "type": "text" }, { "name": "limit", "type": "decimal" }] """, EndOnly));

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
        Assert.True(result.Model.TryGetProcess("OrderReview", out var process));
        var step = Assert.IsType<SubProcessStepModel>(process.Steps[0]);
        Assert.Equal(("run", Guid.Parse(LimitCheckId), "LimitCheck", "done"), (step.Name, step.ProcessId, step.Process, step.Next));
        Assert.Null(step.Subject);
        Assert.Equal(
            [("reference", "status"), ("limit", "amount * 2")],
            step.Parameters.Select(parameter => (parameter.Parameter, parameter.Value.Expression)));
    }

    /// <summary>Steps that start with the sub-process step <c>run</c>, whose properties are <paramref name="properties"/>, written without braces, which leads to the end step <c>done</c>.</summary>
    private static string SubProcessSteps(string properties) =>
        $$"""
        [
          { "name": "run", "type": "subProcess", {{properties}}, "next": "done" },
          { "name": "done", "type": "end" }
        ]
        """;

    private const string EndOnly = """[{ "name": "done", "type": "end" }]""";

    /// <summary>
    /// A process named <paramref name="name"/> with the title <c>order.title</c> and the file's subject
    /// <paramref name="subject"/>, either <c>"entity"</c> or <c>"parameters"</c>.
    /// </summary>
    private static string ChildProcess(string name, string id, string subject, string steps)
    {
        var start = steps == EndOnly ? "done" : "run";
        return $$"""
            { "id": "{{id}}", "kind": "process", "name": "{{name}}", "title": { "textKey": "order.title" }, "formatVersion": 1,
              {{subject}}, "start": "{{start}}", "steps": {{steps}} }
            """;
    }

    private static object? Evaluate(ExpressionModel expression, decimal amount)
    {
        var result = ExpressionInterpreter.Evaluate(
            expression.Syntax, expression.Check, new ExpressionValues([KeyValuePair.Create("amount", (object?)amount)]));
        Assert.True(result.Succeeded, result.Error?.Message);
        return result.Value;
    }

    /// <summary>
    /// Steps that start with the task <c>review</c> on <paramref name="form"/>, whose outcomes
    /// <c>approve</c> and <paramref name="secondOutcome"/> lead to the end steps <c>approved</c> and <c>rejected</c>.
    /// </summary>
    private static string TaskSteps(
        string assignee = """{ "user": "'u1'" }""",
        string form = "OrderReview",
        string? dueIn = "P3D",
        string secondOutcome = "reject",
        string? deadline = null,
        string? escalations = null,
        string? completion = null)
    {
        var due = (dueIn is null ? "" : $$""" "dueIn": "{{dueIn}}", """)
            + (completion is null ? "" : $$""" "completion": {{completion}}, """)
            + (deadline is null ? "" : $$""" "deadline": {{deadline}}, """)
            + (escalations is null ? "" : $$""" "escalations": {{escalations}}, """);
        return $$"""
            [
              { "name": "review", "type": "task", "label": { "textKey": "order.review" }, "assignee": {{assignee}}, "form": "{{form}}", {{due}}
                "outcomes": [
                  { "name": "approve", "label": { "textKey": "task.approve" }, "next": "approved" },
                  { "name": "{{secondOutcome}}", "label": { "textKey": "task.reject" }, "next": "rejected" }
                ] },
              { "name": "approved", "type": "end" },
              { "name": "rejected", "type": "end" }
            ]
            """;
    }

    /// <summary><paramref name="folder"/> with <c>notes</c>, a child collection of <c>CustomerNote</c> rows with a <c>size</c>, on <c>Customer</c>.</summary>
    private static TemporaryFolder WithCustomerNotes(TemporaryFolder folder) =>
        folder
            .With("entities/customer.json", """
                { "id": "11111111-1111-4111-8111-111111111113", "kind": "entity", "name": "Customer", "formatVersion": 1,
                  "displayField": "name", "fields": [
                    { "name": "name", "type": "text", "required": true },
                    { "name": "referredBy", "type": "reference", "target": "Customer" },
                    { "name": "notes", "type": "child-collection", "target": "CustomerNote" }
                  ] }
                """)
            .With("entities/customer-note.json", """
                { "id": "11111111-1111-4111-8111-111111111115", "kind": "entity", "name": "CustomerNote", "formatVersion": 1,
                  "fields": [ { "name": "size", "type": "integer" } ] }
                """);

    /// <summary>
    /// The process <c>OrderReview</c> over <paramref name="entity"/>, with an optional start condition. Its title is
    /// <c>order.title</c> unless <paramref name="title"/> is given, and <c>null</c> writes no title.
    /// </summary>
    private static string Process(
        string entity, string steps, string start = "check", string? startCondition = null, string textKey = "order.cannotStart",
        string? title = "order.title", string? variables = null)
    {
        var variableText = variables is null ? "" : $$""" "variables": {{variables}}, """;
        var condition = startCondition is null
            ? ""
            : $$""" "startCondition": { "expression": "{{startCondition}}", "message": { "textKey": "{{textKey}}" } }, """;
        var titleText = title is null ? "" : $$""" "title": { "textKey": "{{title}}" }, """;
        return $$"""
            { "id": "{{ProcessId}}", "kind": "process", "name": "OrderReview", {{titleText}} "formatVersion": 1,
              "entity": "{{entity}}", {{variableText}} {{condition}} "start": "{{start}}", "steps": {{steps}} }
            """;
    }

    /// <summary>
    /// The process <c>OrderReview</c> with the title <c>order.title</c>, no entity and the given <paramref name="parameters"/>
    /// array, with an optional start condition.
    /// </summary>
    private static string SubjectlessProcess(
        string parameters, string steps, string start = "check", string? startCondition = null, string? variables = null)
    {
        var variableText = variables is null ? "" : $$""" "variables": {{variables}}, """;
        var condition = startCondition is null
            ? ""
            : $$""" "startCondition": { "expression": "{{startCondition}}", "message": { "textKey": "order.cannotStart" } }, """;
        return $$"""
            { "id": "{{ProcessId}}", "kind": "process", "name": "OrderReview", "title": { "textKey": "order.title" }, "formatVersion": 1,
              "parameters": {{parameters}}, {{variableText}} {{condition}} "start": "{{start}}", "steps": {{steps}} }
            """;
    }

    /// <summary>
    /// An application with an <c>Order</c> entity that references a <c>Customer</c>, owns <c>OrderLine</c> rows and
    /// takes its number from the <c>OrderNumber</c> sequence, a <c>Customer</c> that references the customer who
    /// referred it, the rule <c>NeedsReview</c>, the forms <c>OrderReview</c> over <c>Order</c> and <c>CustomerCard</c>
    /// over <c>Customer</c>, the role <c>finance</c>, the events <c>OrderPlaced</c> about <c>Order</c> and
    /// <c>CustomerJoined</c> about <c>Customer</c>, <paramref name="process"/>, and
    /// <paramref name="connector"/> as <c>connectors/purchasing.json</c> when it is given.
    /// </summary>
    private static TemporaryFolder Folder(string process, string? connector = null)
    {
        var folder = new TemporaryFolder()
            .With("application.json", PresentationCompilerTests.Manifest)
            .With("texts/en.json", Texts)
            .With("rules/needs-review.json", NeedsReview)
            .With("roles/finance.json", """
                { "id": "44444444-4444-4444-8444-444444444401", "kind": "role", "name": "finance", "formatVersion": 1, "label": { "textKey": "role.finance" } }
                """)
            .With("sequences/order-number.json", """
                { "id": "88888888-8888-4888-8888-888888888801", "kind": "sequence", "name": "OrderNumber", "formatVersion": 1, "format": "O-{n:5}" }
                """)
            .With("entities/order.json", $$"""
                { "id": "{{OrderId}}", "kind": "entity", "name": "Order", "formatVersion": 1,
                  "fields": [
                    { "name": "amount", "type": "decimal" },
                    { "name": "status", "type": "text" },
                    { "name": "submittedAt", "type": "date-time" },
                    { "name": "customer", "type": "reference", "target": "Customer" },
                    { "name": "large", "type": "boolean", "expression": "amount > 1000" },
                    { "name": "lines", "type": "child-collection", "target": "OrderLine" },
                    { "name": "number", "type": "text", "sequence": "OrderNumber" }
                  ] }
                """)
            .With("entities/order-line.json", """
                { "id": "11111111-1111-4111-8111-111111111112", "kind": "entity", "name": "OrderLine", "formatVersion": 1,
                  "fields": [ { "name": "quantity", "type": "integer" } ] }
                """)
            .With("entities/customer.json", """
                { "id": "11111111-1111-4111-8111-111111111113", "kind": "entity", "name": "Customer", "formatVersion": 1,
                  "displayField": "name", "fields": [
                    { "name": "name", "type": "text", "required": true },
                    { "name": "referredBy", "type": "reference", "target": "Customer" }
                  ] }
                """)
            .With("forms/order-review.json", $$"""
                { "id": "{{OrderReviewFormId}}", "kind": "form", "name": "OrderReview", "formatVersion": 1, "entity": "Order",
                  "sections": [ { "name": "review", "title": { "textKey": "order.review" }, "fields": [ { "field": "amount" } ] } ] }
                """)
            .With("forms/customer-card.json", """
                { "id": "99999999-9999-4999-8999-999999999902", "kind": "form", "name": "CustomerCard", "formatVersion": 1, "entity": "Customer",
                  "sections": [ { "name": "review", "title": { "textKey": "order.review" }, "fields": [ { "field": "name" } ] } ] }
                """)
            .With("events/order-placed.json", OrderPlaced)
            .With("events/customer-joined.json", """
                { "id": "12121212-1212-4212-8212-121212121202", "kind": "event", "name": "CustomerJoined", "formatVersion": 1, "entity": "Customer",
                  "fields": [ { "name": "name", "type": "text" } ] }
                """)
            .With("processes/order-review.json", process);
        return connector is null ? folder : folder.With("connectors/purchasing.json", connector);
    }
}
