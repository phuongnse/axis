import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import { formatCommands, reachedTests, resolveBase } from "./reached-tests.mjs";

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "reached-tests.mjs");
const textsPath = "src/Axis.Presentation/Texts/en.json";
const texts = (one) => JSON.stringify({ "a.one": one, "a.two": "Two" }, null, 2) + "\n";

describe("reachedTests", () => {
  let dir;
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
      { cwd: dir, stdio: "pipe", encoding: "utf8" },
    );
  const write = (name, content) => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), content);
  };

  before(() => {
    dir = mkdtempSync(path.join(tmpdir(), "reached-"));
    git("init", "-q");
    write(textsPath, texts("One"));
    write("web/src/Button.tsx", "export const Button = 1\n");
    write("web/src/Panel.tsx", "import { Button } from './Button'\nexport const Panel = Button\n");
    write("web/src/Button.test.tsx", "import { Button } from './Button'\ntest('b', () => Button)\n");
    write("web/src/Panel.test.tsx", "import { Panel } from './Panel'\ntest('p', () => Panel)\n");
    write(
      "web/src/One.test.tsx",
      "import en from '../../src/Axis.Presentation/Texts/en.json'\ntest('o', () => text('a.one'))\n",
    );
    write(
      "web/src/Two.test.tsx",
      "import en from '../../src/Axis.Presentation/Texts/en.json'\ntest('t', () => text('a.two'))\n",
    );
    write("tests/e2e/helper.ts", "export const open = () => text('a.one')\n");
    write("tests/e2e/specs/direct.spec.ts", "test('d', () => text('a.one'))\n");
    write("tests/e2e/specs/via-helper.spec.ts", "import { open } from '../helper'\ntest('v', open)\n");
    write("tests/e2e/specs/other.spec.ts", "test('o', () => text('a.two'))\n");
    write("tests/e2e/ui/x.spec.ts", "test('x', () => 1)\n");
    git("add", ".");
    git("commit", "-q", "-m", "Add fixture");
  });

  after(() => rmSync(dir, { recursive: true, force: true }));

  const reset = () => {
    git("reset", "-q", "--hard", "HEAD");
    git("clean", "-q", "-fd");
  };

  test("a changed text lists the tests and specs that take its key, also through a helper", () => {
    reset();
    write(textsPath, texts("One, reworded"));

    assert.deepEqual(reachedTests({ root: dir, base: "HEAD" }), {
      vitest: ["src/One.test.tsx"],
      playwright: ["tests/e2e/specs/direct.spec.ts", "tests/e2e/specs/via-helper.spec.ts"],
      ui: [],
    });
  });

  test("a changed component lists the tests that import it, directly and through another module", () => {
    reset();
    write("web/src/Button.tsx", "export const Button = 2\n");

    assert.deepEqual(reachedTests({ root: dir, base: "HEAD" }), {
      vitest: ["src/Button.test.tsx", "src/Panel.test.tsx"],
      playwright: [],
      ui: [],
    });
  });

  test("a new key and a removed key count as changed, and a new spec counts as changed", () => {
    reset();
    write(textsPath, JSON.stringify({ "a.one": "One", "a.three": "Three" }) + "\n");
    write("tests/e2e/ui/y.spec.ts", "import { open } from '../helper'\ntest('y', open)\n");

    assert.deepEqual(reachedTests({ root: dir, base: "HEAD" }), {
      vitest: ["src/Two.test.tsx"],
      playwright: ["tests/e2e/specs/other.spec.ts"],
      ui: ["tests/e2e/ui/y.spec.ts"],
    });
  });

  test("no change lists nothing", () => {
    reset();
    const reached = reachedTests({ root: dir, base: "HEAD" });

    assert.deepEqual(reached, { vitest: [], playwright: [], ui: [] });
    assert.equal(formatCommands(reached), "No Vitest test or Playwright spec reaches this change.");
  });

  test("the command line prints the command that runs the reached tests", () => {
    reset();
    write("web/src/Button.tsx", "export const Button = 3\n");
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("NEXKIT_")));
    const run = spawnSync("node", [script, "--base", "HEAD"], { cwd: dir, env, encoding: "utf8" });

    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /npm test --prefix web -- src\/Button\.test\.tsx src\/Panel\.test\.tsx\n/);
    assert.doesNotMatch(run.stdout, /scripts\/e2e\.sh/);
  });

  test("resolveBase prefers the flag, then NEXKIT_BASE_SHA, and finds none for an unknown ref", () => {
    const head = git("rev-parse", "HEAD").trim();

    assert.equal(resolveBase(dir, ["--base", "HEAD"], { NEXKIT_BASE_SHA: "nope" }), "HEAD");
    assert.equal(resolveBase(dir, [], { NEXKIT_BASE_SHA: head }), head);
    assert.equal(resolveBase(dir, ["--base", "missing"], {}), undefined);
  });
});
