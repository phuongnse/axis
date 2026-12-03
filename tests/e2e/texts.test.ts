import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fillText } from "../../web/src/platform/fillText.ts";
import { text, textPattern } from "./texts.ts";

const english: Record<string, string> = JSON.parse(
  readFileSync(new URL("../../src/Axis.Presentation/Texts/en.json", import.meta.url), "utf8"),
);
// A text with a placeholder: "Go to {page}".
const key = "shell.record.goToList";

test("text fills the placeholders as the SPA does", () => {
  assert.equal(text(key, { page: "Orders" }), fillText(english[key], { page: "Orders" }));
  assert.equal(text(key, { page: "Orders" }), "Go to Orders");
});

test("text leaves a placeholder with no value as written", () => {
  assert.equal(text(key), fillText(english[key], {}));
});

test("textPattern matches the text with an unfilled placeholder and refuses extra words", () => {
  assert.match("Go to Orders", textPattern(key));
  assert.doesNotMatch("Please go to Orders", textPattern(key));
  assert.match("Home", textPattern("shell.nav.home"));
  assert.doesNotMatch("Home page", textPattern("shell.nav.home"));
});

test("textPattern with a value matches that value only, and escapes it", () => {
  assert.match("Go to Orders", textPattern(key, { page: "Orders" }));
  assert.doesNotMatch("Go to Items", textPattern(key, { page: "Orders" }));
  assert.match("Go to a.b (1)", textPattern(key, { page: "a.b (1)" }));
  assert.doesNotMatch("Go to aXb (1)", textPattern(key, { page: "a.b (1)" }));
});

test("a key that no text has throws", () => {
  // @ts-expect-error The key is not a platform text.
  assert.throws(() => text("no.such.key"), /No platform text has the key no\.such\.key/);
  // @ts-expect-error The key is not a platform text.
  assert.throws(() => textPattern("no.such.key"), /No platform text has the key no\.such\.key/);
});

test("the baseline of platform texts names only files that exist", () => {
  const baseline: Record<string, string[]> = JSON.parse(
    readFileSync(new URL("./platform-texts-baseline.json", import.meta.url), "utf8"),
  );
  const missing = Object.keys(baseline).filter((file) => !existsSync(new URL(`./${file}`, import.meta.url)));
  assert.deepEqual(missing, []);
});
