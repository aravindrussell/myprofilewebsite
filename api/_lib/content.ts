// Saving, history and publishing for the production admin. Layout in the Blob store:
//   content/<env>/profile.json              current content (the build reads this)
//   content/<env>/history/<timestamp>.json  the version replaced by each save (last 30 kept)
//   assets/<env>/<name>                     uploaded files (the build copies referenced ones)
// <env> is VERCEL_ENV, so preview deployments never overwrite production content.
import { randomBytes } from "node:crypto";
import { ConflictError, getStore } from "./store.js";

export const MAX_HISTORY = 30;
const HISTORY_NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-z0-9]{6}\.json$/;

export function contentEnv(env: NodeJS.ProcessEnv = process.env): string {
  return env.VERCEL_ENV ?? "development";
}
export const currentPath = () => `content/${contentEnv()}/profile.json`;
export const historyPrefix = () => `content/${contentEnv()}/history/`;
/** Uploaded files: assets/<env>/<name>, referenced from content as "assets/<name>". */
export const assetsPrefix = () => `assets/${contentEnv()}/`;

export const isHistoryName = (name: string) => HISTORY_NAME.test(name);

export type PublishState = "triggered" | "not-configured" | "failed";

export interface SaveResult {
  content: unknown;
  etag: string;
  /** History entry holding the version this save replaced. */
  backup: string | null;
  published: PublishState;
}

export { ConflictError };

export async function readCurrent(): Promise<{ content: unknown; etag: string } | null> {
  const doc = await getStore().read(currentPath());
  return doc ? { content: JSON.parse(doc.text) as unknown, etag: doc.etag } : null;
}

/**
 * Saves `content` as the current version if the stored ETag still equals `expectedEtag`
 * (null = nothing saved yet), keeps the replaced version in history and triggers a deploy.
 * Throws ConflictError when someone saved in between.
 */
export async function saveContent(
  content: unknown,
  expectedEtag: string | null,
): Promise<SaveResult> {
  const store = getStore();
  const previous = await store.read(currentPath());
  if ((previous?.etag ?? null) !== expectedEtag) throw new ConflictError();

  const text = `${JSON.stringify(content, null, 2)}\n`;
  const { etag } = await store.write(currentPath(), text, { ifMatch: expectedEtag });

  let backup: string | null = null;
  if (previous) {
    // Timestamp first so names sort chronologically; the suffix keeps same-millisecond saves apart.
    const suffix = randomBytes(6)
      .toString("base64url")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "0");
    backup = `${new Date().toISOString().replace(/[:.]/g, "-")}-${suffix.slice(0, 6)}.json`;
    await store.writeNew(historyPrefix() + backup, previous.text);
    await pruneHistory();
  }
  return { content, etag, backup, published: await triggerDeploy() };
}

export interface HistoryEntry {
  name: string;
  created_at: string;
  size: number;
}

/** Newest first, in the shape the admin's "Undo last save" expects. */
export async function listHistory(): Promise<HistoryEntry[]> {
  const prefix = historyPrefix();
  const items = await getStore().list(prefix);
  return items
    .map((i) => ({
      name: i.pathname.slice(prefix.length),
      created_at: i.uploadedAt.toISOString(),
      size: i.size,
    }))
    .filter((e) => isHistoryName(e.name))
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.name.localeCompare(a.name));
}

export async function readHistory(name: string): Promise<unknown> {
  if (!isHistoryName(name)) return null;
  const doc = await getStore().read(historyPrefix() + name);
  return doc ? (JSON.parse(doc.text) as unknown) : null;
}

async function pruneHistory(): Promise<void> {
  const old = (await listHistory()).slice(MAX_HISTORY);
  await getStore().remove(old.map((e) => historyPrefix() + e.name));
}

/** POSTs the Vercel Deploy Hook so the site rebuilds from the saved content. */
export async function triggerDeploy(env: NodeJS.ProcessEnv = process.env): Promise<PublishState> {
  const hook = env.DEPLOY_HOOK_URL ?? "";
  if (!hook.startsWith("https://api.vercel.com/")) return "not-configured";
  try {
    const res = await fetch(hook, { method: "POST" });
    return res.ok ? "triggered" : "failed";
  } catch {
    return "failed";
  }
}
