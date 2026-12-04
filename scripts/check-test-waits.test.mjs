import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { findTestWaits } from "./check-test-waits.mjs";

const script = fileURLToPath(new URL("./check-test-waits.mjs", import.meta.url));

const file = "tests/Axis.Integration.Tests/SomeTests.cs";

function refusedIn(line, path = file) {
  return findTestWaits([{ path, text: line }]);
}

describe("findTestWaits", () => {
  test("refuses a call to Task.Delay or Thread.Sleep, and a method group", () => {
    const lines = [
      "await Task.Delay(100);",
      "Thread.Sleep(50);",
      "wait ??= Task.Delay;",
      "System.Threading.Thread.Sleep(1);",
    ];

    for (const line of lines) {
      assert.deepEqual(refusedIn(line), [`${file}:1: ${line}`], line);
    }
  });

  test("refuses a wait in a file under controlplane/tests and a stand-in under tests", () => {
    const text = "\n\n    await Task.Delay(TimeSpan.FromSeconds(1));\n";

    assert.deepEqual(refusedIn(text, "controlplane/tests/Axis.ControlPlane.Integration.Tests/A.cs"), [
      "controlplane/tests/Axis.ControlPlane.Integration.Tests/A.cs:3: await Task.Delay(TimeSpan.FromSeconds(1));",
    ]);
    assert.equal(refusedIn("Thread.Sleep(1);", "tests/packages/TestPackage/A.cs").length, 1);
  });

  test("allows the shared helpers, files outside the test trees and files that are not .cs", () => {
    const text = "await Task.Delay(50);";

    for (const path of [
      "tests/Axis.Server.Tests/Polling.cs",
      "tests/Axis.Integration.Tests/MinioFixture.cs",
      "src/Axis.Worker/A.cs",
      "tests/Axis.Server.Tests/notes.md",
    ]) {
      assert.deepEqual(refusedIn(text, path), [], path);
    }
  });

  test("allows names that only contain Task.Delay or Thread.Sleep", () => {
    const lines = [
      "await MyTask.Delay(1);",
      "await Task.DelayUntil(deadline);",
      "class TaskDelayTests {}",
    ];

    for (const line of lines) {
      assert.deepEqual(refusedIn(line), [], line);
    }
  });
});

describe("the script", () => {
  test("passes on the repository's tests", () => {
    const result = spawnSync(process.execPath, [script], { encoding: "utf8" });

    assert.equal(result.stderr, "");
    assert.equal(result.status, 0);
  });
});
