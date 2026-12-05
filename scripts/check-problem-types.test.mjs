import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { findProblemBuilds } from "./check-problem-types.mjs";

const script = fileURLToPath(new URL("./check-problem-types.mjs", import.meta.url));

const file = "src/Axis.Server/X.cs";

function refusedIn(text, path = file, baseline = []) {
  return findProblemBuilds([{ path, text }], baseline);
}

describe("findProblemBuilds", () => {
  test("refuses a problem built by hand outside the builder", () => {
    const lines = [
      "return Results.Problem(statusCode: 404, title: \"No.\");",
      "return TypedResults.Problem(statusCode: 404);",
      "return Results.ValidationProblem(errors);",
      "return TypedResults.ValidationProblem(errors);",
      "var details = new ProblemDetails { Status = 500 };",
      "var details = new HttpValidationProblemDetails(errors);",
      "ProblemDetails = { Status = 500, Title = \"No.\" },",
    ];

    for (const line of lines) {
      const found = refusedIn(line);

      assert.equal(found[0], `${file}:1: ${line}`, line);
      assert.match(found[1], /docs\/reference\/problem-types\.md/, line);
    }
  });

  test("refuses a problem in a control plane file", () => {
    const path = "controlplane/src/Axis.ControlPlane/A.cs";

    assert.equal(refusedIn("Results.Problem(statusCode: 400);", path)[0], `${path}:1: Results.Problem(statusCode: 400);`);
  });

  test("allows the builder's own folder", () => {
    assert.deepEqual(refusedIn("Results.Problem(statusCode: 400);", "src/Axis.Hosting/Problems/ProblemAnswer.cs"), []);
  });

  test("allows a file that the baseline lists", () => {
    assert.deepEqual(refusedIn("Results.Problem(statusCode: 400);", file, [file]), []);
  });

  test("refuses a baseline entry with no hit, and one with no file", () => {
    const clean = refusedIn("ProblemAnswer.Of(ProblemTypes.NotFound, \"No.\");", file, [file]);
    const missing = findProblemBuilds([], ["src/Axis.Server/Gone.cs"]);

    assert.equal(clean.length, 1);
    assert.match(clean[0], /src\/Axis\.Server\/X\.cs builds no problem by hand or does not exist\. Remove the entry/);
    assert.equal(missing.length, 1);
    assert.match(missing[0], /src\/Axis\.Server\/Gone\.cs/);
  });

  test("allows a problem details context, the builder's answers and names that only contain a problem call", () => {
    const lines = [
      "new ProblemDetailsContext { HttpContext = httpContext }",
      "return ProblemAnswer.Of(ProblemTypes.NotFound, \"No.\");",
      "return StudioEndpoints.Problem(404, \"No.\");",
      "return MyResults.Problem(404);",
      "var details = ProblemAnswer.Details(ProblemTypes.UnexpectedError, \"No.\");",
    ];

    for (const line of lines) {
      assert.deepEqual(refusedIn(line), [], line);
    }
  });

  test("ignores files outside src and files that are not .cs", () => {
    for (const path of ["tests/Axis.Server.Tests/A.cs", "src/Axis.Server/notes.md"]) {
      assert.deepEqual(refusedIn("Results.Problem(statusCode: 400);", path), [], path);
    }
  });
});

describe("the script", () => {
  test("passes on the repository's sources", () => {
    const result = spawnSync(process.execPath, [script], { encoding: "utf8" });

    assert.equal(result.stderr, "");
    assert.equal(result.status, 0);
  });
});
