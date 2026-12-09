import { chromium } from "@playwright/test";
import { expect, test } from "../test";
import { runAdmin } from "../admin-tool";
import { waitForDialog } from "../dialogs";
import { fieldLabel } from "../fields";
import { startDirectoryServer } from "../directory-server";
import { addAuthenticator, submitPassword } from "../keycloak";
import { setRealmPassword } from "../tenant-realm";
import { text } from "../texts";

// tenant create makes a database, two roles and a realm, and the realm step waits on Keycloak.
test.setTimeout(240_000);

const tenant = "runners-made";
const host = `${tenant}.localhost`;
const signIn = `https://${host}/api/auth/sign-in?returnUrl=/`;
const runnerName = "Edge in Hanoi";

test("an administrator adds a package runner, copies its secret and revokes it", async () => {
  const created = await runAdmin([
    "tenant",
    "create",
    tenant,
    "--host",
    host,
    "--administrator",
    `first-admin@${tenant}.test`,
  ]);
  expect(created.status, `${created.stdout}\n${created.stderr}`).toBe(0);

  // Offset 17, because offsets 0 to 6 and 8 to 16 are taken, and offset 7 is the port of the control plane. The tenant
  // has its own realm, so the spec's sign-in and runner clients never touch the main E2E tenant's realm.
  const server = await startDirectoryServer(17);
  const browser = await chromium.launch({
    args: [
      `--host-resolver-rules=MAP ${host}:443 127.0.0.1:${server.httpsPort}`,
    ],
  });
  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const page = await context.newPage();
    const firstAdmin = await setRealmPassword(
      tenant,
      `first-admin@${tenant}.test`,
    );
    await page.goto(signIn);
    await submitPassword(page, firstAdmin.username, firstAdmin.password);
    await addAuthenticator(page);
    await page.waitForURL(`https://${host}/`);
    await page.goto(`https://${host}/users?section=ai-and-packages`);

    const section = page.getByRole("region", {
      name: text("shell.users.packageRunners.title"),
      exact: true,
    });
    await expect(
      section.getByText(text("shell.users.packageRunners.empty"), {
        exact: true,
      }),
    ).toBeVisible();

    await section
      .getByRole("button", {
        name: text("shell.users.packageRunners.add"),
        exact: true,
      })
      .click();
    const dialog = await waitForDialog(
      page,
      text("shell.users.packageRunners.addTitle"),
    );
    await dialog
      .getByLabel(fieldLabel(text("shell.users.packageRunners.name")))
      .fill(runnerName);
    await dialog
      .getByRole("button", {
        name: text("shell.users.packageRunners.create"),
        exact: true,
      })
      .click();

    const added = await waitForDialog(
      page,
      text("shell.users.packageRunners.addedTitle"),
    );
    // The second fact of the list is the client secret. Its value holds the secret as text and the copy button, which has none.
    const secretText = (
      await added.getByRole("definition").nth(1).innerText()
    ).trim();
    expect(secretText.length).toBeGreaterThan(0);
    await added
      .getByRole("button", {
        name: `${text("shell.copy.copy")} ${text("shell.users.packageRunners.clientSecret")}`,
        exact: true,
      })
      .click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      secretText,
    );
    await added
      .getByRole("button", {
        name: text("shell.users.packageRunners.close"),
        exact: true,
      })
      .last()
      .click();
    await expect(added).toHaveCount(0);
    await expect(page.getByText(secretText, { exact: true })).toHaveCount(0);

    const row = section.getByRole("row").filter({ hasText: runnerName });
    await expect(row).toHaveCount(1);
    await row.getByTestId("tenant-package-runner-revoke").click();
    const confirm = await waitForDialog(
      page,
      text("shell.users.packageRunners.revokeTitle"),
    );
    await confirm
      .getByRole("button", {
        name: text("shell.users.packageRunners.revoke"),
        exact: true,
      })
      .click();

    await expect(
      section.getByRole("row").filter({ hasText: runnerName }),
    ).toHaveCount(0);
  } finally {
    await browser.close();
    await server.stop();
  }
});
