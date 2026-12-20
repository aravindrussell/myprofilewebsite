import type { Locator, Page } from "@playwright/test";
import { BasePage } from "./BasePage";

/** The production /admin page: a login form in front of the editor. */
export class AdminLoginPage extends BasePage {
  protected readonly path = "/admin";
  readonly form: Locator;
  readonly heading: Locator;
  readonly username: Locator;
  readonly password: Locator;
  readonly submit: Locator;
  readonly error: Locator;
  readonly alert: Locator;
  /** Visible once signed in. */
  readonly editorHeading: Locator;
  readonly logoutButton: Locator;
  readonly saveButton: Locator;
  readonly notice: Locator;

  constructor(page: Page) {
    super(page);
    this.form = page.getByTestId("login-form");
    this.heading = page.getByRole("heading", { name: "Sign in" });
    this.username = page.getByLabel("Username");
    this.password = page.getByLabel("Password");
    this.submit = page.getByRole("button", { name: /Sign in|Signing in/ });
    this.error = page.getByTestId("login-error");
    this.alert = this.form.getByRole("alert");
    this.editorHeading = page.locator("#editor-heading");
    this.logoutButton = page.getByRole("button", { name: "Log out" });
    this.saveButton = page.getByRole("button", { name: "Save", exact: true });
    this.notice = page.getByTestId("notice");
  }

  async signIn(username: string, password: string): Promise<void> {
    await this.username.fill(username);
    await this.password.fill(password);
    await this.submit.click();
  }
}
