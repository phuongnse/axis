import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "../test";
import type { Page } from "@playwright/test";
import { startServer } from "../activate";
import { dragTo, scrollBelowHeader } from "../design-drag";
import { pickAction, pickOption } from "../select";
import { e2eApp, purchaseRequests } from "../server-settings";
import { useSession } from "../sessions";
import {
  addMapping,
  jsonViewText,
  openFormTab,
  openProblems,
  processStepAction,
  saveResource,
  writeLabel,
} from "../studio-resources";
import { text } from "../texts";

// A second server starts in beforeAll, which takes a few seconds.
test.setTimeout(180_000);

// The journeys change the process. They run on a second server over a folder of its own, copied from the committed
// sample, so no other spec's writes reach it.
test.describe("Studio edits a process in the process editor", () => {
  test.describe.configure({ mode: "serial" });

  const file = "processes/purchase-request-approval.json";
  const folder = "/api/studio/apps/PurchaseRequests";
  let copy: string;
  let server: Awaited<ReturnType<typeof startServer>>;

  test.beforeAll(async () => {
    copy = await mkdtemp(path.join(os.tmpdir(), "axis-studio-process-editor-"));
    await cp(purchaseRequests, copy, { recursive: true });
    // The sample's only event is raised by its own process, so the wait for event journey adds one of its own about the subject entity.
    await mkdir(path.join(copy, "events"), { recursive: true });
    await writeFile(
      path.join(copy, "events", "payment-received.json"),
      JSON.stringify({
        id: "c3b7d1a4-5e2f-4a68-9d01-7b8c9e0f1a23",
        kind: "event",
        name: "PaymentReceived",
        formatVersion: 1,
        entity: "PurchaseRequest",
        fields: [{ name: "amount", type: "decimal" }],
      }),
    );
    // No sample connector declares an object or a list input, and the list journey needs one about the line items.
    const connectorFile = path.join(
      copy,
      "connectors",
      "purchasing-system.json",
    );
    const connector = JSON.parse(await readFile(connectorFile, "utf8")) as {
      operations: { name: string; input: unknown[] }[];
    };
    connector.operations
      .find((operation) => operation.name === "createPurchaseOrder")!
      .input.push({
        name: "lines",
        type: "list",
        fields: [
          { name: "description", type: "text", required: true },
          { name: "quantity", type: "integer", required: true },
        ],
      });
    await writeFile(connectorFile, JSON.stringify(connector));
    // Index 0 of ActivateOnStartup is the purchase request sample, so it stays out of this server and the live
    // release of the main E2E server is not activated again.
    server = await startServer({
      ActivateOnStartup__0: e2eApp,
      Studio__Folders__0: copy,
    });
  });

  test.afterAll(async () => {
    await server?.stop();
    if (copy) {
      await rm(copy, { recursive: true, force: true });
    }
  });

  async function processId(page: Page): Promise<string> {
    const list = await page.request.get(`${server.url}${folder}/resources`);
    const { items } = (await list.json()) as {
      items: { id: string; file: string }[];
    };
    return items.find((item) => item.file === file)!.id;
  }

  async function diagnostics(page: Page): Promise<unknown> {
    return (
      await page.request.get(`${server.url}${folder}/diagnostics`)
    ).json();
  }

  async function pick(page: Page, field: string, option: string, filter?: string) {
    await pickOption(
      page.getByTestId(`studio-field-${field}`).getByRole("combobox"),
      option,
      filter,
    );
  }

  test("an author adds a decision step, makes submit lead to it and saves without a new diagnostic", async ({
    page,
  }) => {
    await useSession(page, "author");
    const id = await processId(page);
    const before = await diagnostics(page);

    await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${id}`);
    await openFormTab(page);
    await pickAction(
      page.getByRole("combobox", { name: text("shell.studio.process.addStep"), exact: true }),
      "decision",
      page.getByTestId("studio-step-12"),
    );
    const card = page.getByTestId("studio-step-12");
    await card
      .getByRole("textbox", { name: text("shell.studio.field.process.steps.name"), exact: true })
      .fill("checkTotal");
    await card.getByRole("button", { name: text("shell.studio.process.addBranch"), exact: true }).click();
    const when = page.getByTestId("studio-field-/steps/12/branches/0/when");
    await expect(when.locator(".cm-editor")).toBeVisible();
    await when.getByRole("textbox").fill("totalAmount > 0");
    await pick(page, "/steps/12/branches/0/next", "managerApproval");
    await pick(page, "/steps/12/otherwise", "markRejected");
    await pick(page, "/steps/0/next", "checkTotal");
    await saveResource(page);
    expect(await diagnostics(page)).toEqual(before);
    const saved = JSON.parse(await readFile(path.join(copy, file), "utf8")) as {
      steps: Record<string, unknown>[];
    };
    expect(saved.steps[0].next).toBe("checkTotal");
    expect(saved.steps[12]).toEqual({
      name: "checkTotal",
      type: "decision",
      branches: [{ name: "branch1", when: "totalAmount > 0", next: "managerApproval" }],
      otherwise: "markRejected",
    });
  });

  test("an author edits the set expression of markRejected and the file changes only there", async ({
    page,
  }) => {
    await useSession(page, "author");
    const id = await processId(page);
    const before = await diagnostics(page);
    const original = await readFile(path.join(copy, file), "utf8");

    await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${id}`);
    await openFormTab(page);
    await expect(page.getByTestId("studio-step-10")).toContainText(
      "markRejected",
    );
    const status = page.getByTestId("studio-field-/steps/10/set/status");
    await expect(status.locator(".cm-editor")).toBeVisible();
    const expression = status.getByRole("textbox", {
      name: text("shell.studio.process.expression"),
      exact: true,
    });
    await expression.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("'returned'");
    await expect(expression).toHaveText("'returned'");
    await saveResource(page);
    expect(await diagnostics(page)).toEqual(before);
    const expected = JSON.parse(original) as {
      steps: { set: Record<string, string> }[];
    };
    expected.steps[10].set.status = "'returned'";
    expect(JSON.parse(await readFile(path.join(copy, file), "utf8"))).toEqual(
      expected,
    );
  });

  test("an author changes the due time and an outcome target of a task and saves only those changes", async ({
    page,
  }) => {
    await useSession(page, "author");
    const id = await processId(page);
    const before = JSON.parse(
      await readFile(path.join(copy, file), "utf8"),
    ) as {
      steps: { dueIn?: string; outcomes: { next: string }[] }[];
    };
    const beforeDiagnostics = await diagnostics(page);

    await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${id}`);
    await openFormTab(page);
    await expect(page.getByTestId("studio-step-3")).toContainText(
      "financeApproval",
    );
    await page
      .getByTestId("studio-field-/steps/3/dueIn")
      .getByRole("textbox")
      .fill("P5D");
    await pick(page, "/steps/3/outcomes/1/next", "markRejected");
    await saveResource(page);
    const expected = structuredClone(before);
    expected.steps[3].dueIn = "P5D";
    expected.steps[3].outcomes[1].next = "markRejected";
    expect(JSON.parse(await readFile(path.join(copy, file), "utf8"))).toEqual(
      expected,
    );
    expect(await diagnostics(page)).toEqual(beforeDiagnostics);
  });

  test("an author removes a step, and the diagnostic of the transition that names it opens its picker", async ({
    page,
  }) => {
    await useSession(page, "author");
    const id = await processId(page);

    await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${id}`);
    await openFormTab(page);
    const card = page.getByTestId("studio-step-4");
    const name = card.getByRole("textbox", { name: text("shell.studio.field.process.steps.name"), exact: true });
    await expect(name).toHaveValue("markApproved");
    // The release history loads in the band above the editor and moves it down, so a click during that shift can miss.
    // The journey waits for the band's release state, and clicks again only while the step is still there, so a second
    // step is never removed.
    await expect(page.getByTestId("studio-band")).toContainText(/is live|Changes not live|Not published yet/);
    const save = page.getByRole("button", { name: text("shell.studio.save"), exact: true });
    await expect(async () => {
      if ((await name.inputValue()) === "markApproved") {
        await processStepAction(page, 4, "shell.studio.delete", { timeout: 2_000 });
      }
      await expect(name).not.toHaveValue("markApproved", { timeout: 2_000 });
      await expect(save).toBeEnabled({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await saveResource(page);

    // Both transitions that name markApproved give AXC0070 for the same resource. The link's address ends in the
    // problem's path, so it picks the one at /steps/2/otherwise, however the panel lists or groups the problems.
    const panel = await openProblems(page);
    await expect(panel).toContainText("AXC0070");
    const link = panel.locator('a[href$="path=%2Fsteps%2F2%2Fotherwise"]');
    await expect(link).toBeVisible();
    await link.click();

    await expect(page).toHaveURL(/path=%2Fsteps%2F2%2Fotherwise/);
    const otherwise = page.getByTestId("studio-field-/steps/2/otherwise");
    await expect(otherwise).toBeInViewport();
    await expect(
      otherwise.getByTestId("studio-reference-unknown"),
    ).toBeVisible();
  });

  test("a step whose transition names a missing step is marked on the graph, and the transition draws no edge", async ({
    page,
  }) => {
    await useSession(page, "author");
    const id = await processId(page);
    const target = path.join(copy, file);
    const original = await readFile(target, "utf8");

    try {
      const content = JSON.parse(original) as { steps: { name: string }[] };
      const i = content.steps.findIndex((step) => step.name === "markRejected");
      await page.goto(
        `${server.url}/studio?app=PurchaseRequests&resource=${id}`,
      );
      await expect(page.getByTestId(`rf__edge-/steps/${i}/next`)).toHaveCount(
        1,
      );
      await expect(
        page.getByTestId(`studio-graph-node-${i}`),
      ).not.toHaveAttribute("data-marked");

      await page.getByRole("tab", { name: text("shell.studio.json"), exact: true }).click();
      const textarea = page.getByRole("textbox", { name: text("shell.studio.json"), exact: true });
      const draft = JSON.parse(await jsonViewText(textarea)) as {
        steps: { next?: string }[];
      };
      draft.steps[i].next = "noSuchStep";
      await textarea.fill(JSON.stringify(draft, null, 2));
      await saveResource(page);
      await page.getByRole("tab", { name: text("shell.studio.design"), exact: true }).click();
      const node = page.getByTestId(`studio-graph-node-${i}`);
      await expect(node).toHaveAttribute("data-marked", "true");
      await expect(node).toHaveAccessibleName(
        "markRejected, operation, has problems",
      );
      await expect(page.getByTestId(`rf__edge-/steps/${i}/next`)).toHaveCount(
        0,
      );
    } finally {
      await writeFile(target, original);
    }
  });

  test("an author moves an edge in the panel, removes a step by keyboard, sees the diagnostic after a save and undoes it", async ({
    page,
  }) => {
    await useSession(page, "author");
    const id = await processId(page);
    const target = path.join(copy, file);
    const original = await readFile(target, "utf8");

    try {
      // The earlier journeys changed the copy, so the steps are found by name.
      const content = JSON.parse(original) as { steps: { name: string }[] };
      const indexOf = (name: string) =>
        content.steps.findIndex((step) => step.name === name);
      const first = 0;
      const removed = indexOf("markReturned");
      expect(removed).toBeGreaterThan(0);
      await page.goto(
        `${server.url}/studio?app=PurchaseRequests&resource=${id}`,
      );

      const edge = page.getByTestId(`rf__edge-/steps/${first}/next`);
      await expect(edge).toHaveAccessibleName(/^submit to \w+, next$/);
      await page.getByTestId(`studio-graph-node-${first}`).click();
      await pick(page, `/steps/${first}/next`, "done");
      await expect(edge).toHaveAccessibleName("submit to done, next");

      const node = page.getByTestId(`studio-graph-node-${removed}`);
      await node.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId(`studio-step-${removed}`)).toContainText(
        "markReturned",
      );
      await page.keyboard.press("Delete");
      await expect(page.getByTestId("studio-process-announcement")).toHaveText(
        "Removed step markReturned.",
      );
      await expect(
        page.getByTestId(`studio-graph-node-${content.steps.length - 1}`),
      ).toHaveCount(0);

      await saveResource(page);
      await expect(await openProblems(page)).toContainText(
        "AXC0070",
      );

      await page.getByRole("tab", { name: text("shell.studio.design"), exact: true }).click();
      // The save bar is gone after a save, so Undo is the key.
      await page.keyboard.press("Control+Z");
      // The save marked steps by the saved file's numbers, so the restored node may carry another node's mark.
      await expect(
        page.getByTestId(`studio-graph-node-${removed}`),
      ).toHaveAccessibleName(/^markReturned, operation/);
    } finally {
      await writeFile(target, original);
    }
  });

  test("an author moves a step up on the Design tab, hears where it went and undoes the move", async ({
    page,
  }) => {
    await useSession(page, "author");
    const id = await processId(page);
    const target = path.join(copy, file);
    const original = await readFile(target, "utf8");

    try {
      const content = JSON.parse(original) as { steps: { name: string }[] };
      const moved = content.steps.findIndex(
        (step) => step.name === "financeCheck",
      );
      expect(moved).toBeGreaterThan(0);
      const before =
        moved === 1
          ? "Moved step financeCheck to the start."
          : `Moved step financeCheck after ${content.steps[moved - 2].name}.`;
      await page.goto(
        `${server.url}/studio?app=PurchaseRequests&resource=${id}`,
      );

      await page.getByTestId(`studio-graph-node-${moved}`).click();
      await processStepAction(page, moved, "shell.studio.process.moveUp");
      await expect(page.getByTestId("studio-process-announcement")).toHaveText(
        before,
      );
      await expect(page.getByTestId(`studio-step-${moved - 1}`)).toContainText(
        "financeCheck",
      );

      await page.getByRole("button", { name: text("shell.studio.undo"), exact: true }).click();
      await expect(
        page.getByTestId(`studio-graph-node-${moved}`),
      ).toHaveAccessibleName(/^financeCheck, /);
    } finally {
      await writeFile(target, original);
    }
  });

  test("an author downloads the graph of the process as a PNG named after it, with no policy violation", async ({
    page,
  }) => {
    await useSession(page, "author");
    const id = await processId(page);

    await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${id}`);
    await expect(page.getByTestId("studio-graph-node-0")).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: text("shell.inspector.graph.download"), exact: true }).click();
    await page.getByRole("menuitem", { name: text("shell.inspector.graph.downloadPng"), exact: true }).click();
    const saved = await download;

    // The process is named PurchaseRequestApproval.
    expect(saved.suggestedFilename()).toBe("purchase-request-approval.png");
    const bytes = await readFile((await saved.path())!);
    expect([...bytes.subarray(0, 8)]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
  });

  test("an author drags a type onto an edge, inserts another after it by keyboard and finds both wired in the saved file", async ({
    page,
  }) => {
    await useSession(page, "author");
    const id = await processId(page);
    const target = path.join(copy, file);
    const original = await readFile(target, "utf8");

    try {
      // The earlier journeys changed the copy, so the steps are found by name.
      const content = JSON.parse(original) as { steps: { name: string }[] };
      const indexOf = (name: string) =>
        content.steps.findIndex((step) => step.name === name);
      const rejected = indexOf("markRejected");
      expect(rejected).toBeGreaterThan(0);
      const announcement = page.getByTestId("studio-process-announcement");
      await page.goto(
        `${server.url}/studio?app=PurchaseRequests&resource=${id}`,
      );

      await expect(
        page.getByTestId(`rf__edge-/steps/${rejected}/next`),
      ).toHaveAccessibleName("markRejected to done, next");
      await dragTo(
        page,
        "studio-process-design",
        page.getByTestId("studio-process-palette-updateRecord"),
        page.getByTestId(`studio-process-edge-drop-/steps/${rejected}/next`),
      );
      await expect(announcement).toHaveText(
        "Added step updateRecord1 after markRejected.",
      );

      await page.getByTestId("studio-process-palette-raiseEvent").focus();
      await page.keyboard.press("Enter");
      await expect(announcement).toHaveText(
        "Added step raiseEvent1 after updateRecord1.",
      );

      await saveResource(page);
      const saved = JSON.parse(await readFile(target, "utf8")) as {
        steps: Record<string, unknown>[];
      };
      const named = (name: string) =>
        saved.steps.find((step) => step.name === name);
      expect(named("markRejected")?.next).toBe("updateRecord1");
      expect(named("updateRecord1")).toMatchObject({
        type: "operation",
        operation: "updateRecord",
        next: "raiseEvent1",
      });
      expect(named("raiseEvent1")).toMatchObject({
        type: "operation",
        operation: "raiseEvent",
        next: "done",
      });
    } finally {
      await writeFile(target, original);
    }
  });

  test("an author drags a task handle to a step, picks an outcome, undoes it and saves it after a redo", async ({
    page,
  }) => {
    await useSession(page, "author");
    const id = await processId(page);
    const target = path.join(copy, file);
    const original = await readFile(target, "utf8");

    try {
      // The earlier journeys changed the copy, so the steps and the outcome are found by name.
      const content = JSON.parse(original) as {
        steps: { name: string; outcomes?: { name: string; next: string }[] }[];
      };
      const task = content.steps.findIndex(
        (step) => step.name === "managerApproval",
      );
      const done = content.steps.findIndex((step) => step.name === "done");
      const outcome =
        content.steps[task].outcomes?.findIndex(
          (candidate) => candidate.name === "approve",
        ) ?? -1;
      expect(task).toBeGreaterThanOrEqual(0);
      expect(done).toBeGreaterThanOrEqual(0);
      expect(outcome).toBeGreaterThanOrEqual(0);
      await page.goto(
        `${server.url}/studio?app=PurchaseRequests&resource=${id}`,
      );

      const edge = page.getByTestId(
        `rf__edge-/steps/${task}/outcomes/${outcome}`,
      );
      const before = await edge.getAttribute("aria-label");
      expect(before).not.toBeNull();
      expect(before).not.toBe("managerApproval to done, approve");

      // The mouse works in viewport coordinates. A short page cannot scroll the graph under the band, so the target
      // node is brought into view as well.
      await scrollBelowHeader(page.getByTestId("studio-process-graph"));
      await page.getByTestId(`studio-graph-node-${done}`).scrollIntoViewIfNeeded();
      const handle = (await page
        .getByTestId(`studio-graph-handle-${task}`)
        .boundingBox())!;
      const node = (await page
        .getByTestId(`studio-graph-node-${done}`)
        .boundingBox())!;
      await page.mouse.move(
        handle.x + handle.width / 2,
        handle.y + handle.height / 2,
      );
      await page.mouse.down();
      await page.mouse.move(node.x + node.width / 2, node.y + node.height / 2, {
        steps: 10,
      });
      await page.mouse.up();

      await expect(
        page.getByTestId("studio-process-connect-menu"),
      ).toBeVisible();
      await page
        .getByRole("menuitem", { name: "approve", exact: true })
        .click();
      await expect(edge).toHaveAccessibleName(
        "managerApproval to done, approve",
      );
      await expect(
        page.getByTestId("studio-process-announcement"),
      ).toContainText("now goes to done");

      await page.getByRole("button", { name: text("shell.studio.undo"), exact: true }).click();
      await expect(edge).toHaveAccessibleName(before!);
      await page.getByRole("button", { name: text("shell.studio.redo"), exact: true }).click();
      await expect(edge).toHaveAccessibleName(
        "managerApproval to done, approve",
      );

      await saveResource(page);
      const saved = JSON.parse(
        await readFile(target, "utf8"),
      ) as typeof content;
      expect(saved.steps[task].outcomes?.[outcome].next).toBe("done");
    } finally {
      await writeFile(target, original);
    }
  });

  test("an author adds a timer on the Form tab without the JSON view, wires it and saves without a new diagnostic", async ({
    page,
  }) => {
    await useSession(page, "author");
    const id = await processId(page);
    const target = path.join(copy, file);
    const original = await readFile(target, "utf8");

    try {
      // The earlier journeys changed the copy, so the steps are found by name.
      const content = JSON.parse(original) as { steps: { name: string }[] };
      const added = content.steps.length;
      const rejected = content.steps.findIndex(
        (step) => step.name === "markRejected",
      );
      expect(rejected).toBeGreaterThanOrEqual(0);
      const before = await diagnostics(page);

      await page.goto(
        `${server.url}/studio?app=PurchaseRequests&resource=${id}`,
      );
      await openFormTab(page);
      await pickAction(
        page.getByRole("combobox", { name: text("shell.studio.process.addStep"), exact: true }),
        "timer",
        page.getByTestId(`studio-step-${added}`),
      );
      const card = page.getByTestId(`studio-step-${added}`);
      await card
        .getByRole("textbox", { name: text("shell.studio.field.process.steps.name"), exact: true })
        .fill("coolDown");
      await expect(
        card.getByRole("radio", { name: /^Wait/ }),
      ).toBeChecked();
      await card
        .getByRole("textbox", { name: text("shell.studio.field.process.steps.wait"), exact: true })
        .fill("PT4H");
      await pick(page, `/steps/${added}/next`, "done");
      await pick(page, `/steps/${rejected}/next`, "coolDown");
      await saveResource(page);
      expect(await diagnostics(page)).toEqual(before);
      const saved = JSON.parse(await readFile(target, "utf8")) as {
        steps: Record<string, unknown>[];
      };
      expect(
        saved.steps.find((step) => step.name === "markRejected")?.next,
      ).toBe("coolDown");
      expect(saved.steps.find((step) => step.name === "coolDown")).toEqual({
        name: "coolDown",
        type: "timer",
        wait: "PT4H",
        next: "done",
      });
    } finally {
      await writeFile(target, original);
    }
  });

  test("an author adds a timer and a wait for event with a timeout on the Form tab without the JSON view and saves without a new diagnostic", async ({
    page,
  }) => {
    await useSession(page, "author");
    const id = await processId(page);
    const target = path.join(copy, file);
    const original = await readFile(target, "utf8");

    try {
      // The earlier journeys changed the copy, so the steps are found by name.
      const content = JSON.parse(original) as { steps: { name: string }[] };
      const timer = content.steps.length;
      const wait = timer + 1;
      const rejected = content.steps.findIndex(
        (step) => step.name === "markRejected",
      );
      expect(rejected).toBeGreaterThanOrEqual(0);
      const before = await diagnostics(page);

      await page.goto(
        `${server.url}/studio?app=PurchaseRequests&resource=${id}`,
      );
      await openFormTab(page);
      await pickAction(
        page.getByRole("combobox", { name: text("shell.studio.process.addStep"), exact: true }),
        "timer",
        page.getByTestId(`studio-step-${timer}`),
      );
      const timerCard = page.getByTestId(`studio-step-${timer}`);
      await timerCard
        .getByRole("textbox", { name: text("shell.studio.field.process.steps.name"), exact: true })
        .fill("chase");
      await timerCard
        .getByRole("textbox", { name: text("shell.studio.field.process.steps.wait"), exact: true })
        .fill("PT1H");
      await pick(page, `/steps/${timer}/next`, "done");

      await pickAction(
        page.getByRole("combobox", { name: text("shell.studio.process.addStep"), exact: true }),
        "waitEvent",
        page.getByTestId(`studio-step-${wait}`),
      );
      const card = page.getByTestId(`studio-step-${wait}`);
      await card
        .getByRole("textbox", { name: text("shell.studio.field.process.steps.name"), exact: true })
        .fill("awaitPayment");
      await pick(page, `/steps/${wait}/event`, "PaymentReceived");
      await card
        .getByRole("button", { name: text("shell.studio.process.addTimeout"), exact: true })
        .click();
      await card
        .getByRole("textbox", { name: text("shell.studio.field.process.steps.timeout.after"), exact: true })
        .fill("P2D");
      await pick(page, `/steps/${wait}/timeout/next`, "chase");
      await pick(page, `/steps/${wait}/next`, "done");
      await pick(page, `/steps/${rejected}/next`, "awaitPayment");
      await saveResource(page);
      expect(await diagnostics(page)).toEqual(before);
      const saved = JSON.parse(await readFile(target, "utf8")) as {
        steps: Record<string, unknown>[];
      };
      expect(
        saved.steps.find((step) => step.name === "markRejected")?.next,
      ).toBe("awaitPayment");
      expect(saved.steps.find((step) => step.name === "awaitPayment")).toEqual({
        name: "awaitPayment",
        type: "waitEvent",
        event: "PaymentReceived",
        timeout: { after: "P2D", next: "chase" },
        next: "done",
      });
    } finally {
      await writeFile(target, original);
    }
  });

  test("an author adds a notify step on the Form tab without the JSON view, writes its texts and saves without a new diagnostic", async ({
    page,
  }) => {
    await useSession(page, "author");
    const id = await processId(page);
    const target = path.join(copy, file);
    const texts = ["en", "vi"].map((locale) =>
      path.join(copy, "texts", `${locale}.json`),
    );
    const originals = await Promise.all(
      [target, ...texts].map((name) => readFile(name, "utf8")),
    );

    // A save writes the texts files too, so the journey restores them as well.
    async function fillTexts(field: string, en: string, vi: string) {
      await writeLabel(page, field, { en, vi });
    }

    try {
      const content = JSON.parse(originals[0]) as { steps: { name: string }[] };
      const added = content.steps.length;
      const rejected = content.steps.findIndex(
        (step) => step.name === "markRejected",
      );
      expect(rejected).toBeGreaterThanOrEqual(0);
      const before = await diagnostics(page);

      await page.goto(
        `${server.url}/studio?app=PurchaseRequests&resource=${id}`,
      );
      await openFormTab(page);
      await pickAction(
        page.getByRole("combobox", { name: text("shell.studio.process.addStep"), exact: true }),
        "operation",
        page.getByTestId(`studio-step-${added}`),
      );
      const card = page.getByTestId(`studio-step-${added}`);
      await card
        .getByRole("textbox", { name: text("shell.studio.field.process.steps.name"), exact: true })
        .fill("tellRequester");
      await pick(page, `/steps/${added}/operation`, "notify");

      const to = page.getByTestId(`studio-field-/steps/${added}/to`);
      await to
        .getByRole("button", { name: text("shell.studio.process.addRecipient"), exact: true })
        .click();
      const user = page.getByTestId(`studio-field-/steps/${added}/to/0/user`);
      await expect(user.locator(".cm-editor")).toBeVisible();
      await user.getByRole("textbox").fill("requester");
      await page
        .getByTestId(`studio-field-/steps/${added}/channels`)
        .getByRole("checkbox", { name: text("shell.studio.process.channelInApp"), exact: true })
        .check();

      await fillTexts(
        `studio-field-/steps/${added}/message/subject`,
        "Request {number} was rejected",
        "Yêu cầu {number} bị từ chối",
      );
      await fillTexts(
        `studio-field-/steps/${added}/message/body`,
        "Request {number} was rejected by a manager",
        "Yêu cầu {number} bị quản lý từ chối",
      );
      const values = page.getByTestId(
        `studio-field-/steps/${added}/message/values`,
      );
      await addMapping(values);
      await values
        .getByRole("textbox", { name: text("shell.studio.process.placeholder"), exact: true })
        .fill("number");
      const value = page.getByTestId(
        `studio-field-/steps/${added}/message/values/number`,
      );
      await expect(value.locator(".cm-editor")).toBeVisible();
      await value
        .getByRole("textbox", { name: text("shell.studio.process.expression"), exact: true })
        .fill("number");

      await pick(page, `/steps/${added}/next`, "done");
      await pick(page, `/steps/${rejected}/next`, "tellRequester");
      await saveResource(page);
      expect(await diagnostics(page)).toEqual(before);
      const saved = JSON.parse(await readFile(target, "utf8")) as {
        steps: {
          name: string;
          next?: string;
          to?: unknown;
          channels?: unknown;
          message?: {
            subject: { textKey: string };
            body: { textKey: string };
            values: unknown;
          };
        }[];
      };
      expect(
        saved.steps.find((step) => step.name === "markRejected")?.next,
      ).toBe("tellRequester");
      const notify = saved.steps.find((step) => step.name === "tellRequester")!;
      expect(notify).toMatchObject({
        type: "operation",
        operation: "notify",
        to: [{ user: "requester" }],
        channels: ["inApp"],
        message: { values: { number: "number" } },
        next: "done",
      });
      expect(notify.message?.subject.textKey).not.toBe("");
      expect(notify.message?.body.textKey).not.toBe("");
    } finally {
      await Promise.all(
        [target, ...texts].map((name, index) =>
          writeFile(name, originals[index]),
        ),
      );
    }
  });

  test("an author gives a task a deadline and a notify escalation to a role without the JSON view and saves without a new diagnostic", async ({
    page,
  }) => {
    await useSession(page, "author");
    const id = await processId(page);
    const target = path.join(copy, file);
    const texts = ["en", "vi"].map((locale) =>
      path.join(copy, "texts", `${locale}.json`),
    );
    const originals = await Promise.all(
      [target, ...texts].map((name) => readFile(name, "utf8")),
    );

    // A save writes the texts files too, so the journey restores them as well.
    async function fillTexts(field: string, en: string, vi: string) {
      await writeLabel(page, field, { en, vi });
    }

    try {
      // The earlier journeys changed the copy, so the task is found by name.
      const before = JSON.parse(originals[0]) as {
        steps: Record<string, unknown>[];
      };
      const index = before.steps.findIndex(
        (step) => step.name === "financeApproval",
      );
      expect(index).toBeGreaterThanOrEqual(0);
      const beforeDiagnostics = await diagnostics(page);

      await page.goto(
        `${server.url}/studio?app=PurchaseRequests&resource=${id}`,
      );
      await openFormTab(page);
      await expect(page.getByTestId(`studio-step-${index}`)).toContainText(
        "financeApproval",
      );

      const deadline = page.getByTestId(
        `studio-field-/steps/${index}/deadline`,
      );
      const after = deadline.getByRole("textbox", {
        name: text("shell.studio.field.process.steps.deadline.after"),
        exact: true,
      });
      await deadline
        .getByRole("button", { name: text("shell.studio.process.addDeadline"), exact: true })
        .click();
      await after.fill("P5D");
      await pick(page, `/steps/${index}/deadline/next`, "markRejected");

      const row = `/steps/${index}/escalations/0`;
      await page
        .getByTestId(`studio-field-/steps/${index}/escalations`)
        .getByRole("button", { name: text("shell.studio.process.addEscalation"), exact: true })
        .click();
      const escalation = page.getByTestId(`studio-field-${row}`);
      await escalation
        .getByRole("textbox", { name: text("shell.studio.field.process.steps.escalations.after"), exact: true })
        .fill("P1D");
      await escalation
        .getByRole("switch", { name: text("shell.studio.field.process.steps.escalations.notify"), exact: true })
        .click();

      const notify = `${row}/notify`;
      await page
        .getByTestId(`studio-field-${notify}/to`)
        .getByRole("button", { name: text("shell.studio.process.addRecipient"), exact: true })
        .click();
      // The radio input of a button group is not visible, so the click goes to its label.
      await page
        .getByTestId(`studio-field-${notify}/to/0`)
        .locator("label")
        .filter({ has: page.getByRole("radio", { name: /^Role/ }) })
        .click();
      await pick(
        page,
        `${notify}/to/0/role`,
        "Finance reviewer",
        "finance-reviewer",
      );
      await page
        .getByTestId(`studio-field-${notify}/channels`)
        .getByRole("checkbox", { name: text("shell.studio.process.channelInApp"), exact: true })
        .check();
      await fillTexts(
        `studio-field-${notify}/message/subject`,
        "A request waits for finance",
        "Một yêu cầu đang chờ tài chính",
      );
      await fillTexts(
        `studio-field-${notify}/message/body`,
        "A request has waited a day for the finance review",
        "Một yêu cầu đã chờ tài chính một ngày",
      );
      await saveResource(page);
      expect(await diagnostics(page)).toEqual(beforeDiagnostics);
      const saved = JSON.parse(await readFile(target, "utf8")) as {
        steps: {
          deadline?: unknown;
          escalations?: {
            after: string;
            notify: Record<string, unknown> & {
              message: Record<string, { textKey: string }>;
            };
          }[];
        }[];
      };
      const { escalations, ...step } = saved.steps[index];
      const { deadline: savedDeadline, ...unchanged } = step;
      expect(unchanged).toEqual(before.steps[index]);
      expect(savedDeadline).toEqual({ after: "P5D", next: "markRejected" });
      expect(escalations).toHaveLength(1);
      expect(escalations![0]).toMatchObject({
        after: "P1D",
        notify: { to: [{ role: "finance-reviewer" }], channels: ["inApp"] },
      });
      expect(escalations![0].notify).not.toHaveProperty("next");
      expect(escalations![0].notify.message.subject.textKey).not.toBe("");
      expect(escalations![0].notify.message.body.textKey).not.toBe("");
    } finally {
      await Promise.all(
        [target, ...texts].map((name, i) => writeFile(name, originals[i])),
      );
    }
  });

  test("an author maps a list input from a child collection on the Form tab without the JSON view and saves without a new diagnostic", async ({
    page,
  }) => {
    await useSession(page, "author");
    const id = await processId(page);
    const target = path.join(copy, file);
    const original = await readFile(target, "utf8");

    try {
      const content = JSON.parse(original) as {
        steps: { name: string; input?: Record<string, unknown> }[];
      };
      const index = content.steps.findIndex(
        (step) => step.name === "createPurchaseOrder",
      );
      expect(index).toBeGreaterThanOrEqual(0);
      const before = await diagnostics(page);

      // The sample already maps the lines. The author starts without that mapping and adds it.
      const mapped = content.steps[index].input?.lines;
      expect(mapped).toBeDefined();
      delete content.steps[index].input?.lines;
      await writeFile(target, JSON.stringify(content, null, 2));

      await page.goto(
        `${server.url}/studio?app=PurchaseRequests&resource=${id}`,
      );
      await openFormTab(page);
      const input = page.getByTestId(`studio-field-/steps/${index}/input`);
      await addMapping(input);
      await page
        .getByTestId(`studio-field-/steps/${index}/input/`)
        .getByRole("textbox", { name: text("shell.studio.field.process.steps.input.name"), exact: true })
        .fill("lines");

      const row = page.getByTestId(`studio-field-/steps/${index}/input/lines`);
      await row
        .getByRole("radio", { name: /^List/ })
        .locator("xpath=ancestor::label")
        .click();
      await pick(
        page,
        `/steps/${index}/input/lines/from`,
        "Line items",
        "lineItems",
      );

      const nested = page.getByTestId(
        `studio-field-/steps/${index}/input/lines/fields`,
      );
      for (const name of ["description", "quantity", "unitPrice", "amount"]) {
        await addMapping(nested);
        await page
          .getByTestId(`studio-field-/steps/${index}/input/lines/fields/`)
          .getByRole("textbox", { name: text("shell.studio.field.process.steps.input.name"), exact: true })
          .fill(name);
        const field = page.getByTestId(
          `studio-field-/steps/${index}/input/lines/fields/${name}`,
        );
        await expect(field.locator(".cm-editor")).toBeVisible();
        await field
          .getByRole("textbox", { name: text("shell.studio.field.process.steps.input.value"), exact: true })
          .fill(name);
      }
      await expect(row.getByTestId("studio-json-only")).toHaveCount(0);
      await saveResource(page);
      expect(await diagnostics(page)).toEqual(before);
      const saved = JSON.parse(await readFile(target, "utf8")) as {
        steps: { input: Record<string, unknown> }[];
      };
      expect(saved.steps[index].input.lines).toEqual(mapped);
    } finally {
      await writeFile(target, original);
    }
  });
});
