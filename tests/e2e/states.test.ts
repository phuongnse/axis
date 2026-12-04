import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium, type Browser, type Page } from "@playwright/test";
import { waitForOneOf } from "./states.ts";

// Node's test runner has no timeout by default, so a call that never returns would hold the whole check.
const testTimeout = 120_000;

let browser: Browser;

before(async () => {
  browser = await chromium.launch();
});

after(async () => {
  await browser.close();
});

async function openPage(html: string): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent(html);
  return page;
}

test("waitForOneOf returns the key of a state that shows only after a delay", { timeout: testTimeout }, async () => {
  const page = await openPage(`
    <script>
      setTimeout(() => {
        const late = document.createElement("p");
        late.id = "late";
        late.textContent = "Late";
        document.body.append(late);
      }, 500);
    </script>
  `);
  try {
    const shown = await waitForOneOf({ missing: page.locator("#never"), late: page.locator("#late") });

    assert.equal(shown, "late");
  } finally {
    await page.close();
  }
});

test("waitForOneOf returns the earlier key when two states show at once", { timeout: testTimeout }, async () => {
  const page = await openPage(`<p id="first">First</p><p id="second">Second</p>`);
  try {
    const first = page.locator("#first");
    const second = page.locator("#second");

    assert.equal(await waitForOneOf({ first, second }), "first");
    assert.equal(await waitForOneOf({ second, first }), "second");
  } finally {
    await page.close();
  }
});

test("waitForOneOf fails when no state shows before its timeout", { timeout: testTimeout }, async () => {
  const page = await openPage(`<p id="present">Present</p>`);
  try {
    await assert.rejects(
      waitForOneOf({ absent: page.locator("#never") }, { timeout: 1_000 }),
      /one of absent shows/,
    );
  } finally {
    await page.close();
  }
});
