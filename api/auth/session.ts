import { getSession, json, loadConfig } from "../_lib/auth.js";

/** GET /api/auth/session → 200 { authenticated, username } or 401. */
export function GET(request: Request): Response {
  const config = loadConfig();
  if (!config) {
    return json({ authenticated: false, detail: "Admin login is not configured." }, 503);
  }
  const session = getSession(request, config);
  return session
    ? json({ authenticated: true, username: session.sub })
    : json({ authenticated: false }, 401);
}
