import { test, expect } from "../../fixtures/test";
import { AuthMock } from "../../support/auth-mock";
import { SortableListEditor } from "../../components/SortableListEditor";
import type { Page } from "@playwright/test";
import type { AdminLoginPage } from "../../pages/AdminLoginPage";
import type { PortfolioContent } from "../../../src/types/profile";

/**
 * Saving from the production admin (milestone 2): content goes to /api/content (Vercel Blob),
 * which triggers a rebuild. Runs against the production build with the API mocked.
 */
const CREDS = { username: "owner", password: "correct horse battery" };

/** Opens /admin and waits until the editor has loaded its content (session and GET done). */
async function openEditor(adminLogin: AdminLoginPage, page: Page): Promise<void> {
  await adminLogin.open();
  await expect(adminLogin.editorHeading).toHaveText("Profile");
  await expect(page.getByRole("main").getByLabel("Name", { exact: true })).not.toHaveValue("");
}

test.describe("Production admin: save and publish", () => {
  let auth: AuthMock;

  test.beforeEach(async ({ page }) => {
    auth = await new AuthMock(page, CREDS).install();
    auth.signedIn = true;
  });

  const headline = (page: Page) =>
    page.getByRole("main").getByLabel("Headline (one-line value proposition)", { exact: true });

  test("first save sends the edited content and says the site is rebuilding", async ({
    adminLogin,
    page,
  }) => {
    await openEditor(adminLogin, page);
    await headline(page).fill("Saved from the live admin");
    await adminLogin.saveButton.click();

    await expect(adminLogin.notice).toContainText("rebuilding");
    await expect(page.getByTestId("save-state")).toContainText("saved");
    expect(auth.saves).toHaveLength(1);
    expect(auth.saves[0]?.etag).toBeNull();
    expect((auth.saves[0]?.content as PortfolioContent).profile.headline).toBe(
      "Saved from the live admin",
    );
  });

  test("opens the saved content and sends its ETag with the next save", async ({
    adminLogin,
    page,
    content,
  }) => {
    const saved = content.seed();
    saved.profile.headline = "Previously saved";
    auth.saveElsewhere(saved);
    const etag = auth.saved?.etag;

    await openEditor(adminLogin, page);
    await expect(headline(page)).toHaveValue("Previously saved");
    await headline(page).fill("Second edit");
    await adminLogin.saveButton.click();
    await expect(adminLogin.notice).toContainText("rebuilding");
    expect(auth.saves[0]?.etag).toBe(etag);
  });

  test("a save from another tab is not overwritten", async ({ adminLogin, page, content }) => {
    await openEditor(adminLogin, page);
    const other = content.seed();
    other.profile.headline = "Saved in another tab";
    auth.saveElsewhere(other);

    await headline(page).fill("Stale edit");
    await adminLogin.saveButton.click();
    await expect(adminLogin.notice).toContainText("changed since you opened it");
    await expect(page.getByTestId("save-state")).toContainText("unsaved");
    expect((auth.saved?.content as PortfolioContent).profile.headline).toBe("Saved in another tab");
  });

  test("warns when the save worked but the deploy hook isn't set up", async ({
    adminLogin,
    page,
  }) => {
    auth.published = "not-configured";
    await openEditor(adminLogin, page);
    await headline(page).fill("Saved without a hook");
    await adminLogin.saveButton.click();
    await expect(adminLogin.notice).toContainText("DEPLOY_HOOK_URL");
    await expect(adminLogin.notice).toHaveAttribute("role", "alert");
  });

  test("undo last save restores the previous version", async ({ adminLogin, page }) => {
    await openEditor(adminLogin, page);
    const original = await headline(page).inputValue();
    await headline(page).fill("Version 1");
    await adminLogin.saveButton.click();
    await expect(adminLogin.notice).toContainText("rebuilding");
    await headline(page).fill("Version 2");
    await adminLogin.saveButton.click();
    await expect(page.getByTestId("save-state")).toContainText("saved");

    page.once("dialog", (d) => void d.accept());
    await page.getByRole("button", { name: "Undo last save" }).click();
    await expect(adminLogin.notice).toContainText("Restored");
    await expect(headline(page)).toHaveValue("Version 1");
    expect(auth.calls).toContain("POST /api/content/restore");
    expect(original).not.toBe("Version 1");
  });

  test("invalid content is blocked before it reaches the server", async ({ adminLogin, page }) => {
    await openEditor(adminLogin, page);
    await page.getByRole("main").getByLabel("Name", { exact: true }).fill("");
    await adminLogin.saveButton.click();
    await expect(adminLogin.notice).toContainText("validation error");
    expect(auth.saves).toHaveLength(0);
  });

  test("an expired session is reported instead of failing silently", async ({
    adminLogin,
    page,
  }) => {
    await openEditor(adminLogin, page);
    auth.signedIn = false;
    await headline(page).fill("After expiry");
    await adminLogin.saveButton.click();
    await expect(adminLogin.notice).toContainText("session has expired");
  });

  test("uploads a resume PDF and saves the content pointing at it", async ({
    adminLogin,
    page,
  }) => {
    await openEditor(adminLogin, page);
    const main = page.getByRole("main");
    await main.getByLabel("Download Resume button opens").selectOption("file");
    await expect(main.getByText("PDF up to 4 MB")).toBeVisible();
    await main.getByLabel("Resume PDF").setInputFiles({
      name: "My Resume.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.7\n%%EOF\n"),
    });
    await expect(main.getByText("Uploaded.")).toBeVisible();
    expect(auth.uploads).toEqual(["My Resume.pdf"]);

    await adminLogin.saveButton.click();
    await expect(adminLogin.notice).toContainText("rebuilding");
    expect((auth.saves[0]?.content as PortfolioContent).profile.resume).toMatchObject({
      mode: "file",
      file: "assets/resume-0123456789.pdf",
    });
  });

  test("refuses PDFs over 4 MB before uploading", async ({ adminLogin, page }) => {
    await openEditor(adminLogin, page);
    const main = page.getByRole("main");
    await main.getByLabel("Download Resume button opens").selectOption("file");
    await main.getByLabel("Resume PDF").setInputFiles({
      name: "huge.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.alloc(4 * 1024 * 1024 + 1, 32),
    });
    await expect(main.getByText("PDFs must be at most 4 MB")).toBeVisible();
    expect(auth.uploads).toEqual([]);
  });

  test("explains that image uploads are local-dev only", async ({ adminLogin, page }) => {
    await openEditor(adminLogin, page);
    await page
      .getByRole("navigation", { name: "Content sections" })
      .getByRole("button", { name: "Projects" })
      .click();
    const item = await new SortableListEditor(page.getByTestId("list-project")).expand(
      "Requirement Analysis Agent",
    );
    await expect(item.getByText("Image uploads work in local dev only for now.")).toBeVisible();
  });

  test("the Publish tab explains automatic publishing", async ({ adminLogin, page }) => {
    await openEditor(adminLogin, page);
    await page
      .getByRole("navigation", { name: "Content sections" })
      .getByRole("button", { name: "Publish" })
      .click();
    await expect(page.getByTestId("publish-panel")).toContainText(
      "rebuilds from the saved content",
    );
    await expect(page.getByTestId("publish-panel")).not.toContainText("git push");
  });
});
