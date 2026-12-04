import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { findRealClockDates } from "./check-test-clock.mjs";

const script = fileURLToPath(new URL("./check-test-clock.mjs", import.meta.url));

const file = "tests/Axis.Integration.Tests/SomeTests.cs";

function refusedIn(line) {
  return findRealClockDates([{ path: file, text: line }]);
}

describe("findRealClockDates", () => {
  test("refuses a year, a date or a date format taken from the real clock", () => {
    const lines = [
      "var year = DateTime.UtcNow.Year;",
      "var day = DateOnly.FromDateTime(DateTime.UtcNow);",
      'var text = DateTimeOffset.UtcNow.ToString("yyyy-MM-dd");',
      "var yesterday = DateTime.UtcNow.AddDays(-1).Date;",
      'var text = $"{DateTime.UtcNow:yyyy-MM-dd}";',
      "var year = TimeProvider.System.GetUtcNow().Year;",
      "var d = DateTime.Today;",
    ];

    for (const line of lines) {
      assert.deepEqual(refusedIn(line), [`${file}:1: ${line}`], line);
    }
  });

  test("refuses a date taken from the real clock through a time zone and a day-of-week part", () => {
    assert.equal(refusedIn("var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, zone).DateTime);").length, 1);
    assert.equal(refusedIn("var day = DateTimeOffset.Now.DayOfWeek;").length, 1);
  });

  test("reports path, line and trimmed text for a line on line 3 of a file", () => {
    const found = findRealClockDates([
      { path: "controlplane/tests/Axis.ControlPlane.Integration.Tests/A.cs", text: "\n\n    var year = DateTime.UtcNow.Year;  \n" },
    ]);

    assert.deepEqual(found, ["controlplane/tests/Axis.ControlPlane.Integration.Tests/A.cs:3: var year = DateTime.UtcNow.Year;"]);
  });

  test("allows a polling deadline, a full timestamp, a test clock and a Unix time", () => {
    const lines = [
      "var deadline = DateTime.UtcNow + budget;",
      "var deadline = DateTime.UtcNow.AddSeconds(60);",
      'var stamp = DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture);',
      'var stamp = $"{DateTime.UtcNow:O}";',
      "var date = clock.GetUtcNow().Date;",
      "var clock = new ManualClock(DateTimeOffset.UtcNow);",
      "var future = DateTimeOffset.UtcNow.AddMinutes(5).ToUnixTimeSeconds();",
    ];

    for (const line of lines) {
      assert.deepEqual(refusedIn(line), [], line);
    }
  });

  test("covers the .cs files of the *.Tests projects only", () => {
    const text = "var year = DateTime.UtcNow.Year;";
    const found = findRealClockDates([
      { path: "tests/Axis.Integration.Tests/MinioFixture.cs", text },
      { path: "controlplane/tests/Axis.ControlPlane.Integration.Tests/A.cs", text },
      { path: "samples/packages/PaymentReferences.Tests/A.cs", text },
      { path: "tests/Axis.Server.Tests/Sub/A.cs", text },
      { path: "tests/Axis.PurchasingStub/A.cs", text },
      { path: "tests/Axis.LoadData/A.cs", text },
      { path: "src/Axis.Admin/CellBackup.cs", text },
      { path: "tests/Axis.Server.Tests/notes.md", text },
    ]);

    assert.deepEqual(
      found.map((line) => line.split(":")[0]),
      [
        "tests/Axis.Integration.Tests/MinioFixture.cs",
        "controlplane/tests/Axis.ControlPlane.Integration.Tests/A.cs",
        "samples/packages/PaymentReferences.Tests/A.cs",
        "tests/Axis.Server.Tests/Sub/A.cs",
      ],
    );
  });
});

describe("the script", () => {
  test("passes on the repository's tests", () => {
    const result = spawnSync(process.execPath, [script], { encoding: "utf8" });

    assert.equal(result.stderr, "");
    assert.equal(result.status, 0);
  });
});
