import { test, expect } from "../../fixtures/test";
import { AuthMock } from "../../support/auth-mock";

/** The production /admin page: login first, then the editor. Runs against the production build. */
const CREDS = { username: "owner", password: "correct horse battery" };

test.describe("Production admin login", () => {
  test("asks for credentials before showing the editor", async ({ adminLogin, page }) => {
    await new AuthMock(page, CREDS).install();
    await adminLogin.open();
    await expect(adminLogin.heading).toBeVisible();
    await expect(adminLogin.editorHeading).toHaveCount(0);
    await expect(page).toHaveTitle(/Admin login/);
  });

  test("rejects wrong credentials and stays on the form", async ({ adminLogin, page }) => {
    const auth = await new AuthMock(page, CREDS).install();
    await adminLogin.open();
    await adminLogin.signIn(CREDS.username, "wrong password!");
    await expect(adminLogin.error).toHaveText("Incorrect username or password.");
    await expect(adminLogin.submit).toBeEnabled();
    await expect(adminLogin.editorHeading).toHaveCount(0);
    expect(auth.calls).toContain("POST /api/auth/login");
  });

  test("signs in, opens the editor with the live content, and logs out", async ({
    adminLogin,
    page,
  }) => {
    await new AuthMock(page, CREDS).install();
    await adminLogin.open();
    await adminLogin.signIn(CREDS.username, CREDS.password);
    await expect(adminLogin.editorHeading).toHaveText("Profile");
    // Opens the content the site was built with.
    await expect(page.getByRole("main").getByLabel("Name", { exact: true })).not.toHaveValue("");

    await adminLogin.logoutButton.click();
    await expect(adminLogin.heading).toBeVisible();
  });

  test("keeps the session across reloads", async ({ adminLogin, page }) => {
    const auth = await new AuthMock(page, CREDS).install();
    auth.signedIn = true;
    await adminLogin.open();
    await expect(adminLogin.editorHeading).toHaveText("Profile");
    await expect(adminLogin.form).toHaveCount(0);
  });

  test("explains that saving arrives in milestone 2", async ({ adminLogin, page }) => {
    const auth = await new AuthMock(page, CREDS).install();
    auth.signedIn = true;
    await adminLogin.open();
    await page.getByRole("main").getByLabel("Title", { exact: true }).fill("Changed title");
    await adminLogin.saveButton.click();
    await expect(adminLogin.notice).toContainText("milestone 2");
  });

  test("is disabled with a clear message when login isn't configured", async ({
    adminLogin,
    page,
  }) => {
    await new AuthMock(page, { ...CREDS, configured: false }).install();
    await adminLogin.open();
    await expect(adminLogin.alert).toContainText("not configured");
    await expect(adminLogin.submit).toBeDisabled();
  });

  test("login page has no accessibility violations", async ({ adminLogin, page, axe }) => {
    await new AuthMock(page, CREDS).install();
    await adminLogin.open();
    await expect(adminLogin.heading).toBeVisible();
    expect((await axe().analyze()).violations).toEqual([]);
  });

  test("is kept out of search engines", async ({ request }) => {
    const html = await (await request.get("/admin")).text();
    expect(html).toContain('<meta name="robots" content="noindex, nofollow"');
  });
});
