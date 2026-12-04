import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkedPath, refusedLines } from "./check-ant-classes.mjs";

const script = fileURLToPath(new URL("./check-ant-classes.mjs", import.meta.url));

const formItem = "const a = 1\nx.closest('.ant-form-item')";

describe("refusedLines", () => {
  test("refuses a class in a Vitest test, with its path and line number", () => {
    const found = refusedLines({ "web/src/platform/AxisForm.test.tsx": formItem });

    assert.deepEqual(found, ["web/src/platform/AxisForm.test.tsx:2: x.closest('.ant-form-item')"]);
  });

  test("refuses a selector on a class in an SPA source", () => {
    const found = refusedLines({ "web/src/platform/X.tsx": "x.querySelector('.ant-table-content')" });

    assert.deepEqual(found, ["web/src/platform/X.tsx:1: x.querySelector('.ant-table-content')"]);
  });

  test("refuses a class in a Playwright spec", () => {
    const found = refusedLines({ "tests/e2e/a.spec.ts": "\n\n  page.locator('.ant-btn')" });

    assert.deepEqual(found, ["tests/e2e/a.spec.ts:3: page.locator('.ant-btn')"]);
  });

  test("allows the same line in antd.ts", () => {
    assert.deepEqual(refusedLines({ "web/src/test/antd.ts": formItem }), []);
  });

  test("allows the icons package, a CSS variable and an Axis class", () => {
    const found = refusedLines({
      "web/src/a.tsx": "import { X } from '@ant-design/icons'",
      "web/src/b.ts": "color: var(--ant-color-text)",
      "web/src/c.ts": "'.axis-field'",
      "web/src/d.test.ts": "const iconImport = /from\\s+['\"]@ant-design\\/icons['\"]/g",
    });

    assert.deepEqual(found, []);
  });

  test("still refuses a class on a line that also names the icons package", () => {
    const found = refusedLines({ "web/src/a.tsx": "import { X } from '@ant-design/icons'; x.closest('.ant-btn')" });

    assert.equal(found.length, 1);
  });

  test("leaves the files outside its scope alone", () => {
    const found = refusedLines({
      "web/package-lock.json": "https://opencollective.com/ant-design",
      "docs/a.md": ".ant-btn",
      "web/node_modules/x/a.ts": ".ant-btn",
    });

    assert.deepEqual(found, []);
  });
});

describe("checkedPath", () => {
  test("reads the code and style files of web and every file of tests", () => {
    assert.equal(checkedPath("web/src/a.css"), true);
    assert.equal(checkedPath("web/index.html"), true);
    assert.equal(checkedPath("tests/e2e/snapshots/a.txt"), true);
    assert.equal(checkedPath("web/public/licences.json"), false);
    assert.equal(checkedPath("web/src/test/antd.ts"), false);
  });
});

describe("the repository", () => {
  test("names no Ant Design class outside antd.ts", () => {
    const run = spawnSync(process.execPath, [script], { encoding: "utf8" });

    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stderr, "");
  });
});
