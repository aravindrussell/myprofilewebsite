import type { PortfolioContent } from "../types/profile";
import { content as builtContent } from "../lib/content";
import { validateDraft } from "./validation";

export interface ApiErrorItem {
  path: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly items: ApiErrorItem[] = [],
  ) {
    super(message);
  }
}

export interface BackupInfo {
  name: string;
  created_at: string;
  size: number;
}

export interface GitStatus {
  available: boolean;
  branch: string;
  changed: string[];
  diff_stat: string;
  error: string;
}

let csrfToken: Promise<string> | null = null;

function getCsrf(): Promise<string> {
  csrfToken ??= fetch("/api/csrf", { credentials: "same-origin" })
    .then((r) => r.json() as Promise<{ token: string }>)
    .then((d) => d.token);
  return csrfToken;
}

/** FastAPI 422 bodies -> flat {path, message} list (path uses the JSON field names). */
function toItems(detail: unknown): ApiErrorItem[] {
  if (!Array.isArray(detail)) return [];
  return detail.map((d: { loc?: (string | number)[]; msg?: string }) => ({
    path: "/" + (d.loc ?? []).filter((p) => p !== "body").join("/"),
    message: d.msg ?? "Invalid value",
  }));
}

async function request<T>(method: string, url: string, body?: BodyInit, json = true): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== "GET") headers["X-CSRF-Token"] = await getCsrf();
  if (body !== undefined && json) headers["Content-Type"] = "application/json";
  const res = await fetch(url, { method, headers, body, credentials: "same-origin" });
  const data: unknown = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = (data as { detail?: unknown }).detail;
    if (res.status === 403) csrfToken = null; // token may have expired with an API restart
    throw new ApiError(
      typeof detail === "string" ? detail : `Request failed (${res.status})`,
      res.status,
      toItems(detail),
    );
  }
  return data as T;
}

export interface SaveResult {
  content: PortfolioContent;
  backup?: string | null;
  /** Shown to the user after a save or restore; `warn` marks a partial success. */
  message?: string;
  warn?: boolean;
}

export interface AdminApi {
  getProfile(): Promise<PortfolioContent>;
  saveProfile(c: PortfolioContent): Promise<SaveResult>;
  validate(
    data: unknown,
  ): Promise<{ valid: boolean; errors: ApiErrorItem[]; content?: PortfolioContent }>;
  backups(): Promise<BackupInfo[]>;
  restore(name: string): Promise<SaveResult>;
  upload(kind: "image" | "resume", file: File): Promise<{ path: string }>;
  publishStatus(): Promise<GitStatus>;
}

/** Local dev: the loopback-only FastAPI (content/profile.json on disk, backups, git status). */
const devApi: AdminApi = {
  getProfile: () => request<PortfolioContent>("GET", "/api/profile"),
  saveProfile: (c: PortfolioContent) =>
    request<{ backup: string | null; content: PortfolioContent }>(
      "PUT",
      "/api/profile",
      JSON.stringify(c),
    ),
  validate: (data: unknown) =>
    request<{ valid: boolean; errors: ApiErrorItem[]; content?: PortfolioContent }>(
      "POST",
      "/api/validate",
      JSON.stringify(data),
    ),
  backups: () => request<BackupInfo[]>("GET", "/api/backups"),
  restore: (name: string) =>
    request<{ content: PortfolioContent }>(
      "POST",
      `/api/backups/${encodeURIComponent(name)}/restore`,
    ),
  upload: (kind: "image" | "resume", file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<{ path: string }>("POST", `/api/uploads/${kind}`, form, false);
  },
  publishStatus: () => request<GitStatus>("GET", "/api/publish/status"),
};

// ---- Production: Vercel functions backed by Vercel Blob ------------------------------------

type PublishState = "triggered" | "not-configured" | "failed";

const PUBLISH_MESSAGES: Record<PublishState, { message: string; warn: boolean }> = {
  triggered: {
    message: "Saved. The live site is rebuilding and will update in about 1–2 minutes.",
    warn: false,
  },
  "not-configured": {
    message:
      "Saved, but DEPLOY_HOOK_URL isn't set in Vercel, so the live site updates only on the next deploy.",
    warn: true,
  },
  failed: {
    message: "Saved, but starting the rebuild failed. Redeploy from Vercel to publish it.",
    warn: true,
  },
};

/** Matches MAX_PDF_BYTES in api/_lib/uploads.ts (Vercel caps function bodies at 4.5 MB). */
export const PROD_MAX_PDF_MB = 4;

/** ETag of the content this editor opened; sent with saves so concurrent edits are detected. */
let etag: string | null = null;

async function prodRequest<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: "same-origin",
    ...(body !== undefined && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    detail?: unknown;
    errors?: ApiErrorItem[];
  };
  if (!res.ok) {
    throw new ApiError(
      typeof data.detail === "string" ? data.detail : `Request failed (${res.status})`,
      res.status,
      data.errors ?? [],
    );
  }
  return data as T;
}

interface SavedResponse {
  content: PortfolioContent;
  etag: string;
  backup: string | null;
  published: PublishState;
}

const prodApi: AdminApi = {
  async getProfile() {
    const saved = await prodRequest<{ content: PortfolioContent | null; etag: string | null }>(
      "GET",
      "/api/content",
    );
    etag = saved.etag;
    // Nothing saved from the admin yet: start from the content the site was built with.
    return saved.content ?? structuredClone(builtContent);
  },
  async saveProfile(content) {
    const res = await prodRequest<SavedResponse>("PUT", "/api/content", { content, etag });
    etag = res.etag;
    return { content: res.content, backup: res.backup, ...PUBLISH_MESSAGES[res.published] };
  },
  validate(data) {
    const errors = Object.entries(validateDraft(data as PortfolioContent)).map(
      ([path, message]) => ({ path, message }),
    );
    return Promise.resolve(
      errors.length
        ? { valid: false, errors }
        : { valid: true, errors, content: data as PortfolioContent },
    );
  },
  backups: () => prodRequest<BackupInfo[]>("GET", "/api/content/history"),
  async restore(name) {
    const res = await prodRequest<SavedResponse>("POST", "/api/content/restore", { name });
    etag = res.etag;
    return { content: res.content, ...PUBLISH_MESSAGES[res.published] };
  },
  async upload(kind, file) {
    if (kind === "image") {
      throw new ApiError(
        "Image uploads work in local dev only for now (they're re-encoded with Python).",
        501,
      );
    }
    if (file.size > PROD_MAX_PDF_MB * 1024 * 1024) {
      throw new ApiError(`PDFs must be at most ${String(PROD_MAX_PDF_MB)} MB`, 413);
    }
    const form = new FormData();
    form.append("file", file);
    const res = await fetch("/api/uploads/resume", {
      method: "POST",
      credentials: "same-origin",
      body: form,
    });
    const data = (await res.json().catch(() => ({}))) as { path?: string; detail?: unknown };
    if (!res.ok || !data.path) {
      throw new ApiError(
        typeof data.detail === "string" ? data.detail : `Upload failed (${res.status})`,
        res.status,
      );
    }
    return { path: data.path };
  },
  publishStatus: () =>
    Promise.reject(new ApiError("Git status is only available in local dev.", 501)),
};

export const api: AdminApi = import.meta.env.DEV ? devApi : prodApi;
