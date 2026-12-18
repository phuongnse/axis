import type { Page } from "@playwright/test";
import { expect, test } from "../test";
import { csrfHeaders } from "../csrf";
import { waitForDialog } from "../dialogs";
import { fieldLabel } from "../fields";
import { logInAtKeycloak } from "../keycloak";
import { useSession } from "../sessions";
import { text } from "../texts";

// The leave requests sample, which no journey of the auditor touches. The dev realm gives the user the id `auditor`.
const leaveRequestsId = "6613186d-8c6f-4e98-b911-6acc1104a5a2";
const auditorId = "auditor";

test("an administrator opens Users from the app switcher and finds a user by email", async ({
  page,
}) => {
  await useSession(page, "administrator");
  await page.goto("/");

  await page
    .getByRole("banner")
    .getByRole("button", { name: text("shell.appSwitcher.label"), exact: true })
    .click();
  await page
    .getByRole("menuitem", {
      name: text("shell.appSwitcher.users"),
      exact: true,
    })
    .click();

  await expect(page).toHaveURL(/\/users$/);
  const main = page.getByRole("main");
  // The name cell also holds Updated and Updated by when the table folds them under the row, so find the row by email.
  const administratorRow = main
    .getByRole("row")
    .filter({ hasText: "administrator@axis.local" });
  await expect(administratorRow).toHaveCount(1);
  await expect(administratorRow).toContainText(text("shell.person.you"));
  await expect(
    main.getByRole("cell", { name: "auditor@axis.local", exact: true }),
  ).toBeVisible();

  await main
    .getByRole("searchbox", { name: text("shell.table.search"), exact: true })
    .fill("auditor@axis.local");
  await page.keyboard.press("Enter");

  await expect(
    main.getByRole("row").filter({ hasText: "Auditor User" }),
  ).toHaveCount(1);
  await expect(administratorRow).toHaveCount(0);
});

test("a person without the administrator role is told the page is for administrators", async ({
  page,
}) => {
  await useSession(page, "author");
  await page.goto("/users");

  await expect(
    page.getByText(text("shell.users.forbidden"), { exact: true }),
  ).toBeVisible();
});

test("an administrator reads the warning, confirms the start of an export and downloads the ZIP", async ({
  page,
}) => {
  // The dev stack is not a cell, so the flag and the export routes are stubbed. The server tests cover the real routes.
  const exportId = "6f1c0d52-8d0e-4a47-9c1b-2f7e5a9d4c01";
  const started: string[] = [];
  const exported = (state: string) => ({
    id: exportId,
    tenantId: "dev",
    state,
    createdAt: new Date().toISOString(),
    expiresAt:
      state === "succeeded"
        ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
        : null,
  });
  await page.route("**/api/me", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), tenantExports: true },
    });
  });
  await page.route("**/api/tenant/exports", async (route) => {
    started.push(route.request().method());
    await route.fulfill({ status: 202, json: exported("queued") });
  });
  await page.route(`**/api/tenant/exports/${exportId}`, async (route) => {
    if (
      (await route.request().headerValue("accept"))?.includes("application/zip")
    ) {
      await route.fulfill({
        status: 200,
        contentType: "application/zip",
        headers: {
          "Content-Disposition": `attachment; filename=axis-${exportId}.zip`,
        },
        body: Buffer.from("PK"),
      });
    } else {
      await route.fulfill({ json: exported("succeeded") });
    }
  });

  await useSession(page, "administrator");
  await page.goto("/users?section=export");

  const section = page.getByRole("region", {
    name: text("shell.users.export.sectionTitle"),
    exact: true,
  });
  await expect(
    section.getByRole("heading", {
      name: text("shell.users.export.sectionTitle"),
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    section.getByText(text("shell.users.export.warning"), { exact: true }),
  ).toBeVisible();

  await section
    .getByRole("button", {
      name: text("shell.users.export.start"),
      exact: true,
    })
    .click();
  await expect.poll(() => started).toEqual(["POST"]);

  const download = section.getByRole("button", {
    name: text("shell.users.export.download"),
    exact: true,
  });
  await expect(download).toBeVisible();
  const downloading = page.waitForEvent("download");
  await download.click();
  expect((await downloading).suggestedFilename()).toBe(`axis-${exportId}.zip`);
});

test.describe("roles of a user", () => {
  // A failed run must not leave the role given.
  test.afterEach(async ({ page }) => {
    await useSession(page, "administrator");
    await page.request.post(`/api/users/${auditorId}/remove-role`, {
      headers: csrfHeaders,
      data: { applicationId: leaveRequestsId, role: "employee" },
    });
  });

  test("an administrator opens the page of a user from the list, gives an application role after a confirmation and removes it again", async ({
    page,
  }) => {
    await useSession(page, "administrator");
    await page.goto("/users");
    const main = page.getByRole("main");
    await main
      .getByRole("searchbox", { name: text("shell.table.search"), exact: true })
      .fill("auditor@axis.local");
    await page.keyboard.press("Enter");
    // The list is replaced by the search result, so wait for the header and the one row of the people table.
    await expect(page.getByTestId("users-people").getByRole("row")).toHaveCount(
      2,
    );
    await main.getByRole("link", { name: "Auditor User", exact: true }).click();
    await expect(page).toHaveURL(/\/users\/auditor$/);

    const panel = page.getByTestId("user-roles");
    await expect(
      main.getByRole("heading", { name: "Auditor User", exact: true }),
    ).toBeVisible();
    await expect(panel).toContainText("auditor@axis.local");
    const section = panel.getByRole("region", {
      name: "LeaveRequests",
      exact: true,
    });
    const role = section
      .getByTestId("user-role")
      .filter({ hasText: "employee" });
    await expect(role).toBeVisible();
    await expect(
      role.getByText(text("shell.users.roles.given"), { exact: true }),
    ).toHaveCount(0);

    await role
      .getByRole("button", {
        name: text("shell.users.roles.give"),
        exact: true,
      })
      .click();
    const giveDialog = await waitForDialog(
      page,
      text("shell.users.roles.confirmGive"),
    );
    await expect(giveDialog).toContainText(
      `${text("shell.users.roles.role")}: employee`,
    );
    await expect(giveDialog).toContainText(
      `${text("shell.users.roles.place")}: LeaveRequests`,
    );
    await giveDialog
      .getByRole("button", {
        name: text("shell.users.roles.give"),
        exact: true,
      })
      .click();
    await expect(
      role.getByText(text("shell.users.roles.given"), { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      role.getByText(text("shell.users.roles.given"), { exact: true }),
    ).toBeVisible();

    await role
      .getByRole("button", {
        name: text("shell.users.roles.remove"),
        exact: true,
      })
      .click();
    const removeDialog = await waitForDialog(
      page,
      text("shell.users.roles.confirmRemove"),
    );
    await removeDialog
      .getByRole("button", {
        name: text("shell.users.roles.remove"),
        exact: true,
      })
      .click();
    await expect(
      role.getByText(text("shell.users.roles.given"), { exact: true }),
    ).toHaveCount(0);
    await expect(
      role.getByRole("button", {
        name: text("shell.users.roles.give"),
        exact: true,
      }),
    ).toBeVisible();
  });
});

test("a person without user administration is refused at the page of a user", async ({
  page,
}) => {
  await useSession(page, "author");
  await page.goto("/users/auditor");

  await expect(
    page.getByText(text("shell.users.forbidden"), { exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("user-roles")).toHaveCount(0);
});

test.describe("invitations", () => {
  // Invited users stay in the realm, so each run invites an email of its own.
  function inviteeEmail() {
    return `invitee-${Date.now()}-${test.info().workerIndex}@axis.local`;
  }

  async function findRow(page: Page, email: string) {
    const main = page.getByRole("main");
    const search = main.getByRole("searchbox", {
      name: text("shell.table.search"),
      exact: true,
    });
    // GET /api/users asks the identity provider about every user, so its answer can take longer than an expect waits.
    // The page sends no request when the search is unchanged, so wait only for a new search.
    const answered =
      new URL(page.url()).searchParams.get("search") === email
        ? undefined
        : page.waitForResponse((response) => {
            const url = new URL(response.url());
            return (
              response.request().method() === "GET" &&
              url.pathname === "/api/users" &&
              url.searchParams.get("search") === email
            );
          });
    await search.fill(email);
    await search.press("Enter");
    if (answered) {
      expect((await answered).status()).toBe(200);
    }
    // The unfiltered rows still hold the person until the search answers, so wait for the header and one row alone.
    await expect(page.getByTestId("users-people").getByRole("row")).toHaveCount(
      2,
    );
    const row = main.getByRole("row").filter({ hasText: email });
    await expect(row).toHaveCount(1);
    return row;
  }

  test("an administrator invites a person through the form and finds them as invited", async ({
    page,
  }) => {
    const email = inviteeEmail();
    await useSession(page, "administrator");
    await page.goto("/users");
    await page
      .getByRole("main")
      .getByRole("button", { name: text("shell.users.invite"), exact: true })
      .click();

    const form = await waitForDialog(page, text("shell.users.invite.title"));
    await form
      .getByLabel(fieldLabel(text("shell.users.invite.email")))
      .fill(email);
    await form
      .getByLabel(fieldLabel(text("shell.users.invite.displayName")))
      .fill("Invited Person");
    await form
      .getByRole("button", {
        name: text("shell.users.invite.send"),
        exact: true,
      })
      .click();
    const confirmation = await waitForDialog(
      page,
      text("shell.users.invite.confirm"),
    );
    await expect(confirmation).toContainText(
      `${text("shell.users.invite.email")}: ${email}`,
    );
    await confirmation
      .getByRole("button", {
        name: text("shell.users.invite.send"),
        exact: true,
      })
      .click();

    await expect(page.getByTestId("users-done")).toHaveText(
      text("shell.users.invite.done"),
    );
    const row = await findRow(page, email);
    await expect(row).toContainText("Invited Person");
    await expect(row).toContainText(text("shell.users.status.invited"));
  });

  test("an administrator resends an invitation from an invited row after a confirmation", async ({
    page,
  }) => {
    const email = inviteeEmail();
    await useSession(page, "administrator");
    const invited = await page.request.post("/api/users/invite", {
      headers: csrfHeaders,
      data: { email, displayName: "Invited Again" },
    });
    expect(invited.status()).toBe(201);
    await page.goto("/users");

    const row = await findRow(page, email);
    await row
      .getByRole("button", { name: text("shell.users.resend"), exact: true })
      .click();
    const confirmation = await waitForDialog(
      page,
      text("shell.users.resend.confirm"),
    );
    await expect(confirmation).toContainText(email);
    await confirmation
      .getByRole("button", { name: text("shell.users.resend.ok"), exact: true })
      .click();

    await expect(page.getByTestId("users-done")).toHaveText(
      text("shell.users.resend.done"),
    );
    await expect(page.getByTestId("user-roles")).toHaveCount(0);
    await expect(await findRow(page, email)).toContainText(
      text("shell.users.status.invited"),
    );
  });

  test("an administrator disables an invited person after a confirmation and enables them again", async ({
    browser,
    baseURL,
  }) => {
    // Disabling needs a sign-in at Keycloak that is at most 5 minutes old, and the saved session may be older.
    const context = await browser.newContext({ baseURL });
    try {
      const page = await context.newPage();
      await page.goto("/");
      await logInAtKeycloak(page, "administrator");
      await expect(
        page
          .getByRole("banner")
          .getByRole("button", { name: "Administrator User", exact: true }),
      ).toBeVisible();
      const email = inviteeEmail();
      const invited = await page.request.post("/api/users/invite", {
        headers: csrfHeaders,
        data: { email, displayName: "Disabled Person" },
      });
      expect(invited.status()).toBe(201);
      await page.goto("/users");

      const row = await findRow(page, email);
      await row
        .getByRole("button", { name: text("shell.users.disable"), exact: true })
        .click();
      const disableDialog = await waitForDialog(
        page,
        text("shell.users.disable.confirm"),
      );
      await expect(disableDialog).toContainText(email);
      await disableDialog
        .getByRole("button", {
          name: text("shell.users.disable.ok"),
          exact: true,
        })
        .click();
      await expect(page.getByTestId("users-done")).toHaveText(
        text("shell.users.disable.done"),
      );
      await expect(await findRow(page, email)).toContainText(
        text("shell.users.status.disabled"),
      );

      await (
        await findRow(page, email)
      )
        .getByRole("button", { name: text("shell.users.enable"), exact: true })
        .click();
      const enableDialog = await waitForDialog(
        page,
        text("shell.users.enable.confirm"),
      );
      await expect(enableDialog).toContainText(email);
      await enableDialog
        .getByRole("button", {
          name: text("shell.users.enable.ok"),
          exact: true,
        })
        .click();
      await expect(page.getByTestId("users-done")).toHaveText(
        text("shell.users.enable.done"),
      );
      await expect(await findRow(page, email)).toContainText(
        text("shell.users.status.invited"),
      );
    } finally {
      await context.close();
    }
  });
});
