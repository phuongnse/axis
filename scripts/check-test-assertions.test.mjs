import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { findProblems, readAssertions } from "./check-test-assertions.mjs";

const script = fileURLToPath(new URL("./check-test-assertions.mjs", import.meta.url));

const problemsOf = (text) => findProblems([{ path: "tests/A/SomeTests.cs", text }]);
const problemsIn = (path, text) => findProblems([{ path, text }]);
const compoundMessage = /Assert\.(True|False) with no message over &&, \|\| or a LINQ call\. Assert the values/;
const titleMessage = /Assert\.\w+ over a problem's title\. Check the problem by its type with ProblemAssert\.HasTypeAsync/;

describe("findProblems", () => {
  test("refuses a one-line Assert.True over JsonNode.DeepEquals with its file and line", () => {
    const found = problemsOf("var x = 1;\nAssert.True(JsonNode.DeepEquals(a, b));");

    assert.equal(found.length, 1);
    assert.match(found[0], /^tests\/A\/SomeTests\.cs:2: Assert\.True over DeepEquals\. Use JsonAssert\.Equal\(expected, actual\)/);
  });

  test("refuses a multi-line Assert.True over JsonNode.DeepEquals at the line of the call", () => {
    const found = problemsOf(
      ["var x = 1;", "var y = 2;", "Assert.True(", "    JsonNode.DeepEquals(", "        a,", "        b),", '    "message");'].join("\n"),
    );

    assert.equal(found.length, 1);
    assert.match(found[0], /^tests\/A\/SomeTests\.cs:3: /);
  });

  test("refuses Assert.False over JsonElement.DeepEquals with a message", () => {
    const found = problemsOf('Assert.False(JsonElement.DeepEquals(a, b), "m");');

    assert.equal(found.length, 1);
    assert.match(found[0], /:1: Assert\.False over DeepEquals/);
  });

  test("refuses a call inside a lambda", () => {
    const found = problemsOf("Assert.All(xs, x => Assert.True(JsonNode.DeepEquals(a, x)));");

    assert.equal(found.length, 1);
  });

  test("allows DeepEquals in a string literal and in a comment", () => {
    const text = [
      'Assert.True(text == "DeepEquals");',
      "// Assert.True(JsonNode.DeepEquals(a, b));",
      "/* Assert.True(JsonNode.DeepEquals(a, b)); */",
      'var s = "Assert.True(JsonNode.DeepEquals(a, b))";',
      'Assert.True(text.Contains("JsonNode.DeepEquals(a, b)"), "m");',
    ].join("\n");

    assert.deepEqual(problemsOf(text), []);
  });

  test("allows JsonAssert.Equal and an assertion with no DeepEquals", () => {
    assert.deepEqual(problemsOf("JsonAssert.Equal(a, b);\nAssert.True(a == b);\nAssert.False(x is null, \"m\");"), []);
  });

  test("allows a DeepEquals in a message of another assertion's argument", () => {
    assert.deepEqual(problemsOf('Assert.True(ok, "see JsonNode.DeepEquals");'), []);
  });
});

describe("the compound-condition rule", () => {
  test("refuses Assert.True over && with no message, with its file and line", () => {
    const found = problemsIn("tests/Axis.Server.Tests/SomeTests.cs", "var x = 1;\nAssert.True(a && b);");

    assert.equal(found.length, 1);
    assert.match(found[0], /^tests\/Axis\.Server\.Tests\/SomeTests\.cs:2: /);
    assert.match(found[0], compoundMessage);
  });

  test("refuses Assert.True over a LINQ call with no message", () => {
    const found = problemsOf("Assert.True(xs.Any(p));");

    assert.equal(found.length, 1);
    assert.match(found[0], /:1: Assert\.True with no message/);
  });

  test("refuses Assert.False over || with no message", () => {
    const found = problemsOf("Assert.False(a || b);");

    assert.equal(found.length, 1);
    assert.match(found[0], /:1: Assert\.False with no message/);
  });

  test("refuses each name on the LINQ list, including a string Contains and a Count call", () => {
    const text = [
      'Assert.True(text.Contains("x"));',
      "Assert.True(xs.SequenceEqual(ys));",
      "Assert.True(xs.Count() == 2);",
      "Assert.True(xs.All(p));",
    ].join("\n");

    assert.equal(problemsOf(text).length, 4);
  });

  test("refuses a multi-line call at the line of the call", () => {
    const found = problemsOf(["var x = 1;", "Assert.True(", "    xs.All(p));"].join("\n"));

    assert.equal(found.length, 1);
    assert.match(found[0], /^tests\/A\/SomeTests\.cs:2: /);
  });

  test("allows the same conditions when they have a message", () => {
    const text = [
      'Assert.True(a && b, "m");',
      'Assert.True(xs.Any(p), $"{xs.Count} items.");',
      'Assert.False(a || b, "m");',
    ].join("\n");

    assert.deepEqual(problemsOf(text), []);
  });

  test("allows an xUnit call inside the condition, a plain comparison and a Count property", () => {
    const text = ["Assert.True(Assert.Single(xs).Flag);", "Assert.True(a == b);", "Assert.True(xs.Count > 0);"].join("\n");

    assert.deepEqual(problemsOf(text), []);
  });

  test("allows && and a LINQ name inside a string literal", () => {
    assert.deepEqual(problemsOf('Assert.True(text == "a && b");\nAssert.True(text == "xs.Any(p)");'), []);
  });

  test("refuses the same || condition in an integration test file, with its file and line", () => {
    const found = [
      ...problemsIn("tests/Axis.Integration.Tests/AdminTests.cs", "var x = 1;\nAssert.True(a || b);"),
      ...problemsIn("tests/Axis.Integration.Tests/SignInTests.cs", "Assert.True(a || b);"),
    ];

    assert.equal(found.length, 2);
    assert.match(found[0], /^tests\/Axis\.Integration\.Tests\/AdminTests\.cs:2: Assert\.True with no message/);
    assert.match(found[1], /^tests\/Axis\.Integration\.Tests\/SignInTests\.cs:1: Assert\.True with no message/);
  });

  test("refuses the same LINQ condition in the control plane's integration tests", () => {
    const found = problemsIn("controlplane/tests/Axis.ControlPlane.Integration.Tests/SomeTests.cs", "Assert.True(xs.Any(p));");

    assert.equal(found.length, 1);
    assert.match(found[0], /^controlplane\/tests\/Axis\.ControlPlane\.Integration\.Tests\/SomeTests\.cs:1: /);
    assert.match(found[0], /Assert\.True with no message/);
  });

  test("allows the same conditions with a message in an integration test file and in the control plane's", () => {
    assert.deepEqual(problemsIn("tests/Axis.Integration.Tests/SignInTests.cs", 'Assert.True(a || b, "m");'), []);
    assert.deepEqual(
      problemsIn("controlplane/tests/Axis.ControlPlane.Integration.Tests/SomeTests.cs", 'Assert.True(xs.Any(p), "m");'),
      [],
    );
  });

  test("refuses DeepEquals in an integration test file", () => {
    const found = problemsIn("tests/Axis.Integration.Tests/SomeTests.cs", "Assert.True(JsonNode.DeepEquals(a, b));");

    assert.equal(found.length, 1);
    assert.match(found[0], /Assert\.True over DeepEquals/);
  });
});

describe("exit codes", () => {
  const message = /Assert\.(Equal|NotEqual|True|False) over an exit code\. Use CommandAssert\.Exit\(expected, actual, output\) or AdminResult\.AssertExit\(expected\)/;

  test("refuses Assert.Equal of a literal against Exit with its file and line", () => {
    const found = problemsOf("var x = 1;\nAssert.Equal(0, result.Exit);");

    assert.equal(found.length, 1);
    assert.match(found[0], /^tests\/A\/SomeTests\.cs:2: Assert\.Equal over an exit code\./);
    assert.match(found[0], message);
  });

  test("refuses an Exit read through a call and a named constant against exitCode", () => {
    const found = problemsOf(
      "Assert.Equal(2, (await scenario.CreateAsync(id)).Exit);\nAssert.Equal(PackageBuildCommand.Built, exitCode);",
    );

    assert.deepEqual(found.map((line) => line.split(":")[1]), ["1", "2"]);
  });

  test("refuses ExitCode of a process, and an exit code on the expected side", () => {
    assert.equal(problemsOf("Assert.Equal(2, host.Process.ExitCode);").length, 1);
    assert.equal(problemsOf("Assert.Equal(result.Exit, 0);").length, 1);
  });

  test("refuses a multi-line Assert.Equal at the line of the call", () => {
    const found = problemsOf(["var x = 1;", "Assert.Equal(", "    0,", "    (await run()).Exit);"].join("\n"));

    assert.equal(found.length, 1);
    assert.match(found[0], /^tests\/A\/SomeTests\.cs:2: /);
  });

  test("refuses == and != on an exit code in Assert.True and Assert.False, with a message", () => {
    assert.equal(problemsOf("Assert.True(exitCode == 0, output.ToString());").length, 1);
    assert.equal(problemsOf("Assert.False(result.Exit != 0);").length, 1);
  });

  test("refuses an exit code inside a lambda", () => {
    assert.equal(problemsOf("Assert.All(xs, r => Assert.Equal(2, r.Exit));").length, 1);
  });

  test("allows the exit-code helpers and a count or name that is not an exit code", () => {
    const text = [
      "result.AssertExit(0);",
      "CommandAssert.Exit(0, exitCode, output);",
      "Assert.Equal(0, count);",
      "Assert.Equal(0, result.ExitTime);",
      'Assert.Equal("Exit", name);',
      "Assert.Equal(0, x); // .Exit",
      'Assert.True(text.Contains("exitCode == 0"), "m");',
    ].join("\n");

    assert.deepEqual(problemsOf(text), []);
  });

  test("allows a DeepEquals passed as an argument of Assert.Equal", () => {
    assert.deepEqual(problemsOf("Assert.Equal(a, JsonNode.DeepEquals(b, c));"), []);
  });
});

describe("problem titles", () => {
  const path = "tests/A/SomeTests.cs";
  const listed = (method) => [{ path, method, reason: "Checks the wording on purpose." }];

  test("refuses a top-level title read as a string, with its file, line and the ProblemAssert message", () => {
    const found = problemsOf(
      "var problem = await ReadAsync();\nAssert.Equal(\"x\", problem.RootElement.GetProperty(\"title\").GetString());",
    );

    assert.equal(found.length, 1);
    assert.match(found[0], /^tests\/A\/SomeTests\.cs:2: Assert\.Equal over a problem's title\./);
    assert.match(found[0], titleMessage);
  });

  test("refuses each of the six comparison methods over a title read", () => {
    const methods = ["Equal", "NotEqual", "Contains", "DoesNotContain", "StartsWith", "EndsWith"];
    const text = methods.map((method) => `Assert.${method}("x", body.RootElement.GetProperty("title").GetString());`).join("\n");

    const found = problemsOf(text);

    assert.deepEqual(found.map((line) => line.match(/Assert\.(\w+) over/)[1]), methods);
  });

  test("refuses a title read through a parsed body's index, with its ! mark", () => {
    const found = problemsOf('var body = JsonNode.Parse(text)!;\nAssert.Equal("x", body["title"]!.GetValue<string>());');

    assert.equal(found.length, 1);
    assert.match(found[0], /:2: Assert\.Equal over a problem's title/);
  });

  test("refuses .Title of a ProblemDetails, of a receiver that ends in .ProblemDetails and of a variable declared as one", () => {
    const direct = problemsOf('Assert.Equal("A", result.ProblemDetails.Title);');
    const declared = problemsOf(
      'var problem = Assert.IsAssignableFrom<ProblemDetails>(result);\nAssert.Equal("A", problem.Title);',
    );
    const answered = problemsOf('var details = ProblemAnswer.Details(ProblemTypes.UnexpectedError, "A title.");\nAssert.Equal("A title.", details.Title);');

    assert.equal(direct.length, 1);
    assert.match(declared[0], /:2: Assert\.Equal over a problem's title/);
    assert.match(answered[0], /:2: Assert\.Equal over a problem's title/);
  });

  test("refuses a multi-line comparison at the line of Assert.", () => {
    const found = problemsOf(
      ["var x = 1;", "Assert.Equal(", '    "A",', "    problem.RootElement.GetProperty(\"title\").GetString());"].join("\n"),
    );

    assert.equal(found.length, 1);
    assert.match(found[0], /^tests\/A\/SomeTests\.cs:2: /);
  });

  test("accepts a title nested in another object: a GetProperty, an index, .Values or a variable declared from one", () => {
    const text = [
      'Assert.Equal("x", record.GetProperty("values").GetProperty("title").GetString());',
      'Assert.Equal("x", record.Values["title"]!.GetValue<string>());',
      'var values = body.RootElement.GetProperty("values");',
      'Assert.Equal("x", values.GetProperty("title").GetString());',
      'Assert.Equal("x", listed.RootElement.GetProperty("items")[0].GetProperty("title").GetString());',
    ].join("\n");

    assert.deepEqual(problemsOf(text), []);
  });

  test("accepts a title held in a variable declared from GetProperty, an enumeration or an index", () => {
    const text = [
      'var output = root.GetProperty("output");',
      'Assert.Equal("x", output.GetProperty("title").GetString());',
      'var item = array.EnumerateArray().First();',
      'Assert.Equal("x", item.GetProperty("title").GetString());',
    ].join("\n");

    assert.deepEqual(problemsOf(text), []);
  });

  test("accepts a title read inside a string or a comment", () => {
    const text = [
      'Assert.Equal("problem.GetProperty(\\"title\\").GetString()", text);',
      '// Assert.Equal("x", problem.RootElement.GetProperty("title").GetString());',
      'Assert.Equal("title", text);',
    ].join("\n");

    assert.deepEqual(problemsOf(text), []);
  });

  test("accepts .Title of a page or a process, which are not problems", () => {
    const text = [
      "var page = Load();",
      "Assert.Equal(new TextReference(\"page.title\"), page.Title);",
      "Assert.Equal(new TextReference(\"order.title\"), process.Title);",
    ].join("\n");

    assert.deepEqual(problemsOf(text), []);
  });

  test("does not refuse a title read in Assert.True, which this rule leaves to the reviewer", () => {
    assert.deepEqual(problemsOf('Assert.True(problem.RootElement.GetProperty("title").GetString() == "x");'), []);
  });

  test("accepts a title comparison inside a listed wording check, and refuses it in another method of the same file", () => {
    const text = [
      "public void Wording()",
      "{",
      '    Assert.Equal("x", problem.RootElement.GetProperty("title").GetString());',
      "}",
      "public void Other()",
      "{",
      '    Assert.Equal("x", problem.RootElement.GetProperty("title").GetString());',
      "}",
    ].join("\n");

    const found = findProblems([{ path, text }], listed("Wording"));

    assert.equal(found.length, 1);
    assert.match(found[0], /^tests\/A\/SomeTests\.cs:7: /);
  });

  test("refuses a method with a listed name in another file, and reports the listed file as gone", () => {
    const text = 'public void Wording()\n{\n    Assert.Equal("x", problem.RootElement.GetProperty("title").GetString());\n}';

    const found = findProblems([{ path: "tests/B/OtherTests.cs", text }], listed("Wording"));

    assert.equal(found.length, 2);
    assert.match(found[0], /^tests\/B\/OtherTests\.cs:3: /);
    assert.equal(found[1], "tests/A/SomeTests.cs: the wording check Wording names a file that no longer exists.");
  });

  test("refuses a list entry whose file no longer exists", () => {
    const found = findProblems([{ path, text: "public void A() {}" }], [{ path: "tests/B/Gone.cs", method: "A", reason: "r" }]);

    assert.deepEqual(found, ["tests/B/Gone.cs: the wording check A names a file that no longer exists."]);
  });

  test("refuses a list entry whose method no longer exists", () => {
    const found = findProblems([{ path, text: "public void A() {}" }], [{ path, method: "Gone", reason: "r" }]);

    assert.deepEqual(found, ["tests/A/SomeTests.cs: the wording check Gone names a method that no longer exists."]);
  });

  test("refuses a list entry whose method holds no title comparison", () => {
    const text = 'public void Plain()\n{\n    Assert.Equal("x", body.RootElement.GetProperty("values").GetString());\n}';

    const found = findProblems([{ path, text }], listed("Plain"));

    assert.deepEqual(found, ["tests/A/SomeTests.cs: the wording check Plain holds no problem-title comparison. Remove it from the list."]);
  });
});

describe("readAssertions", () => {
  test("reads the method, the line and the arguments of each call", () => {
    const found = readAssertions("a();\nAssert.True(x == 1, \"m\");\nAssert.False(y);");

    assert.deepEqual(
      found.map(({ method, line, args }) => [method, line, args.length]),
      [
        ["True", 2, 2],
        ["False", 3, 1],
      ],
    );
  });

  test("splits at top-level commas only", () => {
    const [call] = readAssertions("Assert.True(f(a, b) && new[] { 1, 2 }.Any(), \"m\");");

    assert.equal(call.args.length, 2);
    assert.match(call.args[0], /f\(a, b\)/);
  });

  test("keeps a raw string with a bracket and a comma in one argument", () => {
    const [call] = readAssertions('Assert.True(x == """a), b, "c" """, "m");');

    assert.equal(call.args.length, 2);
  });

  test("keeps an interpolated string with a bracket and a comma in one argument", () => {
    const [call] = readAssertions('Assert.True(Check($"a), {Pick(x, ")")} b,"), "m");');

    assert.equal(call.args.length, 2);
  });

  test("keeps an interpolated raw string and its holes in one argument", () => {
    const [call] = readAssertions('Assert.True(x == $$"""{ "a": "),", "b": {{Pick(y, ")")}} }""", "m");');

    assert.equal(call.args.length, 2);
  });

  test("keeps a verbatim string with a doubled quote, and a char literal, in one argument", () => {
    const [call] = readAssertions('Assert.True(x == @"a"")," + c == \')\', "m");');

    assert.equal(call.args.length, 2);
  });

  test("counts the lines of a raw string before a call", () => {
    const found = readAssertions('var s = """\none\ntwo\n""";\nAssert.True(a);');

    assert.equal(found[0].line, 5);
  });

  test("skips a call in a comment", () => {
    assert.deepEqual(readAssertions("// Assert.True(a)\n/* Assert.False(b) */"), []);
  });
});

describe("the script", () => {
  test("passes on the repository", () => {
    const run = spawnSync("node", [script], { encoding: "utf8" });

    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stderr, "");
  });
});
