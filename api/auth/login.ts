import {
  checkCredentials,
  createToken,
  isSameOrigin,
  json,
  loadConfig,
  sessionCookie,
} from "../_lib/auth.js";

/** Slows down password guessing (functions are stateless, so there is no lockout counter yet). */
export const FAILURE_DELAY_MS = 600;

const delay = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** POST /api/auth/login  { username, password } → sets the session cookie. */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) return json({ detail: "Cross-site request blocked." }, 403);

  const config = loadConfig();
  if (!config) return json({ detail: "Admin login is not configured on this deployment." }, 503);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ detail: "Expected a JSON body." }, 400);
  }
  const { username, password } = (body ?? {}) as {
    username?: unknown;
    password?: unknown;
  };
  if (typeof username !== "string" || typeof password !== "string") {
    return json({ detail: "Username and password are required." }, 400);
  }

  if (!checkCredentials(config, username.trim(), password)) {
    await delay(FAILURE_DELAY_MS);
    return json({ detail: "Incorrect username or password." }, 401);
  }

  return json({ authenticated: true, username: config.username }, 200, {
    "Set-Cookie": sessionCookie(createToken(config.username, config.secret)),
  });
}
