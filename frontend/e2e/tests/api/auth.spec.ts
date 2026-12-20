import { test, expect } from "@playwright/test";
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  createToken,
  loadConfig,
  verifyToken,
  type AuthConfig,
} from "../../../../api/_lib/auth.ts";
import { POST as login } from "../../../../api/auth/login.ts";
import { POST as logout } from "../../../../api/auth/logout.ts";
import { GET as session } from "../../../../api/auth/session.ts";

/**
 * Unit tests for the production admin's Vercel functions. They call the Web-standard handlers
 * in-process (no browser, no server), exactly as Vercel invokes them.
 */
const HOST = "portfolio.example";
const ORIGIN = `https://${HOST}`;
const ENV = {
  ADMIN_USERNAME: "owner",
  ADMIN_PASSWORD: "correct horse battery",
  ADMIN_SESSION_SECRET: "s".repeat(48),
};
const CONFIG: AuthConfig = {
  username: ENV.ADMIN_USERNAME,
  password: ENV.ADMIN_PASSWORD,
  secret: ENV.ADMIN_SESSION_SECRET,
};

function loginRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}/api/auth/login`, {
    method: "POST",
    headers: { host: HOST, origin: ORIGIN, "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function sessionRequest(cookie?: string): Request {
  return new Request(`${ORIGIN}/api/auth/session`, {
    headers: { host: HOST, ...(cookie && { cookie }) },
  });
}

/** "name=value" from a Set-Cookie header, ready to send back as a Cookie header. */
function cookieFrom(res: Response): string {
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

test.describe("Admin auth API", () => {
  test.beforeEach(() => {
    Object.assign(process.env, ENV);
  });
  test.afterEach(() => {
    for (const key of Object.keys(ENV)) Reflect.deleteProperty(process.env, key);
  });

  test.describe("configuration", () => {
    test("is read from the environment", () => {
      expect(loadConfig()).toEqual(CONFIG);
    });

    for (const [name, env] of [
      ["missing username", { ...ENV, ADMIN_USERNAME: "" }],
      ["short password (admin/admin)", { ...ENV, ADMIN_PASSWORD: "admin" }],
      ["short session secret", { ...ENV, ADMIN_SESSION_SECRET: "too-short" }],
    ] as const) {
      test(`fails closed with ${name}`, async () => {
        expect(loadConfig(env)).toBeNull();
        Object.assign(process.env, env);
        const res = await login(loginRequest({ username: "owner", password: env.ADMIN_PASSWORD }));
        expect(res.status).toBe(503);
        expect(res.headers.get("set-cookie")).toBeNull();
      });
    }
  });

  test.describe("POST /api/auth/login", () => {
    test("sets a hardened session cookie for the right credentials", async () => {
      const res = await login(loginRequest({ username: "owner", password: ENV.ADMIN_PASSWORD }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ authenticated: true, username: "owner" });
      const cookie = res.headers.get("set-cookie") ?? "";
      expect(cookie).toMatch(new RegExp(`^${SESSION_COOKIE}=`));
      for (const attr of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"]) {
        expect(cookie).toContain(attr);
      }
      expect(cookie).toContain(`Max-Age=${SESSION_TTL_SECONDS}`);
    });

    test("ignores surrounding spaces in the username", async () => {
      const res = await login(loginRequest({ username: " owner ", password: ENV.ADMIN_PASSWORD }));
      expect(res.status).toBe(200);
    });

    for (const [name, creds] of [
      ["wrong password", { username: "owner", password: "wrong password!" }],
      ["wrong username", { username: "admin", password: ENV.ADMIN_PASSWORD }],
      ["password case changed", { username: "owner", password: ENV.ADMIN_PASSWORD.toUpperCase() }],
    ] as const) {
      test(`rejects ${name} without a cookie`, async () => {
        const res = await login(loginRequest(creds));
        expect(res.status).toBe(401);
        expect(res.headers.get("set-cookie")).toBeNull();
        expect(await res.json()).toEqual({ detail: "Incorrect username or password." });
      });
    }

    test("rejects malformed bodies", async () => {
      expect((await login(loginRequest("not json"))).status).toBe(400);
      expect((await login(loginRequest({ username: "owner" }))).status).toBe(400);
      expect((await login(loginRequest({ username: 1, password: 2 }))).status).toBe(400);
    });

    for (const [name, headers] of [
      ["another site's Origin", { origin: "https://evil.example" }],
      ["no Origin", { origin: "" }],
      ["a cross-site Sec-Fetch-Site", { "sec-fetch-site": "cross-site" }],
    ] as const) {
      test(`blocks requests with ${name}`, async () => {
        const res = await login(
          loginRequest({ username: "owner", password: ENV.ADMIN_PASSWORD }, headers),
        );
        expect(res.status).toBe(403);
        expect(res.headers.get("set-cookie")).toBeNull();
      });
    }
  });

  test.describe("GET /api/auth/session", () => {
    test("is 401 without a cookie", () => {
      const res = session(sessionRequest());
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("no-store");
    });

    test("accepts the cookie issued by login", async () => {
      const issued = await login(loginRequest({ username: "owner", password: ENV.ADMIN_PASSWORD }));
      const res = session(sessionRequest(cookieFrom(issued)));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ authenticated: true, username: "owner" });
    });

    test("rejects a tampered, forged or foreign token", () => {
      const token = createToken("owner", ENV.ADMIN_SESSION_SECRET);
      const [payload, sig] = token.split(".") as [string, string];
      const forgedPayload = Buffer.from(JSON.stringify({ sub: "owner", exp: 9e9 })).toString(
        "base64url",
      );
      for (const bad of [
        `${payload}.${sig.slice(0, -2)}xx`,
        `${forgedPayload}.${sig}`,
        createToken("owner", "another-secret-".repeat(4)),
        createToken("someone-else", ENV.ADMIN_SESSION_SECRET),
        `${token}.extra`,
        "garbage",
      ]) {
        const res = session(sessionRequest(`${SESSION_COOKIE}=${bad}`));
        expect(res.status, bad).toBe(401);
      }
    });

    test("expires after the session lifetime", () => {
      const issuedAt = Date.UTC(2026, 0, 1);
      const token = createToken("owner", CONFIG.secret, issuedAt);
      const justBefore = issuedAt + SESSION_TTL_SECONDS * 1000 - 1;
      const justAfter = issuedAt + SESSION_TTL_SECONDS * 1000;
      expect(verifyToken(token, CONFIG, justBefore)).not.toBeNull();
      expect(verifyToken(token, CONFIG, justAfter)).toBeNull();
    });

    test("rotating ADMIN_SESSION_SECRET signs everyone out", async () => {
      const issued = await login(loginRequest({ username: "owner", password: ENV.ADMIN_PASSWORD }));
      process.env.ADMIN_SESSION_SECRET = "r".repeat(48);
      expect(session(sessionRequest(cookieFrom(issued))).status).toBe(401);
    });

    test("is 503 when login isn't configured", () => {
      Reflect.deleteProperty(process.env, "ADMIN_SESSION_SECRET");
      expect(session(sessionRequest()).status).toBe(503);
    });
  });

  test.describe("POST /api/auth/logout", () => {
    test("expires the cookie", () => {
      const res = logout(
        new Request(`${ORIGIN}/api/auth/logout`, {
          method: "POST",
          headers: { host: HOST, origin: ORIGIN },
        }),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("set-cookie")).toMatch(new RegExp(`^${SESSION_COOKIE}=;.*Max-Age=0`));
    });

    test("blocks cross-site logout", () => {
      const res = logout(
        new Request(`${ORIGIN}/api/auth/logout`, {
          method: "POST",
          headers: { host: HOST, origin: "https://evil.example" },
        }),
      );
      expect(res.status).toBe(403);
    });
  });
});
