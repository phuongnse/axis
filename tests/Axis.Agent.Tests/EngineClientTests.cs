using System.Net;
using System.Text.Json.Nodes;
using Axis.Agent.Engine;
using Axis.Configuration.Tests;
using Axis.Data.Engine;

namespace Axis.Agent.Tests;

public sealed class EngineClientTests : IDisposable
{
    private const string Marker = "marker-text-of-the-answer-body";
    private static readonly Uri _engineUrl = new("http://engine.test:8080");

    private readonly string _folder = Directory.CreateTempSubdirectory("axis-engine-tests-").FullName;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public void Dispose() => Directory.Delete(_folder, recursive: true);

    public static TheoryData<string> Calls => new() { "describe", "step", "prompt", "sweep" };

    [Theory]
    [MemberData(nameof(Calls))]
    public async Task Each_call_posts_its_request_to_its_route_and_returns_the_answer(string call)
    {
        var handler = new RecordingHandler().Answer(HttpStatusCode.OK, Answer(call));
        var client = HttpClientOf(handler);

        var answer = await Send(client, call, new JsonObject { ["item"] = "42" });

        var request = Assert.Single(handler.Requests);
        Assert.Equal(HttpMethod.Post, request.Method);
        Assert.Equal(new Uri(_engineUrl, call), request.Uri);
        var sent = JsonNode.Parse(request.Body)!.AsObject();
        Assert.Equal(1, sent["protocol"]!.GetValue<int>());
        Assert.Equal(call, sent["call"]!.GetValue<string>());
        Assert.Equal(call == "describe" ? null : "42", sent["item"]?.GetValue<string>());
        Assert.Equal(1, call == "describe" ? answer["protocol"]!["major"]!.GetValue<int>() : answer["protocol"]!.GetValue<int>());
    }

    [Theory]
    [MemberData(nameof(Calls))]
    public async Task An_http_error_status_or_a_refused_call_is_an_error_that_names_the_call_and_not_the_body(string call)
    {
        foreach (var status in new[] { HttpStatusCode.InternalServerError, HttpStatusCode.BadRequest, HttpStatusCode.NotFound })
        {
            var handler = new RecordingHandler().Answer(status, $$"""{"protocol":1,"error":"{{Marker}}"}""");

            var exception = await Assert.ThrowsAsync<EngineCallException>(() => Send(HttpClientOf(handler), call, []));

            AssertNamesTheCall(exception, call);
            Assert.Contains($"status {(int)status}", exception.Message, StringComparison.Ordinal);
        }
    }

    [Theory]
    [MemberData(nameof(Calls))]
    public async Task An_error_answer_with_a_success_status_is_an_error_that_names_the_call_and_not_the_body(string call)
    {
        var handler = new RecordingHandler().Answer(HttpStatusCode.OK, $$"""{"protocol":1,"error":"{{Marker}}"}""");

        var exception = await Assert.ThrowsAsync<EngineCallException>(() => Send(HttpClientOf(handler), call, []));

        AssertNamesTheCall(exception, call);
    }

    [Theory]
    [InlineData("""{"protocol":2,"starts":[],"waits":[],"marker":"marker-text-of-the-answer-body"}""")]
    [InlineData("""{"protocol":{"major":2,"minor":0},"engine":"9.0.0","calls":[],"marker":"marker-text-of-the-answer-body"}""")]
    public async Task An_answer_of_protocol_major_version_2_is_an_error_that_names_the_call_and_not_the_body(string body)
    {
        var handler = new RecordingHandler().Answer(HttpStatusCode.OK, body);

        var exception = await Assert.ThrowsAsync<EngineCallException>(() => Send(HttpClientOf(handler), "sweep", []));

        AssertNamesTheCall(exception, "sweep");
        Assert.Contains("protocol 2", exception.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("""{"starts":[]}""")]
    [InlineData("""{"protocol":"1","starts":[]}""")]
    [InlineData("""["marker-text-of-the-answer-body"]""")]
    [InlineData("marker-text-of-the-answer-body")]
    public async Task An_answer_without_a_protocol_version_or_not_a_json_object_is_an_error_that_names_the_call_and_not_the_body(string body)
    {
        var handler = new RecordingHandler().Answer(HttpStatusCode.OK, body);

        var exception = await Assert.ThrowsAsync<EngineCallException>(() => Send(HttpClientOf(handler), "sweep", []));

        AssertNamesTheCall(exception, "sweep");
    }

    [Fact]
    public async Task A_step_request_that_holds_stated_in_part_ended_is_refused_before_any_http_request()
    {
        var handler = new RecordingHandler();
        var request = new JsonObject { ["event"] = new JsonObject { ["kind"] = "partEnded", ["part"] = "7", ["stated"] = new JsonArray("7") } };

        var exception = await Assert.ThrowsAsync<EngineCallException>(() => HttpClientOf(handler).StepAsync(request, CancellationToken));

        AssertNamesTheCall(exception, "step");
        Assert.Contains("'stated'", exception.Message, StringComparison.Ordinal);
        Assert.Empty(handler.Requests);
    }

    [Fact]
    public async Task A_step_request_that_holds_up_to_date_in_the_result_of_run_agent_is_refused_before_any_http_request()
    {
        var handler = new RecordingHandler();
        var request = new JsonObject
        {
            ["event"] = new JsonObject { ["kind"] = "actionFinished", ["action"] = "a2.1", ["result"] = new JsonObject { ["upToDate"] = true } },
        };

        var exception = await Assert.ThrowsAsync<EngineCallException>(() => HttpClientOf(handler).StepAsync(request, CancellationToken));

        AssertNamesTheCall(exception, "step");
        Assert.Contains("'upToDate'", exception.Message, StringComparison.Ordinal);
        Assert.Empty(handler.Requests);
    }

    [Fact]
    public async Task A_step_request_that_holds_a_new_field_is_refused_before_any_process_starts()
    {
        var marked = Path.Combine(_folder, "started");
        var script = Path.Combine(_folder, "nexkit-engine");
        WriteScript(script, $"touch '{marked}'\necho '{{\"protocol\":1}}'");
        var client = new EngineClient(new EngineCommandTransport(script));
        var request = new JsonObject { ["event"] = new JsonObject { ["kind"] = "partEnded", ["stated"] = new JsonArray("7") } };

        await Assert.ThrowsAsync<EngineCallException>(() => client.StepAsync(request, CancellationToken));

        Assert.False(File.Exists(marked));
    }

    [Fact]
    public async Task A_request_that_holds_neither_new_field_goes_through_and_the_callers_object_is_not_changed()
    {
        var handler = new RecordingHandler().Answer(HttpStatusCode.OK, Answer("step"));
        var request = new JsonObject { ["event"] = new JsonObject { ["kind"] = "partEnded", ["part"] = "7" } };
        var before = request.ToJsonString();

        await HttpClientOf(handler).StepAsync(request, CancellationToken);

        Assert.Single(handler.Requests);
        Assert.Equal(before, request.ToJsonString());
    }

    [Fact]
    public async Task An_unreachable_engine_is_an_error_that_names_the_call_and_not_the_address()
    {
        var client = new EngineClient(new EngineHttpTransport(new HttpClient(new FailingHandler()), _engineUrl));

        var exception = await Assert.ThrowsAsync<EngineCallException>(() => client.DescribeAsync(CancellationToken));

        AssertNamesTheCall(exception, "describe");
        Assert.DoesNotContain("engine.test", exception.ToString(), StringComparison.Ordinal);
    }

    [Theory]
    [MemberData(nameof(Calls))]
    public async Task The_command_form_runs_the_program_with_the_call_last_and_the_request_on_standard_input(string call)
    {
        var script = Path.Combine(_folder, "nexkit-engine");
        WriteScript(script, $"""
            printf '%s\n' "$@" > '{_folder}/arguments'
            cat > '{_folder}/stdin'
            echo '{Answer(call)}'
            """);
        var client = new EngineClient(new EngineCommandTransport(script, ["leading", "arguments"]));

        var answer = await Send(client, call, new JsonObject { ["item"] = "42" });

        Assert.Equal(["leading", "arguments", call], await File.ReadAllLinesAsync(Path.Combine(_folder, "arguments"), CancellationToken));
        var sent = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(_folder, "stdin"), CancellationToken))!.AsObject();
        Assert.Equal(call, sent["call"]!.GetValue<string>());
        Assert.Equal(1, sent["protocol"]!.GetValue<int>());
        JsonAssert.Equal(JsonNode.Parse(Answer(call)), answer);
    }

    [Theory]
    [MemberData(nameof(Calls))]
    public async Task A_failing_command_is_an_error_that_names_the_call_and_not_its_output(string call)
    {
        var script = Path.Combine(_folder, "nexkit-engine");
        WriteScript(script, $"echo '{{\"protocol\":1,\"error\":\"{Marker}\"}}'\necho '{Marker}' >&2\nexit 1");

        var exception = await Assert.ThrowsAsync<EngineCallException>(() => Send(new EngineClient(new EngineCommandTransport(script)), call, []));

        AssertNamesTheCall(exception, call);
        Assert.Contains("code 1", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_command_that_cannot_start_is_an_error_that_names_the_call_and_not_the_command()
    {
        var missing = Path.Combine(_folder, "no-such-program");

        var exception = await Assert.ThrowsAsync<EngineCallException>(() => new EngineClient(new EngineCommandTransport(missing)).DescribeAsync(CancellationToken));

        AssertNamesTheCall(exception, "describe");
        Assert.DoesNotContain(_folder, exception.ToString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_command_that_answers_protocol_2_or_text_that_is_not_json_is_an_error_that_names_the_call_and_not_the_output()
    {
        foreach (var output in new[] { $"{{\"protocol\":2,\"marker\":\"{Marker}\"}}", Marker })
        {
            var script = Path.Combine(_folder, "nexkit-engine");
            WriteScript(script, $"echo '{output}'");

            var exception = await Assert.ThrowsAsync<EngineCallException>(() => new EngineClient(new EngineCommandTransport(script)).SweepAsync([], CancellationToken));

            AssertNamesTheCall(exception, "sweep");
        }
    }

    [Fact]
    public async Task A_command_that_stops_before_it_reads_the_request_is_an_error_not_a_broken_pipe()
    {
        var script = Path.Combine(_folder, "nexkit-engine");
        WriteScript(script, "exit 3");
        var request = new JsonObject { ["text"] = new string('x', 4_000_000) };

        var exception = await Assert.ThrowsAsync<EngineCallException>(() => new EngineClient(new EngineCommandTransport(script)).PromptAsync(request, CancellationToken));

        AssertNamesTheCall(exception, "prompt");
        Assert.Contains("code 3", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_cancelled_command_is_killed()
    {
        var script = Path.Combine(_folder, "nexkit-engine");
        WriteScript(script, "sleep 300");
        using var source = CancellationTokenSource.CreateLinkedTokenSource(CancellationToken);
        var call = new EngineClient(new EngineCommandTransport(script)).DescribeAsync(source.Token);

        await source.CancelAsync();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => call);
    }

    private static string Answer(string call) => call switch
    {
        "describe" => """{"calls":["describe","step","prompt","sweep"],"engine":"7.1.0","protocol":{"major":1,"minor":1}}""",
        "step" => """{"actions":[],"changed":false,"protocol":1,"state":{}}""",
        "prompt" => """{"protocol":1,"text":"the prompt"}""",
        _ => """{"protocol":1,"starts":[],"waits":[]}""",
    };

    private static EngineClient HttpClientOf(RecordingHandler handler) => new(new EngineHttpTransport(new HttpClient(handler), _engineUrl));

    private static Task<JsonObject> Send(EngineClient client, string call, JsonObject request) => call switch
    {
        "describe" => client.DescribeAsync(CancellationToken),
        "step" => client.StepAsync(request, CancellationToken),
        "prompt" => client.PromptAsync(request, CancellationToken),
        _ => client.SweepAsync(request, CancellationToken),
    };

    private static void AssertNamesTheCall(EngineCallException exception, string call)
    {
        Assert.Equal(call, exception.Call);
        Assert.Contains($"'{call}'", exception.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(Marker, exception.ToString(), StringComparison.Ordinal);
    }

    private static void WriteScript(string path, string content)
    {
        File.WriteAllText(path, "#!/bin/sh\n" + content.TrimEnd('\n') + "\n");
        if (!OperatingSystem.IsWindows())
        {
            File.SetUnixFileMode(path, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }
    }

    private sealed class FailingHandler : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            throw new HttpRequestException("No such host is known: engine.test");
    }
}
