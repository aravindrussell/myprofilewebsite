import { clearedSessionCookie, isSameOrigin, json } from "../_lib/auth.js";

/** POST /api/auth/logout → clears the session cookie. */
export function POST(request: Request): Response {
  if (!isSameOrigin(request)) return json({ detail: "Cross-site request blocked." }, 403);
  return json({ authenticated: false }, 200, {
    "Set-Cookie": clearedSessionCookie(),
  });
}
