import { expect, test } from "../test";
import type { APIRequest, APIRequestContext } from "@playwright/test";
import { csrfHeaders } from "../csrf";
import { expectShown, fieldLabel, fieldValue } from "../fields";
import { applicationText } from "../picker-labels";
import { expectChosen } from "../select";
import { leaveRequests } from "../server-settings";
import { sessionFile, useSession, type SampleUser } from "../sessions";

// The leave request sample runs on the same platform as the purchase request sample, with no platform
// code of its own. Each journey checks what a user sees in the browser, then sends the same request
// straight to the API, so a hidden button never stands in for the server's check.
//
// Specs run in parallel against one database, so each test looks only for the requests it creates. Every
// request gets its own title, which is its display field, so the title finds its task. The reason is
// sensitive, so it cannot be the label. requester and employee are employees. manager-2 heads
// Operations and manager heads Engineering.
const appPath = "/api/apps/LeaveRequests";
const recordsPath = `${appPath}/entities/LeaveRequest/records`;
const tasksPath = `${appPath}/tasks`;

/** A unique part for the titles of this run, so runs and parallel specs never share a title. */
function runId() {
  return `${Date.now()}-${test.info().parallelIndex}-${test.info().retry}`;
}

/** Runs `body` with an API context that holds `user`'s saved session, and disposes the context after. */
async function asUser<T>(
  apiRequest: APIRequest,
  baseURL: string | undefined,
  user: SampleUser,
  body: (request: APIRequestContext) => Promise<T>,
) {
  // The context shares no cookies with the browser or the request fixture.
  const request = await apiRequest.newContext({
    baseURL,
    storageState: sessionFile(user),
  });
  try {
    return await body(request);
  } finally {
    await request.dispose();
  }
}

/** The id of the seeded department named `name`, read from the record API of the organization module. */
async function departmentId(request: APIRequestContext, name: string) {
  const response = await request.get(
    `${appPath}/entities/organization/Department/records?pageSize=100`,
  );
  expect(response.status()).toBe(200);
  const body = (await response.json()) as {
    items: { id: string; values: { name: string } }[];
  };
  const department = body.items.find((item) => item.values.name === name);
  expect(department).toBeDefined();
  return department!.id;
}

/** Creates a draft Operations request with the given title and reason, and returns its id. */
async function createRequest(
  request: APIRequestContext,
  title: string,
  reason: string,
  {
    leaveType = "annual",
    firstDay = "2026-11-02",
    lastDay = "2026-11-04",
  }: { leaveType?: string; firstDay?: string; lastDay?: string } = {},
) {
  const response = await request.post(recordsPath, {
    data: {
      values: {
        department: await departmentId(request, "Operations"),
        title,
        leaveType,
        firstDay,
        lastDay,
        reason,
        status: "draft",
      },
    },
    headers: csrfHeaders,
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/** Starts the approval of the request `id`. */
async function start(request: APIRequestContext, id: string) {
  const response = await request.post(
    `${appPath}/processes/LeaveRequestApproval/instances`,
    { data: { subjectId: id }, headers: csrfHeaders },
  );
  expect(response.status()).toBe(201);
}

/** The id of the task for the request `id` in `user`'s task list. It waits until the worker creates it. */
async function taskId(
  apiRequest: APIRequest,
  baseURL: string | undefined,
  user: SampleUser,
  id: string,
) {
  return asUser(apiRequest, baseURL, user, async (request) => {
    let found = "";
    await expect(async () => {
      const response = await request.get(`${tasksPath}?pageSize=100`);
      expect(response.status()).toBe(200);
      const { items } = (await response.json()) as {
        items: { id: string; subject: { id: string } }[];
      };
      const task = items.find((item) => item.subject.id === id);
      expect(task).toBeDefined();
      found = task!.id;
    }).toPass({ timeout: 30_000 });
    return found;
  });
}

test("requester submits a leave request, manager-2 approves it in My tasks, and requester sees it approved with its days", async ({
  page,
  playwright,
  baseURL,
}) => {
  const title = `Zz Approve ${runId()}`;
  const reason = `Reason ${runId()}`;
  const reasonLabel = await applicationText(leaveRequests, "leaveRequest.reason");
  const statusLabel = await applicationText(leaveRequests, "leaveRequest.status");
  const id = await asUser(playwright.request, baseURL, "requester", (requester) =>
    createRequest(requester, title, reason),
  );

  await useSession(page, "requester");
  await page.goto(`/leave/leaverequestform/${id}`);
  await expect(page.getByLabel(fieldLabel(reasonLabel))).toHaveValue(reason);
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByTestId("form-started")).toBeVisible();

  await useSession(page, "manager-2");
  const row = page.getByRole("row", { name: new RegExp(title) });
  // The worker creates the task some time after the start.
  await expect(async () => {
    await page.goto("/leave/mytasks?pageSize=100");
    await expect(row).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await row.getByRole("link", { name: "Manager approval", exact: true }).click();
  await expectShown(fieldValue(page, "reason"), reason);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page).toHaveURL(/\/leave\/mytasks$/);

  await useSession(page, "requester");
  // The worker ends the process some time after the decision.
  await expect(async () => {
    await page.goto(`/leave/leaverequestform/${id}`);
    await expectChosen(page.getByRole('combobox', { name: statusLabel, exact: true }), "approved", { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await expectShown(fieldValue(page, "days"), "3");
});

test("requester submits a sick leave with a reason, manager-2 reads it on the review task, and employee cannot read it", async ({
  page,
  playwright,
  baseURL,
}) => {
  const title = `Zz Sick ${runId()}`;
  const reason = `Sick reason ${runId()}`;
  const reasonLabel = await applicationText(leaveRequests, "leaveRequest.reason");
  const id = await asUser(playwright.request, baseURL, "requester", (requester) =>
    createRequest(requester, title, reason, { leaveType: "sick" }),
  );

  await useSession(page, "requester");
  await page.goto(`/leave/leaverequestform/${id}`);
  await expect(page.getByLabel(fieldLabel(reasonLabel))).toHaveValue(reason);
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByTestId("form-started")).toBeVisible();

  await useSession(page, "manager-2");
  const row = page.getByRole("row", { name: new RegExp(title) });
  // The worker creates the task some time after the start.
  await expect(async () => {
    await page.goto("/leave/mytasks?pageSize=100");
    await expect(row).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await row.getByRole("link", { name: "Manager approval", exact: true }).click();
  await expectShown(fieldValue(page, "reason"), reason);

  // manager-2 heads Operations, so the task is manager-2's.
  const task = await taskId(playwright.request, baseURL, "manager-2", id);
  await useSession(page, "employee");

  await page.goto(`/leave/leaverequestform/${id}`);
  await expect(page.getByTestId("record-not-found")).toBeVisible();
  await expect(page.getByLabel(/Reason/i)).toHaveCount(0);

  expect((await page.request.get(`${recordsPath}/${id}`)).status()).toBe(404);
  expect((await page.request.get(`${tasksPath}/${task}`)).status()).toBe(403);
  const formState = await page.request.post(`${tasksPath}/${task}/form-state`, {
    data: { values: {}, touched: [] },
    headers: csrfHeaders,
  });
  expect(formState.status()).toBe(403);
  const tasks = await page.request.get(`${tasksPath}?pageSize=100`);
  expect(tasks.status()).toBe(200);
  const { items } = (await tasks.json()) as {
    items: { subject: { id: string } }[];
  };
  expect(items.filter((item) => item.subject.id === id)).toEqual([]);
});

test("an employee cannot open another employee's leave request, by its form or the API", async ({
  page,
  playwright,
  baseURL,
}) => {
  const id = await asUser(playwright.request, baseURL, "requester", (requester) =>
    createRequest(requester, `Zz Deny ${runId()}`, `Reason ${runId()}`),
  );
  await useSession(page, "employee");

  await page.goto(`/leave/leaverequestform/${id}`);
  await expect(page.getByTestId("record-not-found")).toBeVisible();
  await expect(page.getByLabel(/Reason/i)).toHaveCount(0);

  expect((await page.request.get(`${recordsPath}/${id}`)).status()).toBe(404);
});

test("a manager of another department gets no task for the request, and cannot complete another manager's task", async ({
  page,
  playwright,
  baseURL,
}) => {
  const id = await asUser(playwright.request, baseURL, "requester", async (requester) => {
    const created = await createRequest(requester, `Zz Scope ${runId()}`, `Reason ${runId()}`);
    await start(requester, created);
    return created;
  });
  // manager-2 heads Operations, so the task is manager-2's. It exists once the worker has created it.
  const manager2Task = await taskId(playwright.request, baseURL, "manager-2", id);
  await useSession(page, "manager");

  const tasks = await page.request.get(`${tasksPath}?pageSize=100`);
  expect(tasks.status()).toBe(200);
  const { items } = (await tasks.json()) as {
    items: { subject: { id: string } }[];
  };
  expect(items.filter((item) => item.subject.id === id)).toEqual([]);

  const completed = await page.request.post(
    `${tasksPath}/${manager2Task}/complete`,
    { data: { outcome: "approve" }, headers: csrfHeaders },
  );
  expect(completed.status()).toBe(403);
  await asUser(playwright.request, baseURL, "manager-2", async (manager2) => {
    const read = await manager2.get(`${tasksPath}/${manager2Task}`);
    expect(read.status()).toBe(200);
    expect(((await read.json()) as { state: string }).state).toBe("open");
  });
});

test("a request whose last day is before its first day cannot be submitted, and shows the start condition's message", async ({
  page,
  playwright,
  baseURL,
}) => {
  const id = await asUser(playwright.request, baseURL, "requester", (requester) =>
    createRequest(requester, `Zz Dates ${runId()}`, `Reason ${runId()}`, {
      firstDay: "2026-11-04",
      lastDay: "2026-11-02",
    }),
  );
  await useSession(page, "requester");
  const statusLabel = await applicationText(leaveRequests, "leaveRequest.status");

  await page.goto(`/leave/leaverequestform/${id}`);
  await expectChosen(page.getByRole('combobox', { name: statusLabel, exact: true }), "draft");
  const started = page.waitForResponse((response) =>
    response.url().endsWith("/processes/LeaveRequestApproval/instances"),
  );
  await page.getByRole("button", { name: "Submit", exact: true }).click();

  expect((await started).status()).toBe(400);
  await expect(page.getByTestId("form-error")).toHaveText(
    "Only a draft or returned request whose last day is not before its first day can be submitted.",
  );
  await expect(page.getByTestId("form-started")).toHaveCount(0);
});
