/** Client for the production admin's login endpoints (Vercel functions under /api/auth). */

export type SessionState =
  | { status: "authenticated"; username: string }
  | { status: "anonymous" }
  | { status: "unconfigured"; message: string };

interface AuthBody {
  authenticated?: boolean;
  username?: string;
  detail?: string;
}

async function body(res: Response): Promise<AuthBody> {
  return (await res.json().catch(() => ({}))) as AuthBody;
}

export async function getSession(): Promise<SessionState> {
  const res = await fetch("/api/auth/session", { credentials: "same-origin" });
  const data = await body(res);
  if (res.ok && data.authenticated && data.username) {
    return { status: "authenticated", username: data.username };
  }
  if (res.status === 503) {
    return { status: "unconfigured", message: data.detail ?? "Admin login is not configured." };
  }
  return { status: "anonymous" };
}

/** Resolves with the username, or rejects with a message to show the user. */
export async function login(username: string, password: string): Promise<string> {
  const res = await fetch("/api/auth/login", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const data = await body(res);
  if (res.ok && data.username) return data.username;
  throw new Error(data.detail ?? `Login failed (${res.status}).`);
}

export async function logout(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
}
