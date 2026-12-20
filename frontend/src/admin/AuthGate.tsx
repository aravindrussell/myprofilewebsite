import { useEffect, useState, type ReactNode, type SubmitEvent } from "react";
import { getSession, login, logout, type SessionState } from "./auth";

/**
 * Production only: shows a login form until /api/auth/session confirms a session, then renders
 * the admin. The server enforces access; this gate only decides what to show.
 */
export function AuthGate({ children }: { children: (onLogout: () => void) => ReactNode }) {
  const [state, setState] = useState<SessionState | { status: "loading" }>({ status: "loading" });

  useEffect(() => {
    document.title = "Admin login · Portfolio";
    getSession()
      .then(setState)
      .catch(() => {
        setState({ status: "unconfigured", message: "Could not reach the login service." });
      });
  }, []);

  async function signOut() {
    await logout().catch(() => undefined);
    setState({ status: "anonymous" });
  }

  if (state.status === "loading") return <p className="p-8 font-mono text-muted">Loading…</p>;
  if (state.status === "authenticated") return <>{children(() => void signOut())}</>;
  return (
    <LoginForm
      unavailable={state.status === "unconfigured" ? state.message : null}
      onLogin={(username) => {
        setState({ status: "authenticated", username });
      }}
    />
  );
}

function LoginForm({
  unavailable,
  onLogin,
}: {
  unavailable: string | null;
  onLogin: (username: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const text = (name: string) => {
        const v = data.get(name);
        return typeof v === "string" ? v : "";
      };
      onLogin(await login(text("username"), text("password")));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed.");
      setBusy(false);
    }
  }

  const field =
    "mt-1.5 block w-full rounded-lg border border-line bg-bg px-3.5 py-2.5 text-fg focus:border-accent focus:outline-none";

  return (
    <main className="flex min-h-screen items-center justify-center bg-bg px-4 text-fg">
      <form
        onSubmit={(e) => void submit(e)}
        className="w-full max-w-sm space-y-4 card p-6"
        aria-labelledby="login-heading"
        data-testid="login-form"
      >
        <p className="font-mono font-bold">
          admin<span className="text-accent">_</span>
        </p>
        <h1 id="login-heading" className="text-2xl font-semibold tracking-tight">
          Sign in
        </h1>
        {unavailable && (
          <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm">
            {unavailable}
          </p>
        )}
        <label className="block text-sm font-medium">
          Username
          <input
            name="username"
            required
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={200}
            className={field}
          />
        </label>
        <label className="block text-sm font-medium">
          Password
          <input
            name="password"
            type="password"
            required
            autoComplete="current-password"
            maxLength={500}
            className={field}
          />
        </label>
        {error && (
          <p
            role="alert"
            className="text-sm text-red-600 dark:text-red-400"
            data-testid="login-error"
          >
            {error}
          </p>
        )}
        <button
          type="submit"
          className="btn-primary w-full"
          disabled={busy || unavailable !== null}
        >
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}
