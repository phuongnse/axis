using System.Net;
using System.Text.Json;
using Axis.Hosting.Problems;
using Axis.Server.Tests;
using static Axis.Integration.Tests.TaskApiFixture;

namespace Axis.Integration.Tests;

/// <summary>
/// The operator console's instance detail. It has its own fixture, because the release that adds a
/// sensitive field leaves its <c>bytea</c> column in the tenant, and a later release without the field would be refused.
/// </summary>
public sealed class ConsoleInstanceDetailTests(TaskApiFixture fixture) : IClassFixture<TaskApiFixture>
{
    private const string Path = "/api/console/instances/";

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task An_operator_with_no_application_role_reads_the_detail_of_a_failed_instance()
    {
        var instance = await StartFailedAsync(TenantA);
        var subject = (Guid)(await fixture.ScalarAsync(TenantA, "SELECT subject_id FROM axis.process_instances WHERE id = @id", ("id", instance)))!;

        var (status, body) = await GetAsync("pia", TenantA, instance.ToString("D"));

        Assert.Equal(HttpStatusCode.OK, status);
        using var _ = body;
        var root = body.RootElement;
        Assert.Equal(
            ["id", "process", "processTitleKey", "subjectEntity", "subjectId", "subjectLabel", "releaseId", "releaseNumber", "state", "step", "revision", "createdAt", "endedAt", "timerDueAt", "startedBy", "input", "result", "variables", "parent", "subProcesses", "graph", "path", "paths", "tasks", "calls", "commands", "studio"],
            root.EnumerateObject().Select(property => property.Name));
        Assert.Equal(instance, root.GetProperty("id").GetGuid());
        Assert.Equal("DepartmentOrder", root.GetProperty("process").GetString());
        Assert.Equal("processes.departmentOrder.title", root.GetProperty("processTitleKey").GetString());
        Assert.Equal("failed", root.GetProperty("state").GetString());
        Assert.Equal("Request", root.GetProperty("subjectEntity").GetString());
        Assert.Equal(RequestTitle(subject), root.GetProperty("subjectLabel").GetString());
        Assert.Equal(fixture.ReleaseId(TenantA), root.GetProperty("releaseId").GetGuid());
        Assert.Equal(JsonValueKind.Null, root.GetProperty("studio").ValueKind);
        Assert.NotEmpty(root.GetProperty("graph").GetProperty("steps").EnumerateArray());
        Assert.Equal(["retry"], root.GetProperty("commands").EnumerateArray().Select(command => command.GetString()));

        // The operator holds no grant of the application: its own inspection route refuses the same user.
        using var client = fixture.CreateClient().SignedInAs("pia");
        using var request = RecordApiFixture.Request($"/api/apps/StepApp/processes/DepartmentOrder/instances/{instance:D}", Host(TenantA));
        using var inspection = await client.SendAsync(request, CancellationToken);
        Assert.Equal(HttpStatusCode.Forbidden, inspection.StatusCode);
    }

    [Theory]
    [InlineData("00000000-0000-0000-0000-000000000001")]
    [InlineData("nope")]
    [InlineData("{00000000-0000-0000-0000-000000000001}")]
    public async Task An_unknown_or_malformed_instance_id_is_a_404(string id)
    {
        using var client = fixture.CreateClient().SignedInAs("pia");
        using var request = RecordApiFixture.Request(Path + id, Host(TenantA));
        using var response = await client.SendAsync(request, CancellationToken);

        using var _ = await RecordApiFixture.ReadProblemAsync(response, ProblemTypes.NotFound);
    }

    [Fact]
    public async Task A_user_without_the_operator_role_gets_a_403_and_a_signed_out_client_a_401()
    {
        var instance = await StartFailedAsync(TenantA);

        var (status, body) = await GetAsync("otto", TenantA, instance.ToString("D"));
        body.Dispose();
        Assert.Equal(HttpStatusCode.Forbidden, status);

        using var client = fixture.CreateClient();
        using var request = RecordApiFixture.Request(Path + instance.ToString("D"), Host(TenantA));
        using var response = await client.SendAsync(request, CancellationToken);
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task A_call_that_maps_only_plain_fields_shows_its_input()
    {
        var instance = await StartFailedAsync(TenantA);
        await fixture.InsertConnectorCallAsync(TenantA, instance, "createOrder", """{"reference":"Sales","amount":500}""");

        var (status, body) = await GetAsync("pia", TenantA, instance.ToString("D"));

        Assert.Equal(HttpStatusCode.OK, status);
        using var _ = body;
        var call = Assert.Single(body.RootElement.GetProperty("calls").EnumerateArray());
        Assert.False(call.GetProperty("inputHidden").GetBoolean());
        Assert.Equal("Sales", call.GetProperty("input").GetProperty("reference").GetString());
        Assert.False(call.GetProperty("resolvable").GetBoolean());
    }

    [Fact]
    public async Task A_call_that_maps_a_sensitive_field_has_its_input_hidden()
    {
        var release = await fixture.ActivateEditedAsync(TenantB, AddSalary);
        var subject = await fixture.InsertRequestAsync(TenantB, null);
        var instance = await fixture.StartAsync(TenantB, "DepartmentOrder", subject, release);
        await fixture.ExecuteAsync(TenantB, "UPDATE axis.process_instances SET state = 'failed', ended_at = now() WHERE id = @id", ("id", instance));
        await fixture.InsertConnectorCallAsync(TenantB, instance, "createOrder", """{"reference":"Sales","amount":500}""");

        var (status, body) = await GetAsync("pia", TenantB, instance.ToString("D"));

        Assert.Equal(HttpStatusCode.OK, status);
        using var _ = body;
        var call = Assert.Single(body.RootElement.GetProperty("calls").EnumerateArray());
        Assert.Equal(JsonValueKind.Null, call.GetProperty("input").ValueKind);
        Assert.True(call.GetProperty("inputHidden").GetBoolean());
    }

    [Fact]
    public async Task An_instance_whose_subject_entity_the_active_release_dropped_opens_with_no_label()
    {
        var instance = await StartFailedAsync(TenantA);
        Assert.True(fixture.Model.TryGetProcess("ShipLines", out var shipLines));
        Assert.True(fixture.Model.TryGetEntity("Shipment", out var shipment));
        await fixture.ExecuteAsync(
            TenantA,
            "UPDATE axis.process_instances SET process_id = @process, subject_entity_id = @entity, subject_id = @subject WHERE id = @id",
            ("process", shipLines.Id), ("entity", shipment.Id), ("subject", Guid.NewGuid()), ("id", instance));
        await fixture.ActivateEditedAsync(
            TenantA,
            (path, content) => path switch
            {
                "entities/shipment.json" or "entities/shipment-line.json" or "processes/ship-lines.json" or "processes/review-lines.json" or "processes/review-departments.json" or "forms/shipment-review.json" => null,
                "policies/inspector-access.json" => content.Replace(
                    "    { \"name\": \"reviewLinesReassign\", \"process\": \"ReviewLines\", \"actions\": [\"reassign\"] },\n", "", StringComparison.Ordinal),
                _ => content,
            },
            added: new Dictionary<string, string>
            {
                ["migrations/0001-drop-shipment.json"] =
                    $$"""
                    { "id": "{{Guid.NewGuid()}}", "kind": "migration", "name": "DropShipment", "formatVersion": 1, "entity": "Shipment", "changes": [{ "type": "dropEntity" }] }
                    """,
            });

        var (status, body) = await GetAsync("pia", TenantA, instance.ToString("D"));

        Assert.Equal(HttpStatusCode.OK, status);
        using var _ = body;
        Assert.Equal("ShipLines", body.RootElement.GetProperty("process").GetString());
        Assert.Equal("Shipment", body.RootElement.GetProperty("subjectEntity").GetString());
        Assert.Equal(JsonValueKind.Null, body.RootElement.GetProperty("subjectLabel").ValueKind);
        Assert.Equal(fixture.ReleaseId(TenantA), body.RootElement.GetProperty("releaseId").GetGuid());
    }

    // Edits the Request entity to add the decimal field "salary", sensitive from the release that adds it. The
    // DepartmentOrder call maps "salary" as its amount.
    private static string? AddSalary(string path, string content)
    {
        if (path == System.IO.Path.Combine("entities", "request.json"))
        {
            return content.Replace(
                "\"fields\": [",
                "\"fields\": [\n    { \"name\": \"salary\", \"type\": \"decimal\", \"precision\": 20, \"scale\": 2, \"sensitive\": true },",
                StringComparison.Ordinal);
        }

        return path == System.IO.Path.Combine("processes", "department-order.json")
            ? content.Replace("\"amount\": \"amount\"", "\"amount\": \"salary\"", StringComparison.Ordinal)
            : content;
    }

    private async Task<Guid> StartFailedAsync(string tenant)
    {
        var subject = await fixture.InsertRequestAsync(tenant, null);
        var instance = await fixture.StartAsync(tenant, "DepartmentOrder", subject);
        await fixture.ExecuteAsync(tenant, "UPDATE axis.process_instances SET state = 'failed', ended_at = now() WHERE id = @id", ("id", instance));
        return instance;
    }

    private async Task<(HttpStatusCode Status, JsonDocument Body)> GetAsync(string user, string tenant, string id)
    {
        using var client = fixture.CreateClient().SignedInAs(user);
        using var request = RecordApiFixture.Request(Path + id, Host(tenant));
        using var response = await client.SendAsync(request, CancellationToken);
        return (response.StatusCode, JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken)));
    }
}
