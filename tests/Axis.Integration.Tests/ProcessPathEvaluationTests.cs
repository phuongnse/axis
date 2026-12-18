using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Configuration.Releases;
using Axis.Configuration.Storage;
using Axis.Configuration.Tests;
using Axis.Data;
using Axis.Data.Naming;
using Axis.Data.Records;
using Axis.Processes.Instances;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace Axis.Integration.Tests;

public sealed class ProcessPathEvaluationTests(DataDatabaseFixture database) : IClassFixture<DataDatabaseFixture>
{
    // Each test uses its own application and entity ids and names, so tests sharing the database do
    // not see each other's tables and records.
    private readonly Guid _applicationId = Guid.NewGuid();
    private readonly string _name = $"App{Guid.NewGuid():N}";
    private readonly Guid _employeeId = Guid.NewGuid();
    private readonly Guid _departmentId = Guid.NewGuid();
    private readonly Guid _requestId = Guid.NewGuid();
    private readonly Guid _lineId = Guid.NewGuid();

    private const string ManagerStartsWithB = "startsWith(department.manager.name, 'B')";
    private const string SalesWithManager = "startsWith(department.name, 'S') and department.manager is not null";
    private const string Sales = "startsWith(department.name, 'S')";
    private const string LineSku = "line.item.sku";
    private const string LineNumber = "line.number";
    private const string LineDecision = "line.item.sku == 'B-7' and line.item.quantity > 1";
    private const string ApproverName = "approver.item.name";
    private const string GatherValue = "pass.number * 10";

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_path_reads_the_stored_related_records_inside_the_open_transaction_and_a_null_reference_gives_null()
    {
        var model = await ActivateAsync();
        await using var connection = new NpgsqlConnection(database.ConnectionString);
        await connection.OpenAsync(CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);
        var manager = await CreateAsync(connection, model, "Employee", ("name", "Binh"));
        var sales = await CreateAsync(connection, model, "Department", ("name", "Sales"), ("manager", manager));
        var routed = await CreateAsync(connection, model, "PurchaseRequest", ("title", "Laptops"), ("department", sales));
        var unrouted = await CreateAsync(connection, model, "PurchaseRequest", ("title", "Desks"), ("department", null));

        // Nothing is committed yet, so only the caller's transaction sees these records.
        Assert.Equal(true, await EvaluateAsync(connection, model, routed, ManagerStartsWithB));
        Assert.Equal(true, await EvaluateAsync(connection, model, routed, SalesWithManager));
        Assert.Null(await EvaluateAsync(connection, model, unrouted, ManagerStartsWithB));
        Assert.Null(await EvaluateAsync(connection, model, unrouted, Sales));
        Assert.Equal(false, await EvaluateAsync(connection, model, unrouted, SalesWithManager));
    }

    [Fact]
    public async Task Two_paths_through_the_same_reference_read_that_record_once()
    {
        var model = await ActivateAsync();
        var log = new LogCollector();
        using var loggerFactory = LoggerFactory.Create(builder => builder.AddProvider(log).SetMinimumLevel(LogLevel.Trace));
        await using var npgsql = new NpgsqlDataSourceBuilder(database.ConnectionString).UseLoggerFactory(loggerFactory).Build();
        await using var connection = await npgsql.OpenConnectionAsync(CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);
        var manager = await CreateAsync(connection, model, "Employee", ("name", "Binh"));
        var sales = await CreateAsync(connection, model, "Department", ("name", "Sales"), ("manager", manager));
        var request = await CreateAsync(connection, model, "PurchaseRequest", ("title", "Laptops"), ("department", sales));
        Assert.True(model.TryGetEntity("PurchaseRequest", out var entity));
        var record = await RecordQueries.GetAsync(connection, model, entity, request, CancellationToken);
        Assert.NotNull(record);
        var before = Commands(log);

        var result = await RecordExpressions.EvaluateAsync(connection, model, entity, record, When(model, SalesWithManager), DateTimeOffset.UtcNow, CancellationToken);

        Assert.True(result.Succeeded, result.Error?.Message);
        Assert.Equal(true, result.Value);
        // Npgsql logs one entry per executed command. Matching on the message alone keeps the test
        // independent of the log category.
        var commands = Commands(log) - before;
        Assert.True(commands == 1, $"Expected 1 command, found {commands}:\n{string.Join('\n', log.Entries)}");
    }

    [Fact]
    public async Task A_child_row_as_the_pass_gives_its_number_and_its_values_through_the_item_inside_the_open_transaction()
    {
        var model = await ActivateAsync();
        await using var connection = new NpgsqlConnection(database.ConnectionString);
        await connection.OpenAsync(CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);
        var (request, rows) = await CreateRequestWithLinesAsync(connection, model, ("A-1", 1), ("B-7", 2));
        Assert.True(model.TryGetEntity("RequestLine", out var lineEntity));

        var second = new ExpressionPass("line", 2, lineEntity, rows[1]);
        var first = new ExpressionPass("line", 1, lineEntity, rows[0]);

        Assert.Equal(2L, await EvaluateInBodyAsync(connection, model, request, LineNumber, second));
        Assert.Equal("B-7", await EvaluateInBodyAsync(connection, model, request, LineSku, second));
        Assert.Equal("A-1", await EvaluateInBodyAsync(connection, model, request, LineSku, first));
        Assert.Equal(true, await EvaluateInBodyAsync(connection, model, request, LineDecision, second));
        Assert.Equal(false, await EvaluateInBodyAsync(connection, model, request, LineDecision, first));
    }

    [Fact]
    public async Task A_record_a_references_field_targets_as_the_item_gives_its_field_and_an_item_id_that_names_no_record_gives_null()
    {
        var model = await ActivateAsync();
        await using var connection = new NpgsqlConnection(database.ConnectionString);
        await connection.OpenAsync(CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);
        var employee = await CreateAsync(connection, model, "Employee", ("name", "Binh"));
        var request = await CreateAsync(connection, model, "PurchaseRequest", ("title", "Laptops"));
        Assert.True(model.TryGetEntity("Employee", out var employeeEntity));

        Assert.Equal("Binh", await EvaluateInBodyAsync(connection, model, request, ApproverName, new ExpressionPass("approver", 1, employeeEntity, employee)));
        Assert.Null(await EvaluateInBodyAsync(connection, model, request, ApproverName, new ExpressionPass("approver", 1, employeeEntity, Guid.NewGuid())));
    }

    [Fact]
    public async Task A_pass_without_an_item_gives_a_null_item_and_a_null_path_through_it()
    {
        var model = await ActivateAsync();
        await using var connection = new NpgsqlConnection(database.ConnectionString);
        await connection.OpenAsync(CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);
        var request = await CreateAsync(connection, model, "PurchaseRequest", ("title", "Laptops"));

        var pass = new ExpressionPass("approver", 3);

        Assert.Null(await EvaluateInBodyAsync(connection, model, request, ApproverName, pass));
    }

    [Fact]
    public async Task Two_paths_through_the_pass_item_read_that_row_with_one_command()
    {
        var model = await ActivateAsync();
        var log = new LogCollector();
        using var loggerFactory = LoggerFactory.Create(builder => builder.AddProvider(log).SetMinimumLevel(LogLevel.Trace));
        await using var npgsql = new NpgsqlDataSourceBuilder(database.ConnectionString).UseLoggerFactory(loggerFactory).Build();
        await using var connection = await npgsql.OpenConnectionAsync(CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);
        var (request, rows) = await CreateRequestWithLinesAsync(connection, model, ("A-1", 1), ("B-7", 2));
        Assert.True(model.TryGetEntity("PurchaseRequest", out var entity));
        Assert.True(model.TryGetEntity("RequestLine", out var lineEntity));
        var record = await RecordQueries.GetAsync(connection, model, entity, request, CancellationToken);
        Assert.NotNull(record);
        var before = Commands(log);

        var result = await RecordExpressions.EvaluateAsync(
            connection, model, entity, record, InBody(model, "Checking", LineDecision), DateTimeOffset.UtcNow, null, null,
            new ExpressionPass("line", 2, lineEntity, rows[1]), CancellationToken);

        Assert.True(result.Succeeded, result.Error?.Message);
        Assert.Equal(true, result.Value);
        var commands = Commands(log) - before;
        Assert.True(commands == 1, $"Expected 1 command, found {commands}:\n{string.Join('\n', log.Entries)}");
    }

    [Fact]
    public async Task The_pass_number_is_read_in_a_process_without_a_subject()
    {
        var model = await ActivateAsync();
        Assert.True(model.TryGetProcess("Counting", out var process));

        var values = ProcessParameters.Values(process, new JsonObject(), null, new ExpressionPass("pass", 3));
        var result = ProcessParameters.Evaluate(InBody(model, "Counting", GatherValue), values, DateTimeOffset.UtcNow, model.TimeZone);

        Assert.True(result.Succeeded, result.Error?.Message);
        Assert.Equal(30L, result.Value);
    }

    /// <summary>Evaluates the expression with the text <paramref name="text"/> from a <c>repeat</c> body of <c>Checking</c>, over the stored request <paramref name="id"/>, on <paramref name="pass"/>.</summary>
    private static async Task<object?> EvaluateInBodyAsync(
        NpgsqlConnection connection, ApplicationModel model, Guid id, string text, ExpressionPass pass)
    {
        Assert.True(model.TryGetEntity("PurchaseRequest", out var entity));
        var record = await RecordQueries.GetAsync(connection, model, entity, id, CancellationToken);
        Assert.NotNull(record);
        var result = await RecordExpressions.EvaluateAsync(
            connection, model, entity, record, InBody(model, "Checking", text), DateTimeOffset.UtcNow, null, null, pass, CancellationToken);
        Assert.True(result.Succeeded, result.Error?.Message);
        return result.Value;
    }

    /// <summary>
    /// The compiled expression with the text <paramref name="text"/> in the body of a <c>repeat</c> step of the process
    /// <paramref name="processName"/>, so its check result carries the pass target <c>"&lt;as&gt; pass"</c>.
    /// </summary>
    private static ExpressionModel InBody(ApplicationModel model, string processName, string text)
    {
        Assert.True(model.TryGetProcess(processName, out var process));
        return process.Steps.OfType<RepeatStepModel>()
            .SelectMany(repeat => repeat.Steps.SelectMany(step => step switch
            {
                OperationStepModel operation => operation.Set.Select(assignment => assignment.Value),
                DecisionStepModel decision => decision.Branches.Select(branch => branch.When),
                _ => [],
            }).Concat(repeat.Gather is { } gather ? [gather.Value] : []))
            .Single(expression => expression.Expression == text);
    }

    /// <summary>Creates a request with one line for each of <paramref name="lines"/>, and returns its id and the ids of its lines in position order.</summary>
    private static async Task<(Guid Request, IReadOnlyList<Guid> Rows)> CreateRequestWithLinesAsync(
        NpgsqlConnection connection, ApplicationModel model, params (string Sku, long Quantity)[] lines)
    {
        Assert.True(model.TryGetEntity("PurchaseRequest", out var entity));
        Assert.True(model.TryGetEntity("RequestLine", out var lineEntity));
        Assert.True(entity.TryGetField("title", out var title));
        Assert.True(entity.TryGetField("lines", out var collection));
        Assert.True(lineEntity.TryGetField("sku", out var sku));
        Assert.True(lineEntity.TryGetField("quantity", out var quantity));
        var result = await RecordCommands.CreateAsync(
            connection, model, entity, Guid.NewGuid(), RecordWriteContext.None,
            [new RecordValue(title, "Laptops")],
            [new RecordRows(collection, lineEntity, [.. lines.Select(line => (IReadOnlyList<RecordValue>)[new RecordValue(sku, line.Sku), new RecordValue(quantity, line.Quantity)])])],
            cancellationToken: CancellationToken);
        Assert.Equal(RecordWriteOutcome.Written, result.Outcome);

        var ids = new List<Guid>();
        await using var command = new NpgsqlCommand(
            $"SELECT {EntityNaming.Quote(EntityNaming.IdColumn)} FROM {EntityNaming.QualifiedTable(EntityNaming.Table(lineEntity.Id))} "
            + $"WHERE {EntityNaming.Quote(EntityNaming.OwnerColumn)} = @owner ORDER BY {EntityNaming.Quote(EntityNaming.PositionColumn)}",
            connection);
        command.Parameters.AddWithValue("owner", result.Record!.Id);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        while (await reader.ReadAsync(CancellationToken))
        {
            ids.Add(reader.GetGuid(0));
        }

        Assert.Equal(lines.Length, ids.Count);
        return (result.Record.Id, ids);
    }

    private static int Commands(LogCollector log) =>
        log.Entries.Count(entry => entry.Contains("Command execution completed", StringComparison.Ordinal));

    /// <summary>Evaluates the decision condition <paramref name="condition"/>, or the start condition, against the stored request <paramref name="id"/>.</summary>
    private static async Task<object?> EvaluateAsync(NpgsqlConnection connection, ApplicationModel model, Guid id, string condition)
    {
        Assert.True(model.TryGetEntity("PurchaseRequest", out var entity));
        var record = await RecordQueries.GetAsync(connection, model, entity, id, CancellationToken);
        Assert.NotNull(record);
        var result = await RecordExpressions.EvaluateAsync(connection, model, entity, record, When(model, condition), DateTimeOffset.UtcNow, CancellationToken);
        Assert.True(result.Succeeded, result.Error?.Message);
        return result.Value;
    }

    /// <summary>The compiled start condition or decision condition of the process with the text <paramref name="condition"/>.</summary>
    private static ExpressionModel When(ApplicationModel model, string condition)
    {
        Assert.True(model.TryGetProcess("Routing", out var process));
        return new[] { process.StartCondition!.Expression }
            .Concat(process.Steps.OfType<DecisionStepModel>().SelectMany(step => step.Branches).Select(branch => branch.When))
            .Single(expression => expression.Expression == condition);
    }

    private static async Task<Guid> CreateAsync(
        NpgsqlConnection connection, ApplicationModel model, string entityName, params (string Field, object? Value)[] values)
    {
        Assert.True(model.TryGetEntity(entityName, out var entity));
        var fields = values.Select(value =>
        {
            Assert.True(entity.TryGetField(value.Field, out var field));
            return new RecordValue(field, value.Value);
        });
        var result = await RecordCommands.CreateAsync(connection, model, entity, Guid.NewGuid(), RecordWriteContext.None, [.. fields], [], cancellationToken: CancellationToken);
        Assert.Equal(RecordWriteOutcome.Written, result.Outcome);
        return result.Record!.Id;
    }

    /// <summary>
    /// Compiles and activates an application where a purchase request references a department and a
    /// department references its manager, an employee, with the process <c>Routing</c> over
    /// purchase requests, a request that owns <c>RequestLine</c> rows and references approvers, a process <c>Checking</c> that repeats over them, and a process <c>Counting</c> without a subject that repeats three times. Returns its model.
    /// </summary>
    private async Task<ApplicationModel> ActivateAsync()
    {
        using var folder = new TemporaryFolder()
            .With("application.json", $$"""{ "id": "{{_applicationId}}", "kind": "application", "name": "{{_name}}", "formatVersion": 1 }""")
            .With("texts/en.json", $$"""
                { "id": "{{Guid.NewGuid()}}", "kind": "text", "name": "TextsEn", "formatVersion": 1, "locale": "en",
                  "texts": { "processes.routing.title": "Route a request", "routing.cannotStart": "This request cannot be routed.",
                    "processes.checking.title": "Check a request", "processes.counting.title": "Count passes" } }
                """)
            .With("entities/employee.json", $$"""
                { "id": "{{_employeeId}}", "kind": "entity", "name": "Employee", "formatVersion": 1, "displayField": "name",
                  "fields": [ { "name": "name", "type": "text", "required": true } ] }
                """)
            .With("entities/department.json", $$"""
                { "id": "{{_departmentId}}", "kind": "entity", "name": "Department", "formatVersion": 1, "displayField": "name",
                  "fields": [
                    { "name": "name", "type": "text", "required": true },
                    { "name": "manager", "type": "reference", "target": "Employee" }
                  ] }
                """)
            .With("entities/request-line.json", $$"""
                { "id": "{{_lineId}}", "kind": "entity", "name": "RequestLine", "formatVersion": 1,
                  "fields": [
                    { "name": "sku", "type": "text" },
                    { "name": "quantity", "type": "integer" }
                  ] }
                """)
            .With("entities/purchase-request.json", $$"""
                { "id": "{{_requestId}}", "kind": "entity", "name": "PurchaseRequest", "formatVersion": 1, "displayField": "title",
                  "fields": [
                    { "name": "title", "type": "text", "required": true },
                    { "name": "department", "type": "reference", "target": "Department" },
                    { "name": "lines", "type": "child-collection", "target": "RequestLine" },
                    { "name": "approvers", "type": "references", "target": "Employee" },
                    { "name": "note", "type": "text" },
                    { "name": "lineNumber", "type": "integer" }
                  ] }
                """)
            .With("processes/routing.json", $$"""
                { "id": "{{Guid.NewGuid()}}", "kind": "process", "title": { "textKey": "processes.routing.title" }, "name": "Routing", "formatVersion": 1, "entity": "PurchaseRequest",
                  "startCondition": { "expression": "{{ManagerStartsWithB}}", "message": { "textKey": "routing.cannotStart" } },
                  "start": "route",
                  "steps": [
                    { "name": "route", "type": "decision", "branches": [
                        { "name": "branch1", "when": "{{SalesWithManager}}", "next": "managed" },
                        { "name": "branch2", "when": "{{Sales}}", "next": "unmanaged" }
                      ], "otherwise": "other" },
                    { "name": "managed", "type": "end" },
                    { "name": "unmanaged", "type": "end" },
                    { "name": "other", "type": "end" }
                  ] }
                """)
            .With("processes/checking.json", $$"""
                { "id": "{{Guid.NewGuid()}}", "kind": "process", "title": { "textKey": "processes.checking.title" }, "name": "Checking", "formatVersion": 1, "entity": "PurchaseRequest",
                  "start": "eachLine",
                  "steps": [
                    { "name": "eachLine", "type": "repeat", "forEach": "lines", "as": "line", "start": "note", "next": "eachApprover",
                      "steps": [
                        { "name": "note", "type": "operation", "operation": "updateRecord", "set": { "note": "{{LineSku}}", "lineNumber": "{{LineNumber}}" }, "next": "check" },
                        { "name": "check", "type": "decision", "branches": [{ "name": "big", "when": "{{LineDecision}}", "next": "lineEnd" }], "otherwise": "lineEnd" },
                        { "name": "lineEnd", "type": "end" }
                      ] },
                    { "name": "eachApprover", "type": "repeat", "forEach": "approvers", "as": "approver", "start": "who", "next": "done",
                      "steps": [
                        { "name": "who", "type": "operation", "operation": "updateRecord", "set": { "note": "{{ApproverName}}" }, "next": "approverEnd" },
                        { "name": "approverEnd", "type": "end" }
                      ] },
                    { "name": "done", "type": "end" }
                  ] }
                """)
            .With("processes/counting.json", $$"""
                { "id": "{{Guid.NewGuid()}}", "kind": "process", "title": { "textKey": "processes.counting.title" }, "name": "Counting", "formatVersion": 1,
                  "parameters": [],
                  "variables": [{ "name": "numbers", "type": "integer", "list": true }],
                  "start": "loop",
                  "steps": [
                    { "name": "loop", "type": "repeat", "times": "3", "start": "passEnd", "next": "done",
                      "gather": { "into": "numbers", "value": "{{GatherValue}}" },
                      "steps": [{ "name": "passEnd", "type": "end" }] },
                    { "name": "done", "type": "end" }
                  ] }
                """);

        await using var connection = new NpgsqlConnection(database.ConnectionString);
        await connection.OpenAsync(CancellationToken);
        await using var configuration = DataDatabaseFixture.CreateConfigurationContext(connection);
        await using var data = DataDatabaseFixture.CreateContext(connection);
        var compiled = await ReleaseCompiler.CompileAsync(folder.Path, configuration, CancellationToken);
        Assert.Empty(compiled.Diagnostics);
        Assert.Empty((await ReleaseActivator.ActivateAsync(compiled, new ActiveReleaseStore(configuration), data, ActivationBindings.None("default"), OpenInstanceCounter.Instance, CancellationToken)).Diagnostics);
        return compiled.Model!;
    }
}
