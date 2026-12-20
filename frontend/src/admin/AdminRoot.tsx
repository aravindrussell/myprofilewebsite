/**
 * Entry for /admin and /__preview. In dev it is lazy-loaded by main.tsx and talks to the
 * loopback-only API without a login. In production it is its own page (admin.html), and the
 * editor is behind a server-checked login.
 */
import { AdminApp } from "./AdminApp";
import { AuthGate } from "./AuthGate";
import { PreviewPage } from "./PreviewPage";

export default function AdminRoot({ path }: { path: string }) {
  if (path.startsWith("/__preview")) return <PreviewPage />;
  if (import.meta.env.DEV) return <AdminApp />;
  return <AuthGate>{(onLogout) => <AdminApp onLogout={onLogout} />}</AuthGate>;
}
