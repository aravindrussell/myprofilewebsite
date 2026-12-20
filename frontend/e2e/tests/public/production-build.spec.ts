import { test, expect } from "../../fixtures/test";

/**
 * The admin is its own page (admin.html) in production, behind a login. The public site must
 * not ship any of its code or call any backend.
 */
test.describe("Production build", () => {
  for (const path of ["/admin", "/__preview"]) {
    test(`${path} serves the admin page, not the public site`, async ({ request }) => {
      const res = await request.get(path);
      expect(res.status()).toBe(200);
      const html = await res.text();
      expect(html).toContain("<title>Admin · Portfolio</title>");
      expect(html).not.toContain('rel="canonical"');
    });
  }

  test("unknown routes still 404", async ({ page }) => {
    const res = await page.goto("/admin/anything-else");
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("doesn't exist");
  });

  test("public JavaScript contains no admin or API code", async ({ request }) => {
    const html = await (await request.get("/")).text();
    const scripts = [...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="([^"]+\.js)"/g)].map(
      (m) => m[1] ?? "",
    );
    expect(scripts.length).toBeGreaterThan(0);
    for (const src of scripts) {
      const js = await (await request.get(src)).text();
      for (const marker of [
        "/api/profile",
        "/api/csrf",
        "/api/auth",
        "X-CSRF-Token",
        "__preview",
        "login-form",
      ]) {
        expect(js, `${src} contains ${marker}`).not.toContain(marker);
      }
    }
  });

  test("home page runs under the production CSP without errors", async ({ home, page }) => {
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") problems.push(`console: ${m.text().slice(0, 200)}`);
    });
    const res = await page.goto("/");
    expect(res?.headers()["content-security-policy"]).toContain("font-src 'self'");
    await home.heading.waitFor();
    await page.waitForLoadState("networkidle");
    expect(problems).toEqual([]);
  });

  test("makes no requests to a backend", async ({ home, page }) => {
    const apiCalls: string[] = [];
    page.on("request", (r) => {
      if (new URL(r.url()).pathname.startsWith("/api")) apiCalls.push(r.url());
    });
    await home.open();
    await page.waitForLoadState("networkidle");
    expect(apiCalls).toEqual([]);
  });
});
