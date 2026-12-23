import type { Page, Route } from "@playwright/test";

/**
 * Stands in for the /api/auth/* and /api/content* Vercel functions, which `vite preview` can't
 * run. The real handlers are unit-tested in tests/api; this only drives the admin UI.
 */
export class AuthMock {
  signedIn = false;
  readonly calls: string[] = [];
  /** Saved content (null until the first save), like the Blob store. */
  saved: { content: unknown; etag: string } | null = null;
  history: { name: string; content: unknown }[] = [];
  /** What the deploy hook reports after a save. */
  published: "triggered" | "not-configured" | "failed" = "triggered";
  /** Bodies of PUT /api/content requests. */
  readonly saves: { content: unknown; etag: string | null }[] = [];
  private version = 0;

  constructor(
    private readonly page: Page,
    private readonly opts: { username: string; password: string; configured?: boolean },
  ) {}

  async install(): Promise<this> {
    await this.page.route("**/api/auth/**", (route) => this.handle(route));
    await this.page.route("**/api/content**", (route) => this.handleContent(route));
    await this.page.route("**/api/uploads/**", (route) => this.handleUpload(route));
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

  /** Names of files POSTed to /api/uploads/resume. */
  readonly uploads: string[] = [];

  private async handleUpload(route: Route): Promise<void> {
    const request = route.request();
    this.calls.push(`${request.method()} ${new URL(request.url()).pathname}`);
    const name = /filename="([^"]+)"/.exec(request.postData() ?? "")?.[1] ?? "file.pdf";
    this.uploads.push(name);
    await route.fulfill({
      status: this.signedIn ? 200 : 401,
      contentType: "application/json",
      body: JSON.stringify(
        this.signedIn ? { path: "assets/resume-0123456789.pdf" } : { detail: "Session expired" },
      ),
    });
  }

  /** Simulates another tab saving, so the editor's ETag becomes stale. */
  saveElsewhere(content: unknown): void {
    this.saved = { content, etag: `"v${String(++this.version)}"` };
  }

  private async handleContent(route: Route): Promise<void> {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    this.calls.push(`${method} ${path}`);
    const reply = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (!this.signedIn) {
      await reply(401, { detail: "Your session has expired. Sign in again." });
      return;
    }
    if (path === "/api/content" && method === "GET") {
      await reply(200, this.saved ?? { content: null, etag: null });
      return;
    }
    if (path === "/api/content" && method === "PUT") {
      const body = request.postDataJSON() as { content: unknown; etag: string | null };
      this.saves.push(body);
      if ((this.saved?.etag ?? null) !== body.etag) {
        await reply(409, { detail: "The content changed since you opened it." });
        return;
      }
      await reply(200, this.commit(body.content));
      return;
    }
    if (path === "/api/content/history") {
      await reply(
        200,
        this.history.map((h, i) => ({
          name: h.name,
          created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, 100 - i)).toISOString(),
          size: 1,
        })),
      );
      return;
    }
    if (path === "/api/content/restore") {
      const { name } = request.postDataJSON() as { name: string };
      const entry = this.history.find((h) => h.name === name);
      await (entry
        ? reply(200, { restored: name, ...this.commit(entry.content) })
        : reply(404, { detail: "Backup not found" }));
      return;
    }
    await reply(404, { detail: "Not found" });
  }

  private commit(content: unknown) {
    let backup: string | null = null;
    if (this.saved) {
      backup = `2026-01-01T00-00-${String(this.version).padStart(2, "0")}-000Z-abcdef.json`;
      this.history.unshift({ name: backup, content: this.saved.content });
    }
    this.saveElsewhere(content);
    return { content, etag: this.saved?.etag, backup, published: this.published };
  }
}
