import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fillText } from "../../web/src/platform/fillText.ts";
import { signInText, signUpPageText, text, textPattern } from "./texts.ts";
import { signUpTexts } from "../../web/sign-up/texts.ts";

const english: Record<string, string> = JSON.parse(
  readFileSync(new URL("../../src/Axis.Presentation/Texts/en.json", import.meta.url), "utf8"),
);
// A text with a placeholder: "Go to {page}".
const key = "shell.record.goToList";

const baseline: Record<string, string[]> = JSON.parse(
  readFileSync(new URL("./platform-texts-baseline.json", import.meta.url), "utf8"),
);

/** The keys of a baseline that name a file which is neither a spec under `specs/` or `ui/` nor a `*.test.ts` file. */
function helpersIn(baseline: Record<string, string[]>): string[] {
  return Object.keys(baseline).filter((file) => !/^(specs|ui)\/.+\.spec\.ts$/.test(file) && !file.endsWith(".test.ts"));
}

/** The keys of a baseline that name a journey spec or a spec of a sample application under `specs/`. */
function journeysAndSamplesIn(baseline: Record<string, string[]>): string[] {
  return Object.keys(baseline).filter((file) =>
    /^specs\/(.+-journey|(approvals-|asset-|leave-request|purchase-request|service-desk).*)\.spec\.ts$/.test(file),
  );
}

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
  const missing = Object.keys(baseline).filter((file) => !existsSync(new URL(`./${file}`, import.meta.url)));
  assert.deepEqual(missing, []);
});

test("the baseline names no shared helper, only specs and *.test.ts files", () => {
  const fixture = { "keycloak.ts": ["x"], "specs/a.spec.ts": ["x"], "ui/b.spec.ts": ["x"], "dialogs.test.ts": ["x"] };
  assert.deepEqual(helpersIn(fixture), ["keycloak.ts"]);
  assert.deepEqual(helpersIn(baseline), []);
});

test("the baseline names no journey spec and no spec of a sample application", () => {
  const fixture = {
    "specs/x-journey.spec.ts": ["x"],
    "specs/service-desk.spec.ts": ["x"],
    "specs/journey-tenant.spec.ts": ["x"],
    "specs/a.spec.ts": ["x"],
  };
  assert.deepEqual(journeysAndSamplesIn(fixture), ["specs/x-journey.spec.ts", "specs/service-desk.spec.ts"]);
  assert.deepEqual(journeysAndSamplesIn(baseline), []);
});

test("signInText gives the sign-in theme's English text for a key, and throws for a key it does not have", () => {
  const messages = readFileSync(
    new URL("../../web/keycloak-theme/messages/messages_en.properties", import.meta.url),
    "utf8",
  );
  assert.equal(signInText("axisSignIn"), /^axisSignIn=(.*)$/m.exec(messages)?.[1]);
  assert.equal(signInText("axisContinueWith", { 0: "X" }), "Continue with X");
  assert.throws(() => signInText("no.such.key"), /No sign-in text has the key no\.such\.key/);
});

test("signUpPageText gives the sign-up page's English text for a key, and throws for a key it does not have", () => {
  assert.equal(signUpPageText("signUp.startFrom"), signUpTexts.en["signUp.startFrom"]);
  // @ts-expect-error The key is not a sign-up page text.
  assert.throws(() => signUpPageText("no.such.key"), /No sign-up page text has the key no\.such\.key/);
});
