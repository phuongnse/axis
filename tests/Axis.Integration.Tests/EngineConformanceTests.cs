using System.IO.Compression;
using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Configuration.Tests;
using Axis.Data.Engine;

namespace Axis.Integration.Tests;

/// <summary>
/// NexKit's protocol 1.3 conformance suite and Axis's policies against the real, pinned engine, see
/// <c>docs/reference/authoring-request-engine.md#axiss-policies</c> and <c>docs/reference/authoring-request-engine.md#the-calls</c>. The pinned image holds only a
/// sample of the suite, so the tests keep the release's own file, see <c>Fixtures/NexKitConformance/README.md</c>. Each case is requests in
/// order, each whole and with the exact text of the engine's answer, a refusal's included.
/// </summary>
public sealed class EngineConformanceTests(NexKitEngineFixture engine) : IDisposable
{
    private const string SuiteVersion = "7.2.0";
    private readonly HttpClient _http = new();

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public void Dispose() => _http.Dispose();

    [Fact]
    public async Task Every_conformance_case_of_the_pinned_engine_gets_its_answer_through_the_client()
    {
        var suite = ReadSuite();
        var client = new EngineClient(new EngineHttpTransport(_http, await engine.BaseAddressAsync()));

        var cases = suite["cases"]!.AsArray().Select(node => node!.AsObject()).ToList();
        Assert.NotEmpty(cases);
        var requests = cases.SelectMany(testCase => testCase["requests"]!.AsArray().Select(request => (Name: testCase["name"]!.GetValue<string>(), Request: request!.AsObject()))).ToList();
        Assert.NotEmpty(requests);
        Assert.Equal(["step", "sweep"], requests.Select(request => request.Request["call"]!.GetValue<string>()).Distinct().Order());

        var failing = new List<string>();
        for (var index = 0; index < requests.Count; index++)
        {
            var (name, request) = requests[index];
            var problem = await PlayAsync(client, request);
            if (problem is not null)
            {
                failing.Add($"{name} (request {index + 1} of the suite): {problem}");
            }
        }

        Assert.True(failing.Count == 0, $"{failing.Count} of {requests.Count} requests of {cases.Count} cases differ:\n{string.Join('\n', failing.Take(20))}");
    }

    [Fact]
    public void The_suite_is_the_one_of_the_pinned_image()
    {
        var suite = ReadSuite();

        Assert.Equal(SuiteVersion, suite["nexkit"]!.GetValue<string>());
        Assert.EndsWith($":{SuiteVersion}", NexKitEngineFixture.Image, StringComparison.Ordinal);
        Assert.Equal(1, suite["protocol"]!["major"]!.GetValue<int>());
        Assert.Equal(3, suite["protocol"]!["minor"]!.GetValue<int>());
    }

    public static TheoryData<bool, bool> Combinations => new() { { true, true }, { true, false }, { false, true }, { false, false } };

    [Theory]
    [MemberData(nameof(Combinations))]
    public async Task The_engine_accepts_a_step_with_the_policies_axis_maps_for_each_auto_accept_combination(bool applicationAllows, bool requestAsks)
    {
        var client = new EngineClient(new EngineHttpTransport(_http, await engine.BaseAddressAsync()));
        var settings = new AiSettings { Bindings = new Dictionary<string, ModelBinding>(), FixRounds = 4, RequestTokenBudget = 123_456, RequestTimeout = TimeSpan.FromMinutes(45) };
        var request = EngineClientTests.StepRequest();
        request["policies"] = EnginePolicies.Step(settings.Engine, applicationAllows, requestAsks);

        var answer = await client.StepAsync(request, CancellationToken);

        Assert.Equal(1, answer["protocol"]!.GetValue<int>());
        Assert.Equal("working", answer["state"]!["state"]!.GetValue<string>());
        // The engine read the budgets: the agent run's budget is the request's, here the whole of it.
        var budget = Assert.Single(answer["actions"]!.AsArray())!["budget"]!;
        Assert.Equal(123_456, budget["tokens"]!.GetValue<long>());
        Assert.Equal(2700, budget["seconds"]!.GetValue<long>());
    }

    [Fact]
    public async Task The_engine_accepts_a_sweep_with_the_policies_axis_maps_and_starts_one_item_at_a_time()
    {
        var client = new EngineClient(new EngineHttpTransport(_http, await engine.BaseAddressAsync()));
        var request = EngineClientTests.SweepRequest();
        request["policies"] = EnginePolicies.Sweep(AgentFairShare.StepsPerTurn);
        request["running"] = 0;
        // An awaited item starts beyond the limit, so neither item is awaited.
        foreach (var item in request["items"]!.AsArray())
        {
            item!["awaited"] = false;
        }

        var answer = await client.SweepAsync(request, CancellationToken);

        Assert.Equal(1, answer["protocol"]!.GetValue<int>());
        // One step per turn: one item starts and the other waits.
        Assert.Single(answer["starts"]!.AsArray());
        Assert.Single(answer["waits"]!.AsArray());
    }

    // The outcome of one request, or null when it is the one that the case expects.
    private static async Task<string?> PlayAsync(EngineClient client, JsonObject request)
    {
        var call = request["call"]!.GetValue<string>();
        var body = request["request"]!.AsObject();
        var expected = JsonNode.Parse(request["answer"]!.GetValue<string>())!.AsObject();
        var refused = expected.ContainsKey("error");
        var clientRefuses = HoldsNewField(body);

        try
        {
            var answer = await (call == "sweep" ? client.SweepAsync(body, CancellationToken) : client.StepAsync(body, CancellationToken));
            if (refused || clientRefuses)
            {
                return refused ? "the engine refused it, and the client gave an answer" : "the client sent a field it never sends";
            }

            return JsonNode.DeepEquals(expected, answer) ? null : $"the answer differs: {JsonAssertText(expected, answer)}";
        }
        catch (EngineCallException exception) when (refused || clientRefuses)
        {
            return exception.Call == call ? null : $"the exception names '{exception.Call}'";
        }
        catch (EngineCallException exception)
        {
            return $"the client failed: {exception.Message}";
        }
    }

    // Protocol 1.1 added `stated` in `partEnded` and `upToDate` in the result of `runAgent`. The client refuses both before it sends, because
    // the agent host never sends them, so a case that holds one passes when the client refuses it.
    private static bool HoldsNewField(JsonObject body)
    {
        if (body["event"] is not JsonObject @event)
        {
            return false;
        }

        var kind = @event["kind"]?.GetValue<string>();
        return (kind == "partEnded" && @event.ContainsKey("stated"))
            || (kind == "actionFinished" && @event["result"] is JsonObject result && result.ContainsKey("upToDate"));
    }

    private static string JsonAssertText(JsonObject expected, JsonObject actual)
    {
        try
        {
            JsonAssert.Equal(expected, actual);
            return "(equal)";
        }
        catch (Exception exception)
        {
            return exception.Message.Split('\n')[0];
        }
    }

    private static JsonObject ReadSuite()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "Fixtures", "NexKitConformance", $"nexkit-engine-conformance-{SuiteVersion}.json.gz");
        using var file = File.OpenRead(path);
        using var unzipped = new GZipStream(file, CompressionMode.Decompress);
        return JsonNode.Parse(unzipped)!.AsObject();
    }
}
