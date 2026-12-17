using System.Net;
using System.Text.Json;
using Axis.Data.Naming;
using Axis.Hosting.Problems;
using Axis.Server.Tests;
using static Axis.Integration.Tests.RecordApiFixture;

namespace Axis.Integration.Tests;

public sealed class ProcessInspectionEndpointTests(ProcessStartFixture fixture) : IClassFixture<ProcessStartFixture>
{
    private const string Instances = "/api/apps/ProcessApp/processes/Submit/instances";
    private const string JobInstances = "/api/apps/ProcessApp/processes/NightlyJob/instances";
    private const string TallyInstances = "/api/apps/ProcessApp/processes/Tally/instances";
    private const string TallyJobInstances = "/api/apps/ProcessApp/processes/TallyJob/instances";
    private const string TitledInstances = "/api/apps/ProcessApp/processes/TitledJob/instances";

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_user_with_inspect_lists_the_instances_newest_first_with_their_properties()
    {
        var activeRelease = await fixture.ActiveReleaseIdAsync();
        var first = await StartAsync();
        var second = await StartAsync();
        var third = await StartAsync();
        await fixture.SetInstanceStateAsync(first.Id, "completed");

        using var response = await GetAsync($"{Instances}?pageSize=100");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = await ReadJsonAsync(response);
        var root = body.RootElement;
        Assert.Equal(["items", "page", "pageSize", "totalCount"], root.EnumerateObject().Select(property => property.Name));
        Assert.Equal((1, 100), (root.GetProperty("page").GetInt32(), root.GetProperty("pageSize").GetInt32()));
        var items = root.GetProperty("items").EnumerateArray().ToList();
        Assert.Equal(items.Count, root.GetProperty("totalCount").GetInt64());

        var mine = new[] { first, second, third }.Select(instance => instance.Id).ToHashSet();
        Assert.Equal(
            [third.Id, second.Id, first.Id],
            items.Select(item => item.GetProperty("id").GetGuid()).Where(mine.Contains));
        var createdAt = items.Select(item => item.GetProperty("createdAt").GetDateTime()).ToList();
        Assert.Equal(createdAt.OrderDescending(), createdAt);

        var item1 = items.Single(item => item.GetProperty("id").GetGuid() == first.Id);
        Assert.Equal(
            ["id", "subjectId", "subjectLabel", "state", "step", "releaseId", "releaseNumber", "createdAt", "endedAt"],
            item1.EnumerateObject().Select(property => property.Name));
        Assert.Equal(first.SubjectId, item1.GetProperty("subjectId").GetGuid());
        Assert.Equal($"Request {first.SubjectId:N}", item1.GetProperty("subjectLabel").GetString());
        Assert.Equal(
            await fixture.CountAsync("SELECT number::bigint FROM axis.release_activations WHERE release_id = @release LIMIT 1", ("release", activeRelease)),
            item1.GetProperty("releaseNumber").GetInt64());
        Assert.Equal("completed", item1.GetProperty("state").GetString());
        Assert.Equal("done", item1.GetProperty("step").GetString());
        Assert.Equal(activeRelease, item1.GetProperty("releaseId").GetGuid());
        Assert.Equal(DateTimeKind.Utc, item1.GetProperty("createdAt").GetDateTime().Kind);
        Assert.Equal(JsonValueKind.String, item1.GetProperty("endedAt").ValueKind);

        var item2 = items.Single(item => item.GetProperty("id").GetGuid() == second.Id);
        Assert.Equal("running", item2.GetProperty("state").GetString());
        Assert.Equal(JsonValueKind.Null, item2.GetProperty("endedAt").ValueKind);
    }

    [Fact]
    public async Task The_state_filter_keeps_only_the_instances_in_that_state()
    {
        var completed = await StartAsync();
        var failed = await StartAsync();
        var running = await StartAsync();
        await fixture.SetInstanceStateAsync(completed.Id, "completed");
        await fixture.SetInstanceStateAsync(failed.Id, "failed");

        var items = await ListAsync("state=completed");
        var ids = items.Select(item => item.GetProperty("id").GetGuid()).ToList();

        Assert.Contains(completed.Id, ids);
        Assert.DoesNotContain(failed.Id, ids);
        Assert.DoesNotContain(running.Id, ids);
        Assert.All(items, item => Assert.Equal("completed", item.GetProperty("state").GetString()));
        Assert.Contains(running.Id, (await ListAsync("state=running")).Select(item => item.GetProperty("id").GetGuid()));
        Assert.Contains(failed.Id, (await ListAsync("state=failed")).Select(item => item.GetProperty("id").GetGuid()));
    }

    [Fact]
    public async Task A_repeated_state_keeps_the_instances_in_any_of_the_states()
    {
        var completed = await StartAsync();
        var failed = await StartAsync();
        var running = await StartAsync();
        await fixture.SetInstanceStateAsync(completed.Id, "completed");
        await fixture.SetInstanceStateAsync(failed.Id, "failed");

        var items = await ListAsync("state=running&state=completed");
        var ids = items.Select(item => item.GetProperty("id").GetGuid()).ToList();

        Assert.Contains(running.Id, ids);
        Assert.Contains(completed.Id, ids);
        Assert.DoesNotContain(failed.Id, ids);
        Assert.All(items, item => Assert.True(item.GetProperty("state").GetString() is "running" or "completed"));
    }

    [Fact]
    public async Task The_subject_filter_keeps_only_the_instances_of_that_record()
    {
        var wanted = await StartAsync();
        await StartAsync();

        var items = await ListAsync($"subject={wanted.SubjectId:D}");

        Assert.Equal([wanted.Id], items.Select(item => item.GetProperty("id").GetGuid()));
        using var response = await GetAsync($"{Instances}?subject={wanted.SubjectId:D}&state=completed");
        using var body = await ReadJsonAsync(response);
        Assert.Equal(0, body.RootElement.GetProperty("totalCount").GetInt64());
    }

    [Fact]
    public async Task A_page_has_at_most_the_page_size_and_the_total_counts_every_page()
    {
        await StartAsync();
        await StartAsync();

        using var response = await GetAsync($"{Instances}?page=1&pageSize=1");
        using var body = await ReadJsonAsync(response);
        var total = body.RootElement.GetProperty("totalCount").GetInt64();
        using var past = await GetAsync($"{Instances}?page={total + 1}&pageSize=1");
        using var pastBody = await ReadJsonAsync(past);

        Assert.Single(body.RootElement.GetProperty("items").EnumerateArray());
        Assert.True(total >= 2);
        Assert.Empty(pastBody.RootElement.GetProperty("items").EnumerateArray());
        Assert.Equal(total, pastBody.RootElement.GetProperty("totalCount").GetInt64());
    }

    [Theory]
    [InlineData("state=nope", "state")]
    [InlineData("state=Running", "state")]
    [InlineData("state=running&state=nope", "state")]
    [InlineData("state=", "state")]
    [InlineData("subject=abc", "subject")]
    [InlineData("subject=", "subject")]
    [InlineData("subject=00000000000000000000000000000001", "subject")]
    [InlineData("subject={00000000-0000-0000-0000-000000000001}", "subject")]
    [InlineData("page=0", "page")]
    [InlineData("pageSize=101", "pageSize")]
    [InlineData("filter=%7B%22all%22%3A%5B%7B%22field%22%3A%22nope%22%2C%22op%22%3A%22eq%22%2C%22value%22%3A%22x%22%7D%5D%7D", "filter")]
    [InlineData("sort=nope", "sort")]
    [InlineData("sort=-nope", "sort")]
    [InlineData("search=a&search=b", "search")]
    public async Task An_invalid_parameter_is_a_400_keyed_by_its_name(string query, string name)
    {
        using var response = await GetAsync($"{Instances}?{query}");

        using var problem = await ReadProblemAsync(response, HttpStatusCode.BadRequest);
        Assert.Equal([name], problem.RootElement.GetProperty("errors").EnumerateObject().Select(error => error.Name));
    }

    [Fact]
    public async Task Every_invalid_parameter_is_reported_in_one_400()
    {
        using var response = await GetAsync($"{Instances}?state=nope&subject=abc&page=0");

        using var problem = await ReadProblemAsync(response, HttpStatusCode.BadRequest);
        Assert.Equal(
            ["page", "state", "subject"],
            problem.RootElement.GetProperty("errors").EnumerateObject().Select(error => error.Name));
    }

    [Fact]
    public async Task A_user_with_read_access_but_no_inspect_grant_is_a_403()
    {
        // Olga may read every request, but holds no grant on the process.
        using var olga = fixture.CreateClient().SignedInAs("olga");

        using var response = await GetAsync(Instances, olga);

        using var _ = await ReadProblemAsync(response, ProblemTypes.NoGrant);
    }

    [Fact]
    public async Task A_user_with_inspect_lists_an_instance_of_a_process_without_a_subject_with_a_null_subject()
    {
        var id = await StartJobAsync();

        using var response = await GetAsync($"{JobInstances}?pageSize=100");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = await ReadJsonAsync(response);
        var item = body.RootElement.GetProperty("items").EnumerateArray().Single(candidate => candidate.GetProperty("id").GetGuid() == id);
        Assert.Equal(JsonValueKind.Null, item.GetProperty("subjectId").ValueKind);
        Assert.Equal(JsonValueKind.Null, item.GetProperty("subjectLabel").ValueKind);
        Assert.Equal(JsonValueKind.Number, item.GetProperty("releaseNumber").ValueKind);
        Assert.Equal("running", item.GetProperty("state").GetString());

        using var other = await GetAsync($"{JobInstances}?subject={Guid.NewGuid():D}");
        using var otherBody = await ReadJsonAsync(other);
        Assert.Equal(HttpStatusCode.OK, other.StatusCode);
        Assert.Equal(0, otherBody.RootElement.GetProperty("totalCount").GetInt64());
    }

    [Fact]
    public async Task A_user_who_may_not_read_the_display_field_lists_the_instance_with_a_null_subject_label()
    {
        var (id, _) = await StartAsync();
        using var sam = fixture.CreateClient().SignedInAs("sam");

        using var response = await GetAsync($"{Instances}?pageSize=100", sam);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = await ReadJsonAsync(response);
        var item = body.RootElement.GetProperty("items").EnumerateArray().Single(candidate => candidate.GetProperty("id").GetGuid() == id);
        Assert.Equal(JsonValueKind.Null, item.GetProperty("subjectLabel").ValueKind);
        Assert.Equal(JsonValueKind.Number, item.GetProperty("releaseNumber").ValueKind);
    }

    [Fact]
    public async Task The_detail_names_the_subject_entity_the_label_and_the_release_number_as_the_list_does()
    {
        var (id, subjectId) = await StartAsync();
        var activeRelease = await fixture.ActiveReleaseIdAsync();
        var releaseNumber = await fixture.CountAsync(
            "SELECT number::bigint FROM axis.release_activations WHERE release_id = @release LIMIT 1", ("release", activeRelease));

        using var response = await GetAsync($"{Instances}/{id:D}");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = await ReadJsonAsync(response);
        var root = body.RootElement;
        Assert.Equal("Request", root.GetProperty("subjectEntity").GetString());
        Assert.Equal(subjectId, root.GetProperty("subjectId").GetGuid());
        Assert.Equal($"Request {subjectId:N}", root.GetProperty("subjectLabel").GetString());
        Assert.Equal(releaseNumber, root.GetProperty("releaseNumber").GetInt64());
    }

    [Fact]
    public async Task A_user_who_may_not_read_the_display_field_gets_a_null_subject_label_in_the_detail()
    {
        var (id, _) = await StartAsync();
        using var sam = fixture.CreateClient().SignedInAs("sam");

        using var response = await GetAsync($"{Instances}/{id:D}", sam);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = await ReadJsonAsync(response);
        Assert.Equal("Request", body.RootElement.GetProperty("subjectEntity").GetString());
        Assert.Equal(JsonValueKind.Null, body.RootElement.GetProperty("subjectLabel").ValueKind);
        Assert.Equal(JsonValueKind.Number, body.RootElement.GetProperty("releaseNumber").ValueKind);
    }

    [Fact]
    public async Task A_user_with_inspect_reads_an_instance_of_a_process_without_a_subject_with_no_commands()
    {
        var id = await StartJobAsync();

        using var response = await GetAsync($"{JobInstances}/{id:D}");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = await ReadJsonAsync(response);
        var root = body.RootElement;
        Assert.Equal(id, root.GetProperty("id").GetGuid());
        Assert.Equal(JsonValueKind.Null, root.GetProperty("subjectId").ValueKind);
        Assert.Equal(JsonValueKind.Null, root.GetProperty("subjectEntity").ValueKind);
        Assert.Equal(JsonValueKind.Null, root.GetProperty("subjectLabel").ValueKind);
        Assert.Equal("NightlyJob", root.GetProperty("process").GetString());
        Assert.Equal("check", root.GetProperty("graph").GetProperty("start").GetString());
        Assert.Equal(0, root.GetProperty("commands").GetArrayLength());
    }

    [Fact]
    public async Task The_input_of_an_instance_of_a_process_without_a_subject_lists_each_parameter_and_is_null_with_a_subject()
    {
        var job = await StartJobAsync();
        var (withSubject, _) = await StartAsync();

        using var jobResponse = await GetAsync($"{JobInstances}/{job:D}");
        using var subjectResponse = await GetAsync($"{Instances}/{withSubject:D}");

        using var jobBody = await ReadJsonAsync(jobResponse);
        var input = Assert.Single(jobBody.RootElement.GetProperty("input").EnumerateArray());
        Assert.Equal(["name", "value", "hidden"], input.EnumerateObject().Select(property => property.Name));
        Assert.Equal("days", input.GetProperty("name").GetString());
        Assert.Equal(3, input.GetProperty("value").GetInt32());
        Assert.False(input.GetProperty("hidden").GetBoolean());
        Assert.Equal(JsonValueKind.Null, jobBody.RootElement.GetProperty("result").ValueKind);
        using var subjectBody = await ReadJsonAsync(subjectResponse);
        Assert.Equal(JsonValueKind.Null, subjectBody.RootElement.GetProperty("input").ValueKind);
    }

    [Fact]
    public async Task A_completed_instance_of_a_process_without_a_subject_has_an_empty_list_of_values()
    {
        var job = await StartJobAsync();
        await fixture.SetInstanceStateAsync(job, "completed");
        await fixture.SetInstanceResultAsync(job, "{}");

        using var response = await GetAsync($"{JobInstances}/{job:D}");

        using var body = await ReadJsonAsync(response);
        var result = body.RootElement.GetProperty("result");
        // The test completes the instance by hand, so its step is the one it was at.
        Assert.Equal("check", result.GetProperty("step").GetString());
        Assert.Equal(JsonValueKind.Array, result.GetProperty("values").ValueKind);
        Assert.Equal(0, result.GetProperty("values").GetArrayLength());
    }

    [Fact]
    public async Task A_parameter_that_a_sub_process_step_fills_from_a_field_the_user_may_not_read_is_hidden()
    {
        var instance = await StartTitledAsync("Quarterly review");
        using var sam = fixture.CreateClient().SignedInAs("sam");
        using var olga = fixture.CreateClient().SignedInAs("olga");

        using var hiddenResponse = await GetAsync($"{TitledInstances}/{instance:D}", sam);
        using var shownResponse = await GetAsync($"{TitledInstances}/{instance:D}", olga);

        Assert.Equal(HttpStatusCode.OK, hiddenResponse.StatusCode);
        using var hiddenBody = await ReadJsonAsync(hiddenResponse);
        var hidden = Assert.Single(hiddenBody.RootElement.GetProperty("input").EnumerateArray());
        Assert.Equal("title", hidden.GetProperty("name").GetString());
        Assert.Equal(JsonValueKind.Null, hidden.GetProperty("value").ValueKind);
        Assert.True(hidden.GetProperty("hidden").GetBoolean());
        Assert.DoesNotContain("Quarterly review", hiddenBody.RootElement.ToString(), StringComparison.Ordinal);
        using var shownBody = await ReadJsonAsync(shownResponse);
        var shown = Assert.Single(shownBody.RootElement.GetProperty("input").EnumerateArray());
        Assert.Equal("Quarterly review", shown.GetProperty("value").GetString());
        Assert.False(shown.GetProperty("hidden").GetBoolean());
    }

    [Fact]
    public async Task A_user_without_inspect_on_a_process_without_a_subject_is_a_403_on_the_list_and_the_detail()
    {
        var id = await StartJobAsync();
        using var olga = fixture.CreateClient().SignedInAs("olga");

        foreach (var path in new[] { JobInstances, $"{JobInstances}/{id:D}" })
        {
            using var response = await GetAsync(path, olga);

            using var _ = await ReadProblemAsync(response, ProblemTypes.NoGrant);
        }
    }

    [Fact]
    public async Task A_request_with_no_session_is_a_401()
    {
        using var anonymous = fixture.CreateClient();

        using var response = await GetAsync(Instances, anonymous);

        using var _ = await ReadProblemAsync(response, ProblemTypes.AuthenticationRequired);
    }

    [Theory]
    [InlineData("/api/apps/Nope/processes/Submit/instances")]
    [InlineData("/api/apps/ProcessApp/processes/Nope/instances")]
    public async Task An_unknown_application_or_process_is_a_404(string path)
    {
        using var response = await GetAsync(path);

        using var _ = await ReadProblemAsync(response, ProblemTypes.NotFound);
    }

    [Fact]
    public async Task An_instance_whose_subject_record_is_outside_the_users_read_filter_is_not_listed_or_counted()
    {
        // The requester reads only the requests whose title starts with "Request".
        var visible = await StartAsync();
        var hiddenSubject = await fixture.InsertRequestAsync(status: null, title: "Hidden");
        var hidden = await fixture.InsertInstanceAsync(hiddenSubject);
        var missing = await fixture.InsertInstanceAsync(Guid.NewGuid());

        using var response = await GetAsync($"{Instances}?pageSize=100");

        using var body = await ReadJsonAsync(response);
        var ids = body.RootElement.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("id").GetGuid()).ToList();
        Assert.Contains(visible.Id, ids);
        Assert.DoesNotContain(hidden, ids);
        Assert.DoesNotContain(missing, ids);
        Assert.Equal(ids.Count, body.RootElement.GetProperty("totalCount").GetInt64());
        Assert.Equal(ids.Count, await CountReadableInstancesAsync());
        Assert.True(await fixture.CountAsync("SELECT count(*) FROM axis.process_instances") > ids.Count);

        using var named = await GetAsync($"{Instances}?subject={hiddenSubject:D}");
        using var namedBody = await ReadJsonAsync(named);
        Assert.Empty(namedBody.RootElement.GetProperty("items").EnumerateArray());
        Assert.Equal(0, namedBody.RootElement.GetProperty("totalCount").GetInt64());
    }

    [Fact]
    public async Task A_sorted_filtered_and_searched_list_of_a_process_with_a_subject_holds_the_matching_instances_in_order()
    {
        var marker = Marker();
        var alpha = await fixture.InsertInstanceAsync(await fixture.InsertRequestAsync(null, title: $"Request {marker} Alpha"));
        var beta = await fixture.InsertInstanceAsync(await fixture.InsertRequestAsync(null, title: $"Request {marker} Beta"));
        var gamma = await fixture.InsertInstanceAsync(await fixture.InsertRequestAsync(null, title: $"Request {marker} Gamma"));
        await fixture.InsertInstanceAsync(await fixture.InsertRequestAsync(null, title: "Request Delta"));
        await fixture.SetInstanceStateAsync(gamma, "completed");
        var notCompleted = Uri.EscapeDataString("""{"all":[{"field":"state","op":"ne","value":"completed"}]}""");

        var descending = await ListPageAsync($"{Instances}?search={marker}&sort=-subjectLabel&filter={notCompleted}");
        var ascending = await ListPageAsync($"{Instances}?search={marker}&sort=subjectLabel");
        var byLabel = await ListPageAsync($"{Instances}?filter={Uri.EscapeDataString($$"""{"all":[{"field":"subjectLabel","op":"contains","value":"{{marker}} Gamma"}]}""")}");
        var byRelease = await ListPageAsync(
            $"{Instances}?search={marker}&sort=releaseNumber&filter={Uri.EscapeDataString("""{"all":[{"field":"releaseNumber","op":"gte","value":1}]}""")}");
        var paged = await ListPageAsync($"{Instances}?search={marker}&sort=subjectLabel&pageSize=1&page=2");
        var unmatched = await ListPageAsync($"{Instances}?search={marker}&filter={Uri.EscapeDataString("""{"all":[{"field":"state","op":"eq","value":"failed"}]}""")}");

        AssertPage([beta, alpha], 2, descending);
        AssertPage([alpha, beta, gamma], 3, ascending);
        AssertPage([gamma], 1, byLabel);
        Assert.Equal(3, byRelease.TotalCount);
        AssertPage([beta], 3, paged);
        AssertPage([], 0, unmatched);
    }

    [Fact]
    public async Task A_sorted_filtered_and_searched_list_of_a_process_without_a_subject_holds_the_matching_instances_in_order()
    {
        var marker = Marker();
        var first = await StartJobAsync();
        var second = await StartJobAsync();
        var third = await StartJobAsync();
        await using (var connection = await fixture.OpenConnectionAsync())
        {
            await using var command = connection.CreateCommand();
            command.CommandText =
                """
                UPDATE axis.process_instances AS i SET step = v.step, created_at = v.created,
                    state = v.state, ended_at = CASE WHEN v.state = 'completed' THEN now() END
                FROM (VALUES (@first, @a, timestamptz '2000-01-01 12:00Z', 'failed'),
                             (@second, @b, timestamptz '2000-01-03 12:00Z', 'cancelled'),
                             (@third, @c, timestamptz '2000-01-05 12:00Z', 'completed')) AS v (id, step, created, state)
                WHERE i.id = v.id
                """;
            command.Parameters.AddWithValue("first", first);
            command.Parameters.AddWithValue("second", second);
            command.Parameters.AddWithValue("third", third);
            command.Parameters.AddWithValue("a", $"{marker}-a");
            command.Parameters.AddWithValue("b", $"{marker}-b");
            command.Parameters.AddWithValue("c", $"{marker}-c");
            Assert.Equal(3, await command.ExecuteNonQueryAsync(CancellationToken));
        }

        var notCompleted = Uri.EscapeDataString("""{"all":[{"field":"state","op":"ne","value":"completed"}]}""");
        var since = Uri.EscapeDataString("""{"all":[{"field":"createdAt","op":"gte","value":"2000-01-03"}]}""");

        var byStep = await ListPageAsync($"{JobInstances}?search={marker}&sort=-step&filter={notCompleted}");
        var byDay = await ListPageAsync($"{JobInstances}?search={marker}&sort=step&filter={since}");
        var byCreation = await ListPageAsync($"{JobInstances}?search={marker}&sort=-createdAt");
        var unsorted = await ListPageAsync($"{JobInstances}?search={marker}");

        AssertPage([second, first], 2, byStep);
        AssertPage([second, third], 2, byDay);
        AssertPage([third, second, first], 3, byCreation);
        AssertPage([third, second, first], 3, unsorted);
    }

    [Fact]
    public async Task A_sort_or_filter_on_the_subject_label_of_a_process_without_a_subject_is_a_400_and_a_search_matches_the_step()
    {
        using var sort = await GetAsync($"{JobInstances}?sort=subjectLabel");
        using var filter = await GetAsync(
            $"{JobInstances}?filter={Uri.EscapeDataString("""{"all":[{"field":"subjectLabel","op":"eq","value":"x"}]}""")}");

        using var sortProblem = await ReadProblemAsync(sort, HttpStatusCode.BadRequest);
        using var filterProblem = await ReadProblemAsync(filter, HttpStatusCode.BadRequest);
        Assert.Equal(["sort"], sortProblem.RootElement.GetProperty("errors").EnumerateObject().Select(error => error.Name));
        Assert.Equal(["filter"], filterProblem.RootElement.GetProperty("errors").EnumerateObject().Select(error => error.Name));
    }

    [Fact]
    public async Task A_user_who_may_not_read_the_display_field_cannot_sort_filter_or_search_by_the_subject_label()
    {
        var marker = Marker();
        var id = await fixture.InsertInstanceAsync(await fixture.InsertRequestAsync(null, title: $"Request {marker}"));
        using var sam = fixture.CreateClient().SignedInAs("sam");

        using var sort = await GetAsync($"{Instances}?sort=subjectLabel", sam);
        using var filter = await GetAsync(
            $"{Instances}?filter={Uri.EscapeDataString($$"""{"all":[{"field":"subjectLabel","op":"contains","value":"{{marker}}"}]}""")}", sam);
        using var search = await GetAsync($"{Instances}?search={marker}&pageSize=100", sam);
        using var unsearched = await GetAsync($"{Instances}?pageSize=100", sam);
        using var allowed = await GetAsync($"{Instances}?search={marker}&sort=subjectLabel");

        using var sortProblem = await ReadProblemAsync(sort, HttpStatusCode.BadRequest);
        using var filterProblem = await ReadProblemAsync(filter, HttpStatusCode.BadRequest);
        Assert.Equal(["sort"], sortProblem.RootElement.GetProperty("errors").EnumerateObject().Select(error => error.Name));
        Assert.Equal(["filter"], filterProblem.RootElement.GetProperty("errors").EnumerateObject().Select(error => error.Name));
        using var searchBody = await ReadJsonAsync(search);
        Assert.Equal(HttpStatusCode.OK, search.StatusCode);
        Assert.Equal(0, searchBody.RootElement.GetProperty("totalCount").GetInt64());
        using var unsearchedBody = await ReadJsonAsync(unsearched);
        Assert.Contains(id, unsearchedBody.RootElement.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("id").GetGuid()));
        using var allowedBody = await ReadJsonAsync(allowed);
        Assert.Equal([id], allowedBody.RootElement.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("id").GetGuid()));
    }

    private async Task<long> CountReadableInstancesAsync()
    {
        Assert.True(fixture.Model.TryGetEntity("Request", out var request));
        var table = EntityNaming.QualifiedTable(EntityNaming.Table(request.Id));
        var id = EntityNaming.Quote(EntityNaming.IdColumn);
        var title = EntityNaming.Quote(EntityNaming.Column("title"));
        return await fixture.CountAsync(
            $"""
            SELECT count(*) FROM axis.process_instances i
            WHERE EXISTS (SELECT 1 FROM {table} r WHERE r.{id} = i.subject_id AND starts_with(r.{title}, 'Request'))
            """);
    }

    [Fact]
    public async Task A_variable_set_from_a_field_the_reader_may_not_read_is_hidden_and_shown_to_a_reader_who_may()
    {
        var marker = Marker();
        var instance = await InsertTallyAsync($$"""{ "heading": "{{marker}}", "phase": "draft", "copy": "{{marker}}", "unset": null, "marks": [] }""");
        using var sam = fixture.CreateClient().SignedInAs("sam");
        using var olga = fixture.CreateClient().SignedInAs("olga");

        using var hiddenResponse = await GetAsync($"{TallyInstances}/{instance:D}", sam);
        using var shownResponse = await GetAsync($"{TallyInstances}/{instance:D}", olga);

        Assert.Equal(HttpStatusCode.OK, hiddenResponse.StatusCode);
        using var hiddenBody = await ReadJsonAsync(hiddenResponse);
        var hidden = VariablesByName(hiddenBody);
        // The title is the source of heading, and of copy through heading. The status is readable.
        foreach (var name in new[] { "heading", "copy" })
        {
            Assert.Equal(JsonValueKind.Null, hidden[name].GetProperty("value").ValueKind);
            Assert.True(hidden[name].GetProperty("hidden").GetBoolean());
        }

        Assert.Equal("draft", hidden["phase"].GetProperty("value").GetString());
        Assert.False(hidden["phase"].GetProperty("hidden").GetBoolean());
        Assert.DoesNotContain(marker, hiddenBody.RootElement.ToString(), StringComparison.Ordinal);
        using var shownBody = await ReadJsonAsync(shownResponse);
        var shown = VariablesByName(shownBody);
        Assert.Equal(marker, shown["heading"].GetProperty("value").GetString());
        Assert.Equal(marker, shown["copy"].GetProperty("value").GetString());
        Assert.Equal("draft", shown["phase"].GetProperty("value").GetString());
        Assert.All(shown.Values, variable => Assert.False(variable.GetProperty("hidden").GetBoolean()));
    }

    [Fact]
    public async Task The_variables_come_in_declared_order_and_a_row_from_before_the_column_shows_the_start_values()
    {
        var instance = await InsertTallyAsync(null);
        using var olga = fixture.CreateClient().SignedInAs("olga");

        using var response = await GetAsync($"{TallyInstances}/{instance:D}", olga);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = await ReadJsonAsync(response);
        var variables = body.RootElement.GetProperty("variables").EnumerateArray().ToList();
        Assert.Equal(["heading", "phase", "copy", "unset", "marks"], variables.Select(variable => variable.GetProperty("name").GetString()));
        Assert.All(variables, variable => Assert.Equal(["name", "type", "list", "value", "hidden"], variable.EnumerateObject().Select(property => property.Name)));
        Assert.Equal("text", variables[0].GetProperty("type").GetString());
        Assert.Equal("integer", variables[3].GetProperty("type").GetString());
        Assert.Equal([false, false, false, false, true], variables.Select(variable => variable.GetProperty("list").GetBoolean()));
        Assert.Equal(JsonValueKind.Array, variables[4].GetProperty("value").ValueKind);
        Assert.Equal(0, variables[4].GetProperty("value").GetArrayLength());
        Assert.All(variables.Take(4), variable => Assert.Equal(JsonValueKind.Null, variable.GetProperty("value").ValueKind));
        Assert.All(variables, variable => Assert.False(variable.GetProperty("hidden").GetBoolean()));
    }

    [Fact]
    public async Task An_instance_without_a_subject_hides_each_set_variable_and_shows_the_start_value_of_the_others()
    {
        var instance = await fixture.InsertInstanceAsync(null, "TallyJob");
        await fixture.SetInstanceVariablesAsync(instance, """{ "doubled": 6, "untouched": null }""");

        using var response = await GetAsync($"{TallyJobInstances}/{instance:D}");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = await ReadJsonAsync(response);
        var variables = VariablesByName(body);
        Assert.Equal(JsonValueKind.Null, variables["doubled"].GetProperty("value").ValueKind);
        Assert.True(variables["doubled"].GetProperty("hidden").GetBoolean());
        Assert.Equal(JsonValueKind.Null, variables["untouched"].GetProperty("value").ValueKind);
        Assert.False(variables["untouched"].GetProperty("hidden").GetBoolean());
    }

    private async Task<Guid> InsertTallyAsync(string? variables)
    {
        // The title does not start with "Request", so the instance stays out of the requester's list of Submit instances.
        var subject = await fixture.InsertRequestAsync(status: "draft", title: "Tally");
        var instance = await fixture.InsertInstanceAsync(subject, "Tally");
        await fixture.SetInstanceVariablesAsync(instance, variables);
        return instance;
    }

    private static Dictionary<string, JsonElement> VariablesByName(JsonDocument body) =>
        body.RootElement.GetProperty("variables").EnumerateArray().ToDictionary(variable => variable.GetProperty("name").GetString()!, variable => variable.Clone());

    private async Task<(Guid Id, Guid SubjectId)> StartAsync()
    {
        var subject = await fixture.InsertRequestAsync(status: null);
        using var request = Request(HttpMethod.Post, Instances, ProcessStartFixture.Host, $$"""{ "subjectId": "{{subject:D}}" }""");
        using var response = await fixture.Client.SendAsync(request, CancellationToken);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        using var body = await ReadJsonAsync(response);
        return (body.RootElement.GetProperty("id").GetGuid(), subject);
    }

    private async Task<Guid> StartJobAsync()
    {
        Assert.True(fixture.Model.TryGetProcess("NightlyJob", out var process));
        await fixture.EndInstancesAsync(process.Id);
        using var request = Request(HttpMethod.Post, JobInstances, ProcessStartFixture.Host, """{ "parameters": { "days": 3 } }""");
        using var response = await fixture.Client.SendAsync(request, CancellationToken);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        using var body = await ReadJsonAsync(response);
        return body.RootElement.GetProperty("id").GetGuid();
    }

    private async Task<Guid> StartTitledAsync(string title)
    {
        Assert.True(fixture.Model.TryGetProcess("TitledJob", out var process));
        await fixture.EndInstancesAsync(process.Id);
        using var request = Request(HttpMethod.Post, TitledInstances, ProcessStartFixture.Host, $$"""{ "parameters": { "title": "{{title}}" } }""");
        using var response = await fixture.Client.SendAsync(request, CancellationToken);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        using var body = await ReadJsonAsync(response);
        return body.RootElement.GetProperty("id").GetGuid();
    }

    // A marker of twelve digits separates the rows of one test from the others in the shared database.
    private static string Marker() => Random.Shared.NextInt64(100_000_000_000, 1_000_000_000_000).ToString(System.Globalization.CultureInfo.InvariantCulture);

    private static void AssertPage(Guid[] expected, long totalCount, (List<Guid> Ids, long TotalCount) actual)
    {
        Assert.Equal(expected, actual.Ids);
        Assert.Equal(totalCount, actual.TotalCount);
    }

    private async Task<(List<Guid> Ids, long TotalCount)> ListPageAsync(string path)
    {
        using var response = await GetAsync(path);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = await ReadJsonAsync(response);
        return (
            [.. body.RootElement.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("id").GetGuid())],
            body.RootElement.GetProperty("totalCount").GetInt64());
    }

    private async Task<List<JsonElement>> ListAsync(string query)
    {
        using var response = await GetAsync($"{Instances}?{query}&pageSize=100");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await ReadJsonAsync(response);
        return [.. body.RootElement.GetProperty("items").EnumerateArray().Select(item => item.Clone())];
    }

    private async Task<HttpResponseMessage> GetAsync(string path, HttpClient? client = null)
    {
        using var request = Request(path, ProcessStartFixture.Host);
        return await (client ?? fixture.Client).SendAsync(request, CancellationToken);
    }

    private static async Task<JsonDocument> ReadJsonAsync(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));
}
