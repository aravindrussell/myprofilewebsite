import type { Page, Route } from "@playwright/test";

/**
 * Stands in for the /api/auth/* Vercel functions, which `vite preview` can't run. The real
 * handlers are unit-tested in tests/api; this only drives the login UI.
 */
export class AuthMock {
  signedIn = false;
  readonly calls: string[] = [];

  constructor(
    private readonly page: Page,
    private readonly opts: { username: string; password: string; configured?: boolean },
  ) {}

  async install(): Promise<this> {
    await this.page.route("**/api/auth/**", (route) => this.handle(route));
    return this;
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    this.calls.push(`${request.method()} ${path}`);
    const reply = (status: number, body: object) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (this.opts.configured === false) {
      await reply(503, { detail: "Admin login is not configured on this deployment." });
      return;
    }
    if (path === "/api/auth/session") {
      await (this.signedIn
        ? reply(200, { authenticated: true, username: this.opts.username })
        : reply(401, { authenticated: false }));
      return;
    }
    if (path === "/api/auth/login") {
      const { username, password } = request.postDataJSON() as {
        username: string;
        password: string;
      };
      this.signedIn = username === this.opts.username && password === this.opts.password;
      await (this.signedIn
        ? reply(200, { authenticated: true, username })
        : reply(401, { detail: "Incorrect username or password." }));
      return;
    }
    if (path === "/api/auth/logout") {
      this.signedIn = false;
      await reply(200, { authenticated: false });
      return;
    }
    await reply(404, { detail: "Not found" });
  }
}
