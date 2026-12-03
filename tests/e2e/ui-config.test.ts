import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import config from "./playwright.ui.config.ts";

// The ui check runs the specs that need no server, see scripts/ui.sh.
test("the ui config starts no server, signs nobody in and runs the specs under ui", () => {
  assert.equal(config.webServer, undefined);
  assert.equal(config.use?.baseURL, undefined);
  const projects = config.projects ?? [];
  assert.ok(projects.length > 0);
  for (const project of projects) {
    assert.notEqual(project.name, "setup");
    assert.equal(project.dependencies, undefined);
  }
  assert.equal(path.basename(config.testDir ?? ""), "ui");
});
