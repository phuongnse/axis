using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Tenancy.Realms;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Axis.Agent.Tests;

/// <summary>
/// The runner carries out the engine's <c>runAgent</c> action with the stage's tools and answers the result of protocol 1.1, see
/// <c>docs/reference/model-bindings.md#the-runner</c>. The actions are recorded ones of NexKit's conformance suite.
/// </summary>
public sealed class EngineRunnerTests : IDisposable
{
    private const string Key = "sk-runner-key-1234567890123";
    private const string AuthorsKey = "sk-author-test-1";
    private const string Session = "session-1";

    private static readonly Guid _applicationId = Guid.Parse("0f0c3b6e-3d1f-4d5e-9a57-6c1f4b0f2a11");
    private static readonly Guid _draftId = Guid.Parse("7d1a5c52-0c1e-4b57-8c07-9f0d9d1e5b33");

    private static readonly string[] _readTools = ["read_reference", "list_resources", "read_resource", "read_module_resource", "read_names"];

    private static readonly string[] _planTools = [.. _readTools, "list_package_files", "read_package_file", "propose_plan"];

    private static readonly string[] _reviewTools = [.. _readTools, "diff_draft"];

    private static readonly string[] _draftTools =
    [
        .. _readTools,
        "write_resource", "delete_resource", "write_layer", "check_expression", "validate_draft", "diff_draft",
        "list_package_files", "read_package_file", "write_package_file", "delete_package_file", "test_package",
    ];

    private static readonly string[] _writeTools = ["write_resource", "delete_resource", "write_layer", "write_package_file", "delete_package_file"];

    private readonly string _folder = Directory.CreateTempSubdirectory("axis-agent-runner-tests-").FullName;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public void Dispose() => Directory.Delete(_folder, recursive: true);

    [Theory]
    [InlineData("plan")]
    [InlineData("implement")]
    [InlineData("review")]
    [InlineData("fix")]
    public async Task Each_stage_is_offered_only_its_tools_and_answers_output_and_tokens(string stage)
    {
        var (scripted, expectedTools, expectedSummary) = stage switch
        {
            "plan" => (Used("propose_plan", PlanInput()), _planTools, "Purchases get a cost centre."),
            "review" => (End(Review()), _reviewTools, "The draft does what was asked."),
            _ => (End("The draft holds the change."), _draftTools, "The draft holds the change."),
        };
        var (runner, script, mcp) = Rig([scripted]);

        var result = (await runner.RunAsync(Recorded(stage), Context(mcp.Client(), _draftId), CancellationToken)).Result;

        Assert.Equal(expectedTools.Order(), script.Calls[0].Tools.Select(tool => tool.Name).Order());
        Assert.Equal(expectedSummary, (string?)Assert.IsType<JsonObject>(result["output"])["summary"]);
        var tokens = Assert.IsType<JsonObject>(result["tokens"]);
        Assert.Equal(60, (long)tokens["input"]!);
        Assert.Equal(40, (long)tokens["cached"]!);
        Assert.Equal(20, (long)tokens["output"]!);
        Assert.Equal(Session, (string?)result["session"]);
        Assert.False((bool)result["noResult"]!);
        Assert.False((bool)result["transient"]!);
        Assert.False((bool)result["timedOut"]!);
        Assert.Null(result["error"]);
        Assert.Null(result["limit"]);
        Assert.False(result.ContainsKey("upToDate"));
        Assert.Equal(stage is "implement" or "fix" ? "tip-2" : null, (string?)result["changeVersion"]);
    }

    [Fact]
    public async Task The_plan_stage_answers_the_plan_schemas_shape_and_gives_back_axiss_plan_and_title()
    {
        var (runner, _, mcp) = Rig([Used("propose_plan", PlanInput())]);

        var answer = await runner.RunAsync(Recorded("plan"), Context(mcp.Client(), null), CancellationToken);

        var output = Assert.IsType<JsonObject>(answer.Result["output"]);
        Assert.Equal("Purchases get a cost centre.", (string?)output["summary"]);
        Assert.Equal(["Add a Cost centre field to the purchase form."], output["changes"]!.AsArray().Select(change => (string?)change));
        Assert.Equal(
            ["summary", "changes", "decisions", "risks", "acceptance_criteria", "implementation_notes", "questions", "checklist", "too_large", "split", "revision", "protected", "no_change"],
            output.Select(pair => pair.Key));
        Assert.Equal(PlanShape.ChecklistItems.Count, output["checklist"]!.AsArray().Count);
        Assert.Equal(1, (int)output["checklist"]![0]!["number"]!);
        Assert.False((bool)output["too_large"]!);
        Assert.Equal("Add a cost centre", answer.Title);
        Assert.Equal("Purchases get a cost centre.", (string?)answer.Plan!["summary"]);
        Assert.Equal(8, answer.Plan.Count);
        Assert.Null(answer.Review);
        // The session's messages go back with the answer, so its step row keeps the propose_plan call and its result.
        var messages = JsonNode.Parse(answer.Messages!)!.AsArray().SelectMany(message => message!["content"]!.AsArray()).OfType<JsonObject>().ToList();
        Assert.Contains(messages, part => part["name"]?.GetValue<string>() == "propose_plan");
        Assert.Contains(messages, part => part["type"]?.GetValue<string>() == "toolResult");
    }

    [Fact]
    public async Task The_review_stage_answers_the_review_schemas_shape_and_gives_back_axiss_review()
    {
        var (runner, _, mcp) = Rig([End(Review())]);

        var answer = await runner.RunAsync(Recorded("review"), Context(mcp.Client(), _draftId), CancellationToken);

        var output = Assert.IsType<JsonObject>(answer.Result["output"]);
        Assert.Equal("approve", (string?)output["verdict"]);
        Assert.Empty(output["findings"]!.AsArray());
        Assert.Empty(output["previous_findings"]!.AsArray());
        Assert.Equal(PlanShape.ChecklistItems.Count, output["checklist"]!.AsArray().Count);
        Assert.Equal("met", (string?)output["checklist"]![0]!["answer"]);
        Assert.Equal("passed", (string?)answer.Review!["outcome"]);
        Assert.Empty(answer.Review["open"]!.AsArray());
        Assert.Null(answer.Plan);
        Assert.Null(answer.Title);
    }

    [Theory]
    [InlineData("implement", new[] { "status", "summary", "checks_run", "changes", "testing" })]
    [InlineData("fix", new[] { "status", "summary", "checks_run" })]
    public async Task A_write_stage_answers_done_with_its_text_as_the_summary_and_every_field_its_schema_requires(string stage, string[] required)
    {
        var (runner, _, mcp) = Rig([End("The draft holds the change.")]);

        var answer = await runner.RunAsync(Recorded(stage), Context(mcp.Client(), _draftId), CancellationToken);

        var output = Assert.IsType<JsonObject>(answer.Result["output"]);
        Assert.All(required, name => Assert.True(output.ContainsKey(name), name));
        Assert.Equal("done", (string?)output["status"]);
        Assert.Equal("The draft holds the change.", (string?)output["summary"]);
        Assert.Null(answer.Plan);
        Assert.Null(answer.Review);
    }

    [Fact]
    public async Task The_work_stage_names_the_request_in_its_first_write_and_uses_the_draft_it_made_afterwards()
    {
        var (runner, script, mcp) = Rig(
        [
            Used("write_resource", """{"path":"forms/a.json","content":"{}"}"""),
            Used("diff_draft", "{}"),
            End("done"),
        ]);
        var context = Context(mcp.Client(), null, findDraft: _ => Task.FromResult<Guid?>(mcp.Calls.Any(call => call.Name == "write_resource") ? _draftId : null));

        var answer = await runner.RunAsync(Recorded("implement"), context, CancellationToken);

        var result = answer.Result;
        Assert.Equal("done", (string?)result["output"]!["summary"]);
        Assert.Equal(["list_applications", "write_resource", "diff_draft", "diff_draft"], mcp.Tools());
        Assert.DoesNotContain("create_draft", mcp.Tools());
        var written = mcp.Calls.Single(call => call.Name == "write_resource");
        Assert.Equal(context.Request.Id.ToString("D"), (string?)written.Arguments!["authoringRequest"]);
        Assert.False(written.Arguments.ContainsKey("draft"));
        // The draft that the first write made is named by the tools after it, and its tip is the version.
        Assert.All(mcp.Calls.Where(call => call.Name == "diff_draft"), call => Assert.Equal(_draftId.ToString("D"), (string?)call.Arguments!["draft"]));
        Assert.Equal("tip-2", (string?)result["changeVersion"]);
        Assert.Equal(3, script.Calls.Count);
    }

    [Fact]
    public async Task A_tool_that_needs_the_draft_gets_an_error_from_the_agent_host_before_the_first_write()
    {
        var (runner, script, mcp) = Rig([Used("diff_draft", "{}"), End("done")]);

        var answer = await runner.RunAsync(Recorded("implement"), Context(mcp.Client(), null), CancellationToken);

        var reply = Assert.IsType<ModelToolResult>(Assert.Single(script.Calls[1].Messages[^1].Content));
        Assert.True(reply.IsError);
        Assert.Equal("The request has no draft yet. Write first.", reply.Content);
        Assert.Equal(["list_applications"], mcp.Tools());
        Assert.True((bool)answer.Result["noResult"]!);
    }

    [Fact]
    public async Task A_read_tool_before_the_first_write_reads_without_a_draft_and_a_work_session_that_wrote_nothing_has_no_result()
    {
        var (runner, _, mcp) = Rig([Used("read_names", "{}"), End("done")]);

        var answer = await runner.RunAsync(Recorded("implement"), Context(mcp.Client(), null), CancellationToken);

        var read = mcp.Calls.Single(call => call.Name == "read_names");
        Assert.False(read.Arguments!.ContainsKey("draft"));
        Assert.True((bool)answer.Result["noResult"]!);
        Assert.Equal(["list_applications", "read_names"], mcp.Tools());
    }

    [Fact]
    public async Task A_write_that_names_another_request_or_a_draft_never_reaches_the_server()
    {
        var (runner, script, mcp) = Rig(
        [
            new ModelAnswer(
                [
                    new ModelToolCall("other", "write_resource", ModelTestData.Json($$"""{"authoringRequest":"{{Guid.NewGuid():D}}","path":"a"}""")),
                    new ModelToolCall("draft", "write_resource", ModelTestData.Json($$"""{"draft":"{{Guid.NewGuid():D}}","path":"a"}""")),
                ],
                ModelStopReason.ToolUse,
                new ModelTokens(100, 20, 40)),
            End("done"),
        ]);

        await runner.RunAsync(Recorded("implement"), Context(mcp.Client(), null), CancellationToken);

        var replies = script.Calls[1].Messages[^1].Content.OfType<ModelToolResult>().ToList();
        Assert.All(replies, reply => Assert.True(reply.IsError, reply.Content));
        Assert.StartsWith("The tool may name only the request '", replies[0].Content, StringComparison.Ordinal);
        Assert.DoesNotContain(mcp.Calls, call => call.Name == "write_resource");
    }

    [Fact]
    public async Task A_write_tool_call_in_the_review_stage_gets_a_tool_error_and_never_reaches_the_server()
    {
        var (runner, script, mcp) = Rig([Used("write_resource", """{"path":"forms/a.json","content":"{}"}"""), End(Review())]);

        var result = (await runner.RunAsync(Recorded("review"), Context(mcp.Client(), _draftId), CancellationToken)).Result;

        var reply = Assert.IsType<ModelToolResult>(Assert.Single(script.Calls[1].Messages[^1].Content));
        Assert.True(reply.IsError);
        Assert.Equal("The tool is not offered in reviewing.", reply.Content);
        Assert.DoesNotContain(mcp.Calls, call => _writeTools.Contains(call.Name));
        Assert.Equal("approve", (string?)result["output"]!["verdict"]);
    }

    [Fact]
    public async Task A_fix_action_with_diagnose_sends_the_failed_checks_before_the_prompt_and_before_any_write()
    {
        var (runner, script, mcp) = Rig([End("The draft is fixed.")]);
        var action = Recorded("fix", diagnose: ["compile", "test"]);
        action["prompt"] = "Fix the draft now.";
        var checks = """{"compile":{"outcome":"failed","diagnostics":[{"code":"AX1","message":"broken"}]}}""";

        var result = (await runner.RunAsync(action, Context(mcp.Client(), _draftId, checks), CancellationToken)).Result;

        var first = Assert.IsType<ModelText>(Assert.Single(script.Calls[0].Messages[0].Content)).Text;
        Assert.StartsWith("Diagnose these failed checks before you change the draft:", first, StringComparison.Ordinal);
        var compile = first.IndexOf("- compile", StringComparison.Ordinal);
        var test = first.IndexOf("- test", StringComparison.Ordinal);
        var failure = first.IndexOf("Compile diagnostics", StringComparison.Ordinal);
        var prompt = first.IndexOf("Fix the draft now.", StringComparison.Ordinal);
        Assert.True(compile > 0 && test > compile && failure > test && prompt > failure, first);
        Assert.Equal("The draft is fixed.", (string?)result["output"]!["summary"]);
        Assert.DoesNotContain(mcp.Calls, call => _writeTools.Contains(call.Name));
        Assert.DoesNotContain(mcp.Calls, call => call.ModelCalls == 0 && call.Name != "list_applications");
    }

    [Fact]
    public async Task A_fix_action_without_diagnose_sends_the_prompt_alone()
    {
        var (runner, script, mcp) = Rig([End("The draft is fixed.")]);
        var action = Recorded("fix");
        action["prompt"] = "Fix the draft now.";

        await runner.RunAsync(action, Context(mcp.Client(), _draftId), CancellationToken);

        Assert.Equal("Fix the draft now.", Assert.IsType<ModelText>(Assert.Single(script.Calls[0].Messages[0].Content)).Text);
    }

    [Theory]
    [InlineData("review", "That is fine.")]
    [InlineData("review", """{"outcome":"passed","summary":"Fine.","findings":[],"criteria":[],"checklist":[],"extra":1}""")]
    [InlineData("plan", "I have a plan in mind.")]
    [InlineData("implement", "")]
    public async Task An_answer_outside_the_stages_shape_is_no_result(string stage, string text)
    {
        var (runner, _, mcp) = Rig([End(text)]);

        var result = (await runner.RunAsync(Recorded(stage), Context(mcp.Client(), _draftId), CancellationToken)).Result;

        Assert.True((bool)result["noResult"]!);
        Assert.Null(result["output"]);
        Assert.Null(result["error"]);
        Assert.Equal(20, (long)result["tokens"]!["output"]!);
    }

    [Fact]
    public async Task A_plan_session_with_only_invalid_propose_plan_calls_is_no_result()
    {
        var (runner, script, mcp) = Rig([Used("propose_plan", """{"title":"Only a title"}"""), End("I give up.")]);

        var result = (await runner.RunAsync(Recorded("plan"), Context(mcp.Client(), null), CancellationToken)).Result;

        Assert.True((bool)result["noResult"]!);
        Assert.True(Assert.IsType<ModelToolResult>(Assert.Single(script.Calls[1].Messages[^1].Content)).IsError);
    }

    [Theory]
    [InlineData("review", "write")]
    [InlineData("plan", "write")]
    [InlineData("implement", "read")]
    [InlineData("fix", "read")]
    [InlineData("split", "read")]
    public async Task An_action_whose_access_does_not_match_its_stage_is_an_error_and_calls_no_model(string stage, string access)
    {
        var (runner, script, mcp) = Rig([End("never")]);
        var action = Recorded(stage);
        action["access"] = access;

        var result = (await runner.RunAsync(action, Context(mcp.Client(), _draftId), CancellationToken)).Result;

        Assert.NotNull(result["error"]);
        Assert.False((bool)result["noResult"]!);
        Assert.Empty(script.Calls);
        Assert.Empty(mcp.Calls);
        Assert.Equal(0, (long)result["tokens"]!["input"]!);
    }

    [Theory]
    [InlineData("fix")]
    [InlineData("review")]
    public async Task A_stage_that_needs_a_draft_has_no_result_without_one(string stage)
    {
        var (runner, script, mcp) = Rig([End("never")]);

        var result = (await runner.RunAsync(Recorded(stage), Context(mcp.Client(), null), CancellationToken)).Result;

        Assert.True((bool)result["noResult"]!);
        Assert.Empty(script.Calls);
    }

    [Fact]
    public async Task A_session_with_an_answered_model_call_answers_the_bindings_model_and_one_with_no_answered_call_answers_none()
    {
        var (runner, _, mcp) = Rig([End("The draft holds the change.")]);
        var answered = await runner.RunAsync(Recorded("implement"), Context(mcp.Client(), _draftId), CancellationToken);

        var (idle, script, idleMcp) = Rig([End("never")]);
        var action = Recorded("implement");
        action["budget"] = new JsonObject { ["tokens"] = 10, ["seconds"] = null, ["modelCalls"] = null };
        var unanswered = await idle.RunAsync(action, Context(idleMcp.Client(), null), CancellationToken);

        Assert.Equal("model-1", answered.Model);
        Assert.Empty(script.Calls);
        Assert.Null(unanswered.Model);
    }

    [Fact]
    public async Task A_session_that_stopped_before_the_model_answered_answers_no_model()
    {
        await using var provider = Provider(new RecordingHandler().Answer(HttpStatusCode.ServiceUnavailable, "{}"));

        var answer = await provider.GetRequiredService<EngineRunner>().RunAsync(Recorded("plan"), Context(new FakeMcp().Client(), null), CancellationToken);

        Assert.True((bool)answer.Result["transient"]!);
        Assert.Null(answer.Model);
    }

    [Fact]
    public async Task A_session_that_would_pass_the_budgets_tokens_is_no_result_before_the_call()
    {
        var (runner, script, mcp) = Rig([End("never")]);
        var action = Recorded("implement");
        action["budget"] = new JsonObject { ["tokens"] = 10, ["seconds"] = null, ["modelCalls"] = null };

        var answer = await runner.RunAsync(action, Context(mcp.Client(), null), CancellationToken);

        Assert.True((bool)answer.Result["noResult"]!);
        Assert.True(answer.OverBudget);
        Assert.Empty(script.Calls);
    }

    [Fact]
    public async Task A_session_that_would_pass_the_requests_token_budget_is_no_result_and_over_budget_before_the_call()
    {
        var (runner, script, mcp) = Rig([End("never")]);

        var answer = await runner.RunAsync(Recorded("implement"), Context(mcp.Client(), null, tokenBudget: 10), CancellationToken);

        Assert.True((bool)answer.Result["noResult"]!);
        Assert.True(answer.OverBudget);
        Assert.Empty(script.Calls);
    }

    [Fact]
    public async Task A_session_that_uses_up_the_budgets_model_calls_is_no_result()
    {
        var (runner, script, mcp) = Rig([Used("read_names", "{}"), Used("read_names", "{}"), End("late")]);
        var action = Recorded("implement");
        action["budget"] = new JsonObject { ["tokens"] = null, ["seconds"] = null, ["modelCalls"] = 2 };

        var answer = await runner.RunAsync(action, Context(mcp.Client(), null), CancellationToken);
        var result = answer.Result;

        Assert.True((bool)result["noResult"]!);
        Assert.False(answer.OverBudget);
        Assert.Equal(2, script.Calls.Count);
        Assert.Equal(40, (long)result["tokens"]!["output"]!);
    }

    [Fact]
    public async Task Four_provider_429s_the_last_with_retry_after_answer_limit_with_that_answers_time_plus_retry_after_and_no_key()
    {
        var handler = new RecordingHandler();
        for (var attempt = 0; attempt < 3; attempt++)
        {
            handler.Answer((HttpStatusCode)429, "{}", response => response.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.Zero));
        }

        handler.Answer((HttpStatusCode)429, "{}", response => response.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(120)));
        await using var provider = Provider(handler);
        var runner = provider.GetRequiredService<EngineRunner>();

        var before = DateTimeOffset.UtcNow;
        var result = (await runner.RunAsync(Recorded("plan"), Context(new FakeMcp().Client(), null), CancellationToken)).Result;
        var after = DateTimeOffset.UtcNow;

        Assert.Equal(4, handler.Requests.Count);
        var limit = Assert.IsType<JsonObject>(result["limit"]);
        var reset = DateTimeOffset.Parse((string)limit["reset"]!, System.Globalization.CultureInfo.InvariantCulture);
        Assert.InRange(reset, before.AddSeconds(120), after.AddSeconds(121));
        Assert.Null(result["error"]);
        Assert.False((bool)result["transient"]!);
        Assert.False((bool)result["noResult"]!);
        Assert.DoesNotContain(Key, result.ToJsonString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_rate_limit_with_no_retry_after_resets_a_minute_after_the_answer()
    {
        var handler = new RecordingHandler();
        for (var attempt = 0; attempt < 3; attempt++)
        {
            handler.Answer((HttpStatusCode)429, "{}", response => response.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.Zero));
        }

        handler.Answer((HttpStatusCode)429);
        await using var provider = Provider(handler);

        var before = DateTimeOffset.UtcNow;
        var result = (await provider.GetRequiredService<EngineRunner>().RunAsync(Recorded("plan"), Context(new FakeMcp().Client(), null), CancellationToken)).Result;
        var after = DateTimeOffset.UtcNow;

        var reset = DateTimeOffset.Parse((string)result["limit"]!["reset"]!, System.Globalization.CultureInfo.InvariantCulture);
        Assert.InRange(reset, before.AddSeconds(60), after.AddSeconds(61));
    }

    [Fact]
    public async Task A_provider_server_error_is_transient_and_holds_no_key()
    {
        await using var provider = Provider(new RecordingHandler().Answer(HttpStatusCode.ServiceUnavailable, "{}"));

        var result = (await provider.GetRequiredService<EngineRunner>().RunAsync(Recorded("plan"), Context(new FakeMcp().Client(), null), CancellationToken)).Result;

        Assert.True((bool)result["transient"]!);
        Assert.Null(result["limit"]);
        Assert.DoesNotContain(Key, result.ToJsonString(), StringComparison.Ordinal);
    }

    // A binding with no KeyFile has no author's key to refuse, so its 401 or 403 is the runner's error, see docs/reference/model-bindings.md#the-runner.
    [Theory]
    [InlineData(HttpStatusCode.Unauthorized)]
    [InlineData(HttpStatusCode.Forbidden)]
    public async Task Any_other_provider_failure_is_an_error(HttpStatusCode status)
    {
        await using var provider = Provider(new RecordingHandler().Answer(status, "{}"));

        var result = (await provider.GetRequiredService<EngineRunner>().RunAsync(Recorded("plan"), Context(new FakeMcp().Client(), null), CancellationToken)).Result;

        Assert.Contains(((int)status).ToString(System.Globalization.CultureInfo.InvariantCulture), (string)result["error"]!, StringComparison.Ordinal);
        Assert.False((bool)result["transient"]!);
        Assert.DoesNotContain(Key, result.ToJsonString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_session_that_outlasts_the_budgets_seconds_is_timed_out()
    {
        await using var provider = Provider(new HangingHandler());
        var action = Recorded("plan");
        action["budget"] = new JsonObject { ["tokens"] = null, ["seconds"] = 1, ["modelCalls"] = null };

        var result = (await provider.GetRequiredService<EngineRunner>().RunAsync(action, Context(new FakeMcp().Client(), null), CancellationToken)).Result;

        Assert.True((bool)result["timedOut"]!);
        Assert.False((bool)result["transient"]!);
        Assert.True((long)result["seconds"]! >= 1);
    }

    [Fact]
    public async Task A_caller_that_cancels_gets_the_cancellation_and_no_answer()
    {
        await using var provider = Provider(new HangingHandler());
        using var cancel = CancellationTokenSource.CreateLinkedTokenSource(CancellationToken);
        cancel.CancelAfter(TimeSpan.FromMilliseconds(200));

        await Assert.ThrowsAnyAsync<OperationCanceledException>(
            () => provider.GetRequiredService<EngineRunner>().RunAsync(Recorded("plan"), Context(new FakeMcp().Client(), null), cancel.Token));
    }

    [Fact]
    public async Task An_mcp_server_that_does_not_answer_as_expected_is_transient()
    {
        var (runner, _, _) = Rig([End("never")]);
        var broken = new AuthorMcpClient(new HttpClient(new FixedHandler(HttpStatusCode.BadGateway)), "a.example.test", _ => Task.FromResult("t"));

        var result = (await runner.RunAsync(Recorded("plan"), Context(broken, null), CancellationToken)).Result;

        Assert.True((bool)result["transient"]!);
    }

    private const string EndTurnAnswer = """{"content":[{"type":"text","text":"__TEXT__"}],"stop_reason":"end_turn","usage":{"input_tokens":3,"output_tokens":4}}""";

    // The model's text is JSON, so it goes into the provider's answer escaped.
    private static string ProviderAnswer(string text) =>
        EndTurnAnswer.Replace("__TEXT__", JsonEncodedText.Encode(text).ToString(), StringComparison.Ordinal);

    [Theory]
    [InlineData("plan")]
    [InlineData("review")]
    public async Task On_a_binding_with_a_key_file_every_model_call_carries_the_authors_key_only_to_the_connections_host(string stage)
    {
        var handler = new RecordingHandler().Answer(HttpStatusCode.OK, ProviderAnswer(stage == "review" ? Review() : "No change is needed."));
        var authorKeys = new FakeAuthorKeys(new AuthorKey(ModelBindingKind.Anthropic, "http://author.example", AuthorsKey));
        await using var provider = Provider(handler, keyed: true, authorKeys);
        var mcp = new FakeMcp();

        var answer = await provider.GetRequiredService<EngineRunner>().RunAsync(Recorded(stage), Context(mcp.Client(), stage == "review" ? _draftId : null), CancellationToken);

        var call = Assert.Single(handler.Requests);
        Assert.Equal("author.example", call.Uri.Host);
        Assert.Equal(AuthorsKey, call.Headers["x-api-key"]);
        Assert.DoesNotContain(Key, call.Body + string.Concat(call.Headers.Values), StringComparison.Ordinal);
        Assert.Equal(("tenant", "author-1", ModelBindingKind.Anthropic), Assert.Single(authorKeys.Reads));
        // The key is in no MCP request and in no part of the runner's answer.
        Assert.NotEmpty(mcp.Seen);
        Assert.All(mcp.Seen, seen => Assert.DoesNotContain(AuthorsKey, seen, StringComparison.Ordinal));
        var everything = answer.Result.ToJsonString() + answer.Messages + answer.Plan?.ToJsonString() + answer.Review?.ToJsonString();
        Assert.DoesNotContain(AuthorsKey, everything, StringComparison.Ordinal);
        Assert.DoesNotContain(Key, everything, StringComparison.Ordinal);
        if (stage == "review")
        {
            Assert.Equal("passed", (string?)answer.Review!["outcome"]);
        }
    }

    [Theory]
    [InlineData("plan", HttpStatusCode.Unauthorized)]
    [InlineData("plan", HttpStatusCode.Forbidden)]
    [InlineData("review", HttpStatusCode.Unauthorized)]
    [InlineData("review", HttpStatusCode.Forbidden)]
    public async Task On_a_binding_with_a_key_file_a_provider_that_refuses_the_authors_key_stops_the_session_keyRefused(string stage, HttpStatusCode status)
    {
        var handler = new RecordingHandler().Answer(status, "{}");
        var authorKeys = new FakeAuthorKeys(new AuthorKey(ModelBindingKind.Anthropic, "http://author.example", AuthorsKey));
        await using var provider = Provider(handler, keyed: true, authorKeys);

        var stopped = await Assert.ThrowsAsync<AuthoringKeyStoppedException>(
            () => provider.GetRequiredService<EngineRunner>().RunAsync(Recorded(stage), Context(new FakeMcp().Client(), _draftId), CancellationToken));

        Assert.Equal("keyRefused", stopped.Outcome);
        // No retry and no other key: one call, to the author's host.
        var call = Assert.Single(handler.Requests);
        Assert.Equal("author.example", call.Uri.Host);
        Assert.DoesNotContain(AuthorsKey, stopped.ToString(), StringComparison.Ordinal);
        Assert.DoesNotContain(Key, stopped.ToString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_connection_with_no_endpoint_calls_the_providers_own_api_and_one_with_no_key_sends_none()
    {
        var handler = new RecordingHandler().Answer(HttpStatusCode.OK, ProviderAnswer("No change is needed."));
        var authorKeys = new FakeAuthorKeys(new AuthorKey(ModelBindingKind.OpenAiCompatible, null, null));
        await using var provider = Provider(handler, keyed: true, authorKeys);

        await provider.GetRequiredService<EngineRunner>().RunAsync(Recorded("plan"), Context(new FakeMcp().Client(), null), CancellationToken);

        var call = Assert.Single(handler.Requests);
        Assert.Equal("https://api.openai.com/v1/chat/completions", call.Uri.ToString());
        Assert.False(call.Headers.ContainsKey("Authorization"));
        Assert.False(call.Headers.ContainsKey("x-api-key"));
    }

    [Theory]
    [InlineData("plan", true, true)]
    [InlineData("review", true, true)]
    [InlineData("implement", true, true)]
    [InlineData("fix", true, true)]
    [InlineData("plan", false, true)]
    [InlineData("plan", true, false)]
    public async Task On_a_binding_with_a_key_file_an_author_with_no_usable_key_stops_the_session_noKey_and_no_other_key_is_sent(string stage, bool hasReader, bool hasAuthor)
    {
        var handler = new RecordingHandler();
        var authorKeys = hasReader ? new FakeAuthorKeys(null) : null;
        await using var provider = Provider(handler, keyed: true, authorKeys);

        var stopped = await Assert.ThrowsAsync<AuthoringKeyStoppedException>(
            () => provider.GetRequiredService<EngineRunner>().RunAsync(Recorded(stage), Context(new FakeMcp().Client(), _draftId, author: hasAuthor ? "author-1" : null), CancellationToken));

        Assert.Equal("noKey", stopped.Outcome);
        Assert.DoesNotContain(Key, stopped.ToString(), StringComparison.Ordinal);
        Assert.Empty(handler.Requests);
    }

    [Fact]
    public async Task A_binding_with_no_key_file_never_reads_the_authors_key_and_sends_no_key()
    {
        var handler = new RecordingHandler().Answer(HttpStatusCode.OK, ProviderAnswer("No change is needed."));
        var authorKeys = new FakeAuthorKeys(new AuthorKey(ModelBindingKind.Anthropic, "http://author.example", AuthorsKey));
        await using var provider = Provider(handler, keyed: false, authorKeys);

        await provider.GetRequiredService<EngineRunner>().RunAsync(Recorded("plan"), Context(new FakeMcp().Client(), null), CancellationToken);

        var call = Assert.Single(handler.Requests);
        Assert.Equal("models.example", call.Uri.Host);
        Assert.False(call.Headers.ContainsKey("x-api-key"));
        Assert.Empty(authorKeys.Reads);
    }

    // The fixture's actions hold no prompt, so the stage's own first message is sent.
    [Fact]
    public async Task An_action_without_a_prompt_sends_the_stages_own_first_message()
    {
        var (runner, script, mcp) = Rig([End(Review())]);

        await runner.RunAsync(Recorded("review"), Context(mcp.Client(), _draftId), CancellationToken);

        Assert.StartsWith("The request:\nAdd a review", Assert.IsType<ModelText>(Assert.Single(script.Calls[0].Messages[0].Content)).Text, StringComparison.Ordinal);
    }

    private static JsonObject Recorded(string stage, string[]? diagnose = null)
    {
        var (access, schema) = stage switch
        {
            "plan" => ("read", "plan"),
            "review" => ("read", "review"),
            _ => ("write", stage),
        };
        var action = new JsonObject
        {
            ["access"] = access,
            ["agent"] = null,
            ["budget"] = new JsonObject { ["seconds"] = null, ["tokens"] = null },
            ["by"] = "person",
            ["changeVersion"] = null,
            ["effort"] = null,
            ["id"] = "a2.1",
            ["inputs"] = new JsonArray("item", "discussion", "notes", "plan", "linked", "evidence", "workspace"),
            ["kind"] = "runAgent",
            ["model"] = null,
            ["next"] = null,
            ["result"] = $"results/{schema}.schema.json",
            ["resume"] = false,
            ["session"] = Session,
            ["stage"] = stage,
        };
        if (diagnose is not null)
        {
            action["diagnose"] = new JsonArray([.. diagnose.Select(check => (JsonNode)JsonValue.Create(check)!)]);
        }

        return action;
    }

    private static ModelAnswer End(string text) => new([new ModelText(text)], ModelStopReason.EndTurn, new ModelTokens(100, 20, 40));

    private static ModelAnswer Used(string tool, string input) => new([new ModelToolCall("call-1", tool, ModelTestData.Json(input))], ModelStopReason.ToolUse, new ModelTokens(100, 20, 40));

    private static ModelAnswer Used(string tool, JsonObject input) => Used(tool, input.ToJsonString());

    private static JsonObject PlanInput() => new()
    {
        ["application"] = "PurchaseRequests",
        ["title"] = "Add a cost centre",
        ["plan"] = new JsonObject
        {
            ["summary"] = "Purchases get a cost centre.",
            ["changes"] = new JsonArray("Add a Cost centre field to the purchase form."),
            ["checklist"] = new JsonArray([.. PlanShape.ChecklistItems.Select(item => (JsonNode)new JsonObject { ["item"] = item, ["how"] = "It does." })]),
        },
    };

    private static string Review() => new JsonObject
    {
        ["outcome"] = "passed",
        ["summary"] = "The draft does what was asked.",
        ["findings"] = new JsonArray(),
        ["criteria"] = new JsonArray(),
        ["checklist"] = new JsonArray([.. PlanShape.ChecklistItems.Select(item => (JsonNode)new JsonObject { ["item"] = item, ["outcome"] = "met", ["note"] = null })]),
    }.ToJsonString();

    private static AuthoringStepContext Context(AuthorMcpClient mcp, Guid? draft, string? checks = null, long tokenBudget = long.MaxValue, string? author = "author-1", Func<CancellationToken, Task<Guid?>>? findDraft = null)
    {
        var request = new AuthoringRequestToWork(
            Guid.NewGuid(), "working", DateTimeOffset.UtcNow, _applicationId, "Add a review", "{\"checks\":[]}", null, [], draft, checks, 0, null, Author: author);
        return new AuthoringStepContext("tenant", request, (_, _) => Task.CompletedTask, _ => Task.FromResult("token"), (_, _) => Task.CompletedTask, findDraft ?? (_ => Task.FromResult<Guid?>(null)), mcp, tokenBudget);
    }

    // A runner on a scripted model that answers in order, and the fake MCP server it works with.
    private (EngineRunner Runner, ScriptedModelAdapter Script, FakeMcp Mcp) Rig(IEnumerable<ModelAnswer> answers)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddAxisAgent(Configuration(), new TestEnvironment());
        var script = new ScriptedModelAdapter(answers);
        services.AddSingleton(script);
        var provider = services.BuildServiceProvider();
        var fake = new FakeMcp(() => script.Calls.Count);
        return (provider.GetRequiredService<EngineRunner>(), script, fake);
    }

    // The binding has no KeyFile unless keyed, so it needs no key: that is the setup of every test that does not concern the author's key.
    private ServiceProvider Provider(HttpMessageHandler models, bool keyed = false, IAuthorKeys? authorKeys = null)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddAxisAgent(Configuration(keyed), new TestEnvironment());
        if (authorKeys is not null)
        {
            services.AddSingleton(authorKeys);
        }

        services.AddHttpClient(ModelAdapters.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => models);
        return services.BuildServiceProvider();
    }

    private IConfiguration Configuration(bool keyed = false)
    {
        var values = new Dictionary<string, string?>
        {
            ["Ai:Bindings:main:Kind"] = "anthropic",
            ["Ai:Bindings:main:Endpoint"] = "http://models.example",
            ["Ai:Bindings:main:Model"] = "model-1",
            ["Ai:DefaultBinding"] = "main",
            ["Tenants:a:Hosts:0"] = "a.example.test",
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=unused",
        };
        if (keyed)
        {
            var keyFile = Path.Combine(_folder, "key");
            File.WriteAllText(keyFile, Key + "\n");
            values["Ai:Bindings:main:KeyFile"] = keyFile;
        }

        return new ConfigurationBuilder().AddInMemoryCollection(values).Build();
    }

    private sealed class FakeAuthorKeys(AuthorKey? answer) : IAuthorKeys
    {
        public List<(string TenantId, string UserId, ModelBindingKind Preferred)> Reads { get; } = [];

        public Task<AuthorKey?> ReadAsync(string tenantId, string userId, ModelBindingKind preferred, CancellationToken cancellationToken)
        {
            Reads.Add((tenantId, userId, preferred));
            return Task.FromResult(answer);
        }
    }

    // The fake MCP server never leaves memory. It answers by JSON-RPC method and records each tool call with the number of model calls made before it.
    private sealed class FakeMcp(Func<int>? modelCalls = null) : HttpMessageHandler
    {
        public List<ToolCall> Calls { get; } = [];

        /// <summary>The headers and the body of every request, as text.</summary>
        public List<string> Seen { get; } = [];

        public AuthorMcpClient Client() => new(new HttpClient(this), "a.example.test", _ => Task.FromResult("token"));

        public IEnumerable<string> Tools() => Calls.Select(call => call.Name);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var text = await request.Content!.ReadAsStringAsync(cancellationToken);
            Seen.Add(request.Headers.ToString() + text);
            var message = JsonNode.Parse(text)!;
            var method = message["method"]!.GetValue<string>();
            if (method == "notifications/initialized")
            {
                return new HttpResponseMessage(HttpStatusCode.Accepted);
            }

            var result = method switch
            {
                "initialize" => new JsonObject { ["protocolVersion"] = McpProtocol.Version, ["capabilities"] = new JsonObject { ["tools"] = new JsonObject() } },
                "tools/list" => new JsonObject
                {
                    ["tools"] = new JsonArray([.. _planTools.Concat(_draftTools).Append("run_scenarios").Distinct()
                        .Select(name => (JsonNode)new JsonObject { ["name"] = name, ["description"] = name, ["inputSchema"] = new JsonObject() })]),
                },
                _ => Call(message["params"]!),
            };
            var response = new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(
                    new JsonObject { ["jsonrpc"] = "2.0", ["id"] = message["id"]!.DeepClone(), ["result"] = result }.ToJsonString(),
                    Encoding.UTF8,
                    MediaTypeHeaderValue.Parse("application/json")),
            };
            if (method == "initialize")
            {
                response.Headers.Add("Mcp-Session-Id", "session-1");
            }

            return response;
        }

        private JsonObject Call(JsonNode parameters)
        {
            var name = parameters["name"]!.GetValue<string>();
            var arguments = parameters["arguments"] as JsonObject;
            Calls.Add(new ToolCall(name, arguments, modelCalls?.Invoke() ?? 0));
            JsonNode structured = name switch
            {
                "list_applications" => new JsonObject { ["items"] = new JsonArray(new JsonObject { ["id"] = _applicationId.ToString(), ["name"] = "PurchaseRequests" }) },
                "diff_draft" => new JsonObject { ["start"] = "tip-1", ["tip"] = "tip-2", ["resources"] = new JsonArray(), ["cursor"] = null },
                _ => new JsonObject(),
            };
            return new JsonObject
            {
                ["content"] = new JsonArray(new JsonObject { ["type"] = "text", ["text"] = "answer" }),
                ["structuredContent"] = structured,
                ["isError"] = false,
            };
        }
    }

    private sealed record ToolCall(string Name, JsonObject? Arguments, int ModelCalls);

    private sealed class FixedHandler(HttpStatusCode status) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(new HttpResponseMessage(status));
    }

    private sealed class HangingHandler : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            await new TaskCompletionSource().Task.WaitAsync(cancellationToken);
            throw new InvalidOperationException("Unreachable.");
        }
    }
}
