// Shared auth logic for the production admin (Vercel functions). Files under api/_lib are not
// deployed as endpoints. No dependencies: only node:crypto and the Web Request/Response API.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** `__Host-` cookies must be Secure, Path=/ and have no Domain, so they can't be planted by subdomains. */
export const SESSION_COOKIE = "__Host-admin_session";
export const SESSION_TTL_SECONDS = 8 * 60 * 60;
export const MIN_PASSWORD_LENGTH = 12;
export const MIN_SECRET_LENGTH = 32;

export interface AuthConfig {
  username: string;
  password: string;
  secret: string;
}

export interface Session {
  sub: string;
  exp: number;
}

/**
 * Reads ADMIN_USERNAME / ADMIN_PASSWORD / ADMIN_SESSION_SECRET. Returns null (login disabled)
 * when anything is missing or too weak, so a half-configured deployment fails closed.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig | null {
  const username = env.ADMIN_USERNAME?.trim() ?? "";
  const password = env.ADMIN_PASSWORD ?? "";
  const secret = env.ADMIN_SESSION_SECRET ?? "";
  if (!username || password.length < MIN_PASSWORD_LENGTH || secret.length < MIN_SECRET_LENGTH) {
    return null;
  }
  return { username, password, secret };
}

/** Constant-time string comparison (hashing first makes the lengths equal). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function checkCredentials(config: AuthConfig, username: string, password: string): boolean {
  // Evaluate both so timing doesn't reveal whether the username was right.
  const userOk = safeEqual(username, config.username);
  const passOk = safeEqual(password, config.password);
  return userOk && passOk;
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function createToken(username: string, secret: string, now = Date.now()): string {
  const session: Session = {
    sub: username,
    exp: Math.floor(now / 1000) + SESSION_TTL_SECONDS,
  };
  const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
  return `${payload}.${sign(payload, secret)}`;
}

/** Returns the session if the token is well-formed, correctly signed, unexpired and for the configured user. */
export function verifyToken(token: string, config: AuthConfig, now = Date.now()): Session | null {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  if (!safeEqual(signature, sign(payload, config.secret))) return null;
  let session: unknown;
  try {
    session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (
    typeof session !== "object" ||
    session === null ||
    typeof (session as Session).sub !== "string" ||
    typeof (session as Session).exp !== "number"
  ) {
    return null;
  }
  const { sub, exp } = session as Session;
  // A changed username invalidates old sessions.
  if (exp * 1000 <= now || !safeEqual(sub, config.username)) return null;
  return { sub, exp };
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq !== -1 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_TTL_SECONDS}`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

/** The session behind this request, or null. */
export function getSession(request: Request, config: AuthConfig | null): Session | null {
  if (!config) return null;
  const token = readCookie(request, SESSION_COOKIE);
  return token ? verifyToken(token, config) : null;
}

/**
 * Blocks cross-site state-changing requests: the Origin header must match the host the
 * request was sent to, and Sec-Fetch-Site (when the browser sends it) must be same-origin.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) return false;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const site = request.headers.get("sec-fetch-site");
  return originHost === host && (site === null || site === "same-origin");
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

/**
 * Guard for admin endpoints: returns an error Response, or null when the request may proceed.
 * Writes additionally require a same-origin request.
 */
export function requireAdmin(request: Request, opts: { write: boolean }): Response | null {
  if (opts.write && !isSameOrigin(request)) {
    return json({ detail: "Cross-site request blocked." }, 403);
  }
  const config = loadConfig();
  if (!config) return json({ detail: "Admin login is not configured on this deployment." }, 503);
  if (!getSession(request, config)) {
    return json({ detail: "Your session has expired. Sign in again." }, 401);
  }
  return null;
}
