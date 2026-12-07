using System.Text.Json.Nodes;
using Axis.Agent.Engine;
using Axis.Configuration.Tests;
using Axis.Data.Engine;

namespace Axis.Integration.Tests;

/// <summary>
/// The agent host's engine client against NexKit's real, pinned engine, see
/// <c>docs/reference/authoring-request-engine.md#the-calls</c>. The request and the answer shapes come from protocol 1.1.
/// </summary>
public sealed class EngineClientTests(NexKitEngineFixture engine) : IDisposable
{
    private readonly HttpClient _http = new();

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public void Dispose() => _http.Dispose();

    [Fact]
    public async Task The_four_calls_over_http_each_get_an_answer_of_the_pinned_protocol_1_3()
    {
        var client = new EngineClient(new EngineHttpTransport(_http, await engine.BaseAddressAsync()));

        var described = await client.DescribeAsync(CancellationToken);
        var stepped = await client.StepAsync(StepRequest(), CancellationToken);
        var prompted = await client.PromptAsync(PromptRequest(), CancellationToken);
        var swept = await client.SweepAsync(SweepRequest(), CancellationToken);

        // Only describe names the minor version, as {"major", "minor"}. The other answers name the major version.
        Assert.Equal(1, described["protocol"]!["major"]!.GetValue<int>());
        Assert.Equal(3, described["protocol"]!["minor"]!.GetValue<int>());
        Assert.Equal(["describe", "step", "prompt", "sweep"], described["calls"]!.AsArray().Select(call => call!.GetValue<string>()));
        Assert.Equal(1, stepped["protocol"]!.GetValue<int>());
        Assert.Equal("working", stepped["state"]!["state"]!.GetValue<string>());
        Assert.Equal("runAgent", Assert.Single(stepped["actions"]!.AsArray())!["kind"]!.GetValue<string>());
        Assert.Equal(1, prompted["protocol"]!.GetValue<int>());
        Assert.Contains("Add a dark theme", prompted["text"]!.GetValue<string>(), StringComparison.Ordinal);
        Assert.Equal(1, swept["protocol"]!.GetValue<int>());
        Assert.Equal("12", Assert.Single(swept["starts"]!.AsArray())!["item"]!.GetValue<string>());
    }

    [Fact]
    public async Task The_command_form_and_the_http_form_get_equal_answers()
    {
        var http = new EngineClient(new EngineHttpTransport(_http, await engine.BaseAddressAsync()));
        // The agent host's image holds no engine, so the command runs inside the engine's container.
        var command = new EngineClient(new EngineCommandTransport("docker", ["exec", "-i", await engine.ContainerIdAsync(), "python", "/opt/nexkit/cli/nexkit-engine"]));

        JsonAssert.Equal(await http.DescribeAsync(CancellationToken), await command.DescribeAsync(CancellationToken));
        JsonAssert.Equal(await http.StepAsync(StepRequest(), CancellationToken), await command.StepAsync(StepRequest(), CancellationToken));
    }

    [Fact]
    public async Task A_request_the_engine_refuses_is_an_error_that_names_the_call_over_both_forms()
    {
        var http = new EngineClient(new EngineHttpTransport(_http, await engine.BaseAddressAsync()));
        var command = new EngineClient(new EngineCommandTransport("docker", ["exec", "-i", await engine.ContainerIdAsync(), "python", "/opt/nexkit/cli/nexkit-engine"]));
        var refused = new JsonObject { ["state"] = null, ["event"] = new JsonObject { ["kind"] = "no-such-event" }, ["policies"] = new JsonObject() };

        foreach (var client in new[] { http, command })
        {
            var exception = await Assert.ThrowsAsync<EngineCallException>(() => client.StepAsync(refused, CancellationToken));

            Assert.Equal("step", exception.Call);
            Assert.DoesNotContain("no-such-event", exception.ToString(), StringComparison.Ordinal);
        }
    }

    // A new item that a person's request starts: the engine answers the working state and a runAgent action.
    internal static JsonObject StepRequest() => Parse("""
        {
          "state": {
            "schemaVersion": 1, "revision": 1, "item": "42", "itemKind": "change", "state": "new", "change": null, "observed": null,
            "attention": null, "hold": false,
            "waits": [{ "id": "w1.1", "for": "start", "until": null, "on": null }],
            "pending": [],
            "actors": { "plan": "engine", "change": "engine", "review": "engine" },
            "plan": null,
            "rounds": { "started": 0, "counted": 0, "conflicts": 0, "signatures": [], "findings": [], "criteria": [], "checklist": [] },
            "used": { "tokens": { "input": 0, "cached": 0, "output": 0 }, "seconds": 0, "since": null },
            "asked": [], "parts": [], "policies": {}, "recentEvents": ["d-1"]
          },
          "event": {
            "protocol": 1, "kind": "requested", "id": "d-requested-1", "item": "42", "at": "2026-11-23T15:01:11Z",
            "what": "go", "by": { "id": "octocat", "role": "decides" }, "note": "", "plan": null
          },
          "policies": {
            "planApproval": "person", "reviewAfterFailingChecks": "always", "accept": "person", "fixRounds": 2,
            "whenRoundsRunOut": "person", "conflicts": "person", "conflictRounds": 3, "splits": false
          }
        }
        """);

    private static JsonObject PromptRequest() => Parse("""
        {
          "state": null,
          "stage": "implement",
          "inputs": {
            "item": { "id": "42", "title": "Add a dark theme", "body": "Keep the current theme as the default.", "change": null, "person": false },
            "discussion": { "item": [], "change": [] },
            "notes": "",
            "plan": "## Plan\n\nAdd a dark theme.",
            "linked": { "texts": [], "chain": [], "notRead": [] },
            "evidence": {},
            "workspace": {
              "checks": [{ "name": "unit", "run": "make test", "slow": false }],
              "protected": [],
              "text": {
                "location": "working through the application's tools on request R-42",
                "reviewLocation": "The review sees the draft as it is now.",
                "candidate": "the candidate draft",
                "instructions": "(the application's style notes)",
                "saving": "Do not publish the draft. The application saves your edits.",
                "leftovers": "Leave no scratch records in the draft.",
                "summaryUse": "the draft's note",
                "checksOn": "run on this exact draft",
                "diffHeading": "Changes against",
                "pipeline": "the application's validation rules",
                "pipelineFiles": "validation rules",
                "pipelineFile": "a validation rule",
                "protectedExample": "`settings/limits`",
                "protectedKind": "setting",
                "protectedKinds": "settings",
                "personChange": "in this draft",
                "fixLocation": "working through the application's tools on",
                "earlierWork": "The draft already holds earlier edits.",
                "mergeRule": "Do not take in the published request yourself. The application does that when the round needs it.",
                "versionKind": "version",
                "baseKind": "published request",
                "mergeInto": "into the draft, without saving it",
                "lastMerged": "this draft last took it in",
                "mergeUndo": "do not discard or publish it.",
                "sideHistory": "The draft's history shows what each side changed.",
                "sideNote": "A side's note is not an answer.",
                "conflictRule": "Leave each conflicted field with one value.",
                "otherVersions": "Any later versions were saved without a fix round.",
                "workspaceName": "this draft's history",
                "locationForm": "the record and its field, such as `form Customer › field Phone`, or an empty string when it is about no record"
              }
            }
          },
          "policies": { "noChange": ["The request's records already hold what it asks for."] },
          "words": {
            "item": "request R-42",
            "itemHeading": "Request R-42",
            "itemKind": "request",
            "itemKinds": "requests",
            "change": "",
            "changeKind": "draft",
            "source": "in the app",
            "readers": "in the app",
            "approve": "*Approve*",
            "fixRound": "*Fix*",
            "commands": "the app's actions",
            "systemName": "Ledger",
            "idMark": "",
            "projectKind": "application"
          }
        }
        """);

    internal static JsonObject SweepRequest() => Parse("""
        {
          "policies": { "maxParallel": 2, "priority": ["bug"] },
          "running": 2,
          "limited": [],
          "items": [
            { "item": "11", "tags": [], "group": 0, "wave": 0, "awaited": false, "account": null },
            { "item": "12", "tags": ["bug"], "group": 1, "wave": 0, "awaited": true, "account": null }
          ]
        }
        """);

    private static JsonObject Parse(string json) => JsonNode.Parse(json)!.AsObject();
}
