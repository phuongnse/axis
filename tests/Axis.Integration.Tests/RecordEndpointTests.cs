using System.Net;
using System.Text.Json;
using Axis.Hosting.Problems;
using Axis.Server.Tests;
using static Axis.Integration.Tests.RecordApiFixture;

namespace Axis.Integration.Tests;

public sealed class RecordEndpointTests(RecordApiFixture fixture) : IClassFixture<RecordApiFixture>
{
    private const string Items = "/api/apps/RecordsApp/entities/Item/records";
    private const string Departments = "/api/apps/RecordsApp/entities/Department/records";

    private const string UtcTime = @"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$";

    private static readonly string[] _systemShape = ["id", "version", "createdAt", "createdBy", "updatedAt", "updatedBy", "values", "labels"];

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Get_returns_every_field_type_in_its_json_shape_and_null_for_missing_values()
    {
        await fixture.ResetAsync();
        var departmentId = await InsertDepartmentAsync(TenantA, "Sales");
        var id = await fixture.InsertAsync(TenantA, "Item", new Dictionary<string, string?>
        {
            ["name"] = "Desk",
            ["quantity"] = "3",
            ["price"] = "123456789012345678.90",
            ["active"] = "true",
            ["neededBy"] = "2026-10-06",
            ["orderedAt"] = "2026-10-06T09:00:00.123456+07:00",
            ["status"] = "open",
            ["department"] = departmentId.ToString(),
        });
        var bareId = await fixture.InsertAsync(TenantA, "Item", new Dictionary<string, string?> { ["name"] = "Chair" });

        using var record = await GetJsonAsync($"{Items}/{id}", HostA);

        var root = record.RootElement;
        Assert.Equal(_systemShape, root.EnumerateObject().Select(property => property.Name));
        Assert.Equal("system", root.GetProperty("createdBy").GetString());
        Assert.Equal("system", root.GetProperty("updatedBy").GetString());
        Assert.Matches(UtcTime, root.GetProperty("createdAt").GetString());
        Assert.Equal(id.ToString("D"), root.GetProperty("id").GetString());
        Assert.Equal(1, root.GetProperty("version").GetInt64());
        Assert.Equal(
            [
                ("name", "\"Desk\""),
                ("quantity", "3"),
                ("price", "123456789012345678.90"),
                ("active", "true"),
                ("neededBy", "\"2026-10-06\""),
                ("orderedAt", "\"2026-10-06T02:00:00.123456Z\""),
                ("status", "\"open\""),
                ("parts", "[]"),
                ("department", $"\"{departmentId:D}\""),
                ("total", "null"),
            ],
            root.GetProperty("values").EnumerateObject().Select(property => (property.Name, property.Value.GetRawText())));
        Assert.Equal("""{"department":"Sales"}""", root.GetProperty("labels").GetRawText());

        using var bare = await GetJsonAsync($"{Items}/{bareId}", HostA);

        var bareValues = bare.RootElement.GetProperty("values").EnumerateObject().ToList();
        Assert.Equal("\"Chair\"", bareValues[0].Value.GetRawText());
        Assert.Equal(10, bareValues.Count);
        Assert.Equal("[]", bareValues[7].Value.GetRawText());
        Assert.All(bareValues.Skip(1).Where((_, index) => index != 6), property => Assert.Equal(JsonValueKind.Null, property.Value.ValueKind));
        Assert.Equal("{}", bare.RootElement.GetProperty("labels").GetRawText());
    }

    [Fact]
    public async Task List_and_get_carry_the_display_field_of_each_reference_as_a_label()
    {
        await fixture.ResetAsync();
        var financeId = await InsertDepartmentAsync(TenantA, "Finance");
        var salesId = await InsertDepartmentAsync(TenantA, "Sales");
        var deskId = await InsertItemAsync("Desk", financeId);
        var labels = new Dictionary<Guid, string>
        {
            [deskId] = """{"department":"Finance"}""",
            [await InsertItemAsync("Chair", salesId)] = """{"department":"Sales"}""",
            [await InsertItemAsync("Lamp", null)] = "{}",
        };

        using var list = await GetJsonAsync(Items, HostA);
        using var desk = await GetJsonAsync($"{Items}/{deskId}", HostA);
        using var department = await GetJsonAsync($"{Departments}/{financeId}", HostA);

        var items = list.RootElement.GetProperty("items").EnumerateArray().ToList();
        Assert.Equal(3, items.Count);
        Assert.All(items, item => Assert.Equal(labels[item.GetProperty("id").GetGuid()], item.GetProperty("labels").GetRawText()));
        Assert.Equal("""{"department":"Finance"}""", desk.RootElement.GetProperty("labels").GetRawText());
        Assert.Equal(financeId.ToString("D"), desk.RootElement.GetProperty("values").GetProperty("department").GetString());
        Assert.Equal("{}", department.RootElement.GetProperty("labels").GetRawText());
    }

    [Fact]
    public async Task List_returns_the_requested_page_ordered_by_sort_then_by_id()
    {
        await fixture.ResetAsync();
        var ids = new Dictionary<string, Guid>();
        foreach (var name in new[] { "B", "C", "A" })
        {
            ids[name] = await InsertDepartmentAsync(TenantA, name);
        }

        using var first = await GetJsonAsync($"{Departments}?sort=name&page=1&pageSize=2", HostA);
        using var second = await GetJsonAsync($"{Departments}?sort=name&page=2&pageSize=2", HostA);
        using var descending = await GetJsonAsync($"{Departments}?sort=-name&page=1&pageSize=2", HostA);
        using var pastTheEnd = await GetJsonAsync($"{Departments}?page=3&pageSize=2", HostA);

        Assert.Equal((1, 2, 3L), Paging(first));
        Assert.Equal([ids["A"], ids["B"]], ItemIds(first));
        Assert.Equal((2, 2, 3L), Paging(second));
        Assert.Equal([ids["C"]], ItemIds(second));
        Assert.Equal([ids["C"], ids["B"]], ItemIds(descending));
        Assert.Equal((3, 2, 3L), Paging(pastTheEnd));
        Assert.Empty(ItemIds(pastTheEnd));

        var tied = new List<Guid>();
        for (var index = 0; index < 3; index++)
        {
            tied.Add(await fixture.InsertAsync(TenantA, "Item", new Dictionary<string, string?> { ["name"] = $"Item {index}", ["quantity"] = "7" }));
        }

        // PostgreSQL orders uuid values as their lowercase hex text.
        var byId = tied.OrderBy(id => id.ToString("D"), StringComparer.Ordinal).ToList();
        using var ascendingTies = await GetJsonAsync($"{Items}?sort=quantity", HostA);
        using var descendingTies = await GetJsonAsync($"{Items}?sort=-quantity", HostA);
        using var withoutSort = await GetJsonAsync(Items, HostA);

        Assert.Equal(byId, ItemIds(ascendingTies));
        Assert.Equal(byId, ItemIds(descendingTies));
        Assert.Equal(byId, ItemIds(withoutSort));
        Assert.Equal((1, 20, 3L), Paging(withoutSort));
    }

    [Fact]
    public async Task List_filters_by_display_field_ignoring_case_with_wildcards_and_quotes_as_plain_text()
    {
        await fixture.ResetAsync();
        var ids = new Dictionary<string, Guid>();
        foreach (var name in new[] { "Finance", "FINAL", "Sales", "50% off", "5000 off", "a_b", "axb", "O'Brien", "OBrien", "a\\b", "ab" })
        {
            ids[name] = await InsertDepartmentAsync(TenantA, name);
        }

        using var fin = await GetJsonAsync($"{Departments}?search=fin&sort=name", HostA);
        using var percent = await GetJsonAsync($"{Departments}?search=%25", HostA);
        using var underscore = await GetJsonAsync($"{Departments}?search=_", HostA);
        using var quote = await GetJsonAsync($"{Departments}?search={Uri.EscapeDataString("O'B")}", HostA);
        using var backslash = await GetJsonAsync($"{Departments}?search={Uri.EscapeDataString("\\")}", HostA);
        using var empty = await GetJsonAsync($"{Departments}?search=", HostA);

        Assert.Equal([ids["FINAL"], ids["Finance"]], ItemIds(fin));
        Assert.Equal(2L, Paging(fin).TotalCount);
        Assert.Equal([ids["50% off"]], ItemIds(percent));
        Assert.Equal(1L, Paging(percent).TotalCount);
        Assert.Equal([ids["a_b"]], ItemIds(underscore));
        Assert.Equal(1L, Paging(underscore).TotalCount);
        Assert.Equal([ids["O'Brien"]], ItemIds(quote));
        Assert.Equal(1L, Paging(quote).TotalCount);
        Assert.Equal([ids["a\\b"]], ItemIds(backslash));
        Assert.Equal(1L, Paging(backslash).TotalCount);
        Assert.Equal(ids.Values.Order().ToList(), ItemIds(empty).Order().ToList());
        Assert.Equal(11L, Paging(empty).TotalCount);
    }

    public static TheoryData<string> MissingPaths => new()
    {
        "/api/apps/Unknown/entities/Item/records",
        "/api/apps/RecordsApp/entities/Unknown/records",
        $"/api/apps/RecordsApp/entities/Item/records/{Guid.NewGuid()}",
        "/api/apps/RecordsApp/entities/Item/records/not-a-guid",
        $"/api/apps/RecordsApp/entities/Item/records/{Guid.NewGuid():N}",
    };

    [Theory]
    [MemberData(nameof(MissingPaths))]
    public async Task Path_that_names_no_active_application_entity_or_record_is_a_404_problem(string path)
    {
        await fixture.ResetAsync();

        await AssertNotFoundAsync(path, HostA);
    }

    [Fact]
    public async Task Application_with_a_release_but_no_active_release_is_a_404_problem()
    {
        await fixture.ResetAsync();

        await AssertNotFoundAsync($"/api/apps/{fixture.DormantApp}/entities/Item/records", HostA);
    }

    [Fact]
    public async Task Invalid_page_page_size_and_sort_are_reported_together_in_one_400_problem()
    {
        await fixture.ResetAsync();
        using var request = Request($"{Items}?page=0&pageSize=101&sort=missing", HostA);

        using var response = await fixture.Client.SendAsync(request, CancellationToken);

        using var body = await ReadProblemAsync(response, HttpStatusCode.BadRequest);
        Assert.Equal(["page", "pageSize", "sort"], body.RootElement.GetProperty("errors").EnumerateObject().Select(property => property.Name).Order(StringComparer.Ordinal));
    }

    [Theory]
    [InlineData("page=1&page=2", "page")]
    [InlineData("pageSize=%2B5", "pageSize")]
    [InlineData("pageSize=5&pageSize=5", "pageSize")]
    [InlineData("sort=Name", "sort")]
    [InlineData("sort=--name", "sort")]
    [InlineData("sort=name&sort=name", "sort")]
    [InlineData("search=x", "search")]
    [InlineData("search=a&search=b", "search", Departments)]
    [InlineData("search=a%00", "search", Departments)]
    public async Task Repeated_signed_wrong_case_or_unsearchable_parameter_is_a_400_problem(string query, string key, string path = Items)
    {
        await fixture.ResetAsync();
        using var request = Request($"{path}?{query}", HostA);

        using var response = await fixture.Client.SendAsync(request, CancellationToken);

        using var body = await ReadProblemAsync(response, HttpStatusCode.BadRequest);
        Assert.Equal([key], body.RootElement.GetProperty("errors").EnumerateObject().Select(property => property.Name));
    }

    [Fact]
    public async Task Search_longer_than_200_characters_is_a_400_problem()
    {
        await fixture.ResetAsync();
        using var longest = await GetJsonAsync($"{Departments}?search={new string('a', 200)}", HostA);
        using var request = Request($"{Departments}?search={new string('a', 201)}", HostA);

        using var response = await fixture.Client.SendAsync(request, CancellationToken);

        Assert.Equal(0L, Paging(longest).TotalCount);
        using var body = await ReadProblemAsync(response, HttpStatusCode.BadRequest);
        Assert.Equal(["search"], body.RootElement.GetProperty("errors").EnumerateObject().Select(property => property.Name));
    }

    [Fact]
    public async Task Child_collection_is_not_a_valid_sort()
    {
        await fixture.ResetAsync();
        using var request = Request($"{Items}?sort=-parts", HostA);

        using var response = await fixture.Client.SendAsync(request, CancellationToken);

        using var body = await ReadProblemAsync(response, HttpStatusCode.BadRequest);
        Assert.Equal(["sort"], body.RootElement.GetProperty("errors").EnumerateObject().Select(property => property.Name));
    }

    [Fact]
    public async Task Row_of_tenant_a_is_listed_and_read_only_through_the_host_of_tenant_a()
    {
        await fixture.ResetAsync();
        var id = await InsertDepartmentAsync(TenantA, "Finance");

        // The application and entity names match ignoring letter case.
        using var listedInA = await GetJsonAsync("/api/apps/recordsapp/entities/DEPARTMENT/records", HostA);
        using var readInA = await GetJsonAsync($"{Departments}/{id}", HostA);
        using var listedInB = await GetJsonAsync(Departments, HostB);

        Assert.Equal([id], ItemIds(listedInA));
        Assert.Equal("\"Finance\"", readInA.RootElement.GetProperty("values").GetProperty("name").GetRawText());
        Assert.Empty(ItemIds(listedInB));
        Assert.Equal(0, listedInB.RootElement.GetProperty("totalCount").GetInt64());
        await AssertNotFoundAsync($"{Departments}/{id}", HostB);
    }

    [Fact]
    public async Task Create_read_and_list_answer_the_system_fields_beside_id_and_version()
    {
        await fixture.ResetAsync();
        using var fia = fixture.CreateClient().SignedInAs("fia");

        Guid id;
        string createdAt;
        using (var created = await SendAsync(fixture.Client, HttpMethod.Post, Items, """{ "values": { "name": "Desk" } }"""))
        {
            Assert.Equal(HttpStatusCode.Created, created.StatusCode);
            using var body = JsonDocument.Parse(await created.Content.ReadAsStringAsync(CancellationToken));
            var root = body.RootElement;
            Assert.Equal(_systemShape, root.EnumerateObject().Select(property => property.Name));
            Assert.Equal("requester", root.GetProperty("createdBy").GetString());
            Assert.Equal("requester", root.GetProperty("updatedBy").GetString());
            createdAt = root.GetProperty("createdAt").GetString()!;
            Assert.Matches(UtcTime, createdAt);
            Assert.Equal(createdAt, root.GetProperty("updatedAt").GetString());
            AssertNoSystemValue(root);
            id = root.GetProperty("id").GetGuid();
        }

        using (var updated = await SendAsync(fia, HttpMethod.Patch, $"{Items}/{id:D}", """{ "version": 1, "values": { "name": "Table" } }"""))
        {
            Assert.Equal(HttpStatusCode.OK, updated.StatusCode);
            using var body = JsonDocument.Parse(await updated.Content.ReadAsStringAsync(CancellationToken));
            Assert.Equal(_systemShape, body.RootElement.EnumerateObject().Select(property => property.Name));
            Assert.Equal("fia", body.RootElement.GetProperty("updatedBy").GetString());
        }

        using var read = await GetJsonAsync($"{Items}/{id:D}", HostA);
        using var list = await GetJsonAsync(Items, HostA);
        using var fiaRead = JsonDocument.Parse(await (await SendAsync(fia, HttpMethod.Get, $"{Items}/{id:D}", null)).Content.ReadAsStringAsync(CancellationToken));
        var listed = Assert.Single(list.RootElement.GetProperty("items").EnumerateArray());
        foreach (var record in new[] { read.RootElement, listed, fiaRead.RootElement })
        {
            Assert.Equal(_systemShape, record.EnumerateObject().Select(property => property.Name));
            Assert.Equal("requester", record.GetProperty("createdBy").GetString());
            Assert.Equal("fia", record.GetProperty("updatedBy").GetString());
            Assert.Equal(createdAt, record.GetProperty("createdAt").GetString());
            var updatedAt = record.GetProperty("updatedAt").GetString()!;
            Assert.Matches(UtcTime, updatedAt);
            Assert.True(string.CompareOrdinal(updatedAt, createdAt) >= 0);
            AssertNoSystemValue(record);
        }
    }

    [Fact]
    public async Task Read_and_list_answer_labels_updatedBy_with_the_updaters_name_and_none_for_system()
    {
        await fixture.ResetAsync();
        var seeded = await fixture.InsertAsync(TenantA, "Item", new Dictionary<string, string?> { ["name"] = "Seeded" });
        await fixture.InsertProfileAsync(TenantA, "fia", "Fiona Finance");
        try
        {
            await AssertNamedUpdaterAsync(seeded);
        }
        finally
        {
            await fixture.ExecuteAsync(TenantA, "DELETE FROM axis.user_profiles WHERE user_id = 'fia'");
        }
    }

    private async Task AssertNamedUpdaterAsync(Guid seeded)
    {
        using var fia = fixture.CreateClient().SignedInAs("fia");
        Guid changed;
        using (var created = await SendAsync(fixture.Client, HttpMethod.Post, Items, """{ "values": { "name": "Desk" } }"""))
        {
            using var body = JsonDocument.Parse(await created.Content.ReadAsStringAsync(CancellationToken));
            changed = body.RootElement.GetProperty("id").GetGuid();
        }

        using (var updated = await SendAsync(fia, HttpMethod.Patch, $"{Items}/{changed:D}", """{ "version": 1, "values": { "name": "Table" } }"""))
        {
            Assert.Equal(HttpStatusCode.OK, updated.StatusCode);
        }

        using var read = await GetJsonAsync($"{Items}/{changed:D}", HostA);
        Assert.Equal("fia", read.RootElement.GetProperty("updatedBy").GetString());
        Assert.Equal("Fiona Finance", read.RootElement.GetProperty("labels").GetProperty("updatedBy").GetString());

        using var seededRead = await GetJsonAsync($"{Items}/{seeded:D}", HostA);
        Assert.Equal("system", seededRead.RootElement.GetProperty("updatedBy").GetString());
        Assert.False(seededRead.RootElement.GetProperty("labels").TryGetProperty("updatedBy", out _));

        using var list = await GetJsonAsync(Items, HostA);
        var items = list.RootElement.GetProperty("items").EnumerateArray().ToDictionary(item => item.GetProperty("id").GetGuid());
        Assert.Equal("Fiona Finance", items[changed].GetProperty("labels").GetProperty("updatedBy").GetString());
        Assert.False(items[seeded].GetProperty("labels").TryGetProperty("updatedBy", out _));
        Assert.Equal("fia", items[changed].GetProperty("updatedBy").GetString());
    }

    [Fact]
    public async Task The_name_of_an_updater_with_no_profile_is_the_one_an_older_audit_record_stored_else_none()
    {
        await fixture.ResetAsync();
        var named = await fixture.InsertAsync(TenantA, "Item", new Dictionary<string, string?> { ["name"] = "Named" });
        var unnamed = await fixture.InsertAsync(TenantA, "Item", new Dictionary<string, string?> { ["name"] = "Unnamed" });
        await fixture.SetUpdaterAsync(TenantA, "Item", named, "ghost", "Gus Ghost");
        await fixture.SetUpdaterAsync(TenantA, "Item", unnamed, "ghost", null);

        using var read = await GetJsonAsync($"{Items}/{named:D}", HostA);
        Assert.Equal("Gus Ghost", read.RootElement.GetProperty("labels").GetProperty("updatedBy").GetString());
        using var unnamedRead = await GetJsonAsync($"{Items}/{unnamed:D}", HostA);
        Assert.Equal("ghost", unnamedRead.RootElement.GetProperty("updatedBy").GetString());
        Assert.False(unnamedRead.RootElement.GetProperty("labels").TryGetProperty("updatedBy", out _));
    }

    [Fact]
    public async Task A_values_entry_named_createdAt_is_an_unknown_field()
    {
        await fixture.ResetAsync();

        using var response = await SendAsync(
            fixture.Client, HttpMethod.Post, Items, """{ "values": { "name": "Desk", "createdAt": "2026-01-01T00:00:00.000000Z" } }""");

        using var problem = await ReadProblemAsync(response, ProblemTypes.InvalidRequest);
        var errors = problem.RootElement.GetProperty("errors").EnumerateObject().ToList();
        var error = Assert.Single(errors);
        Assert.Equal("/values/createdAt", error.Name);
        Assert.Equal(["Unknown property."], error.Value.EnumerateArray().Select(message => message.GetString()));
        Assert.Equal(0, (await fixture.TableShapeAsync(TenantA, "Item")).RowCount);
    }

    private static void AssertNoSystemValue(JsonElement record)
    {
        var values = record.GetProperty("values");
        foreach (var name in new[] { "createdAt", "createdBy", "updatedAt", "updatedBy" })
        {
            Assert.False(values.TryGetProperty(name, out _), name);
        }
    }

    private static async Task<HttpResponseMessage> SendAsync(HttpClient client, HttpMethod method, string path, string? body)
    {
        using var request = Request(method, path, HostA, body);
        return await client.SendAsync(request, CancellationToken);
    }

    private Task<Guid> InsertDepartmentAsync(string tenant, string name) =>
        fixture.InsertAsync(tenant, "Department", new Dictionary<string, string?> { ["name"] = name });

    private Task<Guid> InsertItemAsync(string name, Guid? departmentId) =>
        fixture.InsertAsync(TenantA, "Item", new Dictionary<string, string?> { ["name"] = name, ["department"] = departmentId?.ToString() });

    private async Task<JsonDocument> GetJsonAsync(string path, string host)
    {
        using var request = Request(path, host);
        using var response = await fixture.Client.SendAsync(request, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));
    }

    private async Task AssertNotFoundAsync(string path, string host)
    {
        using var request = Request(path, host);

        using var response = await fixture.Client.SendAsync(request, CancellationToken);

        using var problem = await ReadProblemAsync(response, HttpStatusCode.NotFound);
    }

    private static (int Page, int PageSize, long TotalCount) Paging(JsonDocument list) =>
        (list.RootElement.GetProperty("page").GetInt32(),
            list.RootElement.GetProperty("pageSize").GetInt32(),
            list.RootElement.GetProperty("totalCount").GetInt64());

    private static List<Guid> ItemIds(JsonDocument list) =>
        list.RootElement.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("id").GetGuid()).ToList();
}
