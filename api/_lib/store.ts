// Storage for the production admin's content, backed by Vercel Blob. Kept behind a small
// interface so the handlers can be unit-tested with an in-memory store.
import {
  BlobPreconditionFailedError,
  del,
  get,
  list,
  put,
  type BlobAccessType,
} from "@vercel/blob";

export interface StoredDoc {
  text: string;
  etag: string;
}

export interface StoredItem {
  pathname: string;
  uploadedAt: Date;
  size: number;
}

/** The document changed (or appeared) since the caller read it. */
export class ConflictError extends Error {}

export interface ContentBlobStore {
  read(pathname: string): Promise<StoredDoc | null>;
  /**
   * Writes `text`. With `ifMatch` the write only succeeds if the stored ETag still matches; with
   * `ifMatch: null` it only succeeds if nothing is stored yet. Throws ConflictError otherwise.
   */
  write(
    pathname: string,
    text: string,
    opts: { ifMatch: string | null },
  ): Promise<{ etag: string }>;
  /** Unconditional write (history copies). */
  writeNew(pathname: string, text: string): Promise<void>;
  /** Binary files (uploads); overwriting is fine because names are content-addressed. */
  putFile(pathname: string, body: Uint8Array, contentType: string): Promise<void>;
  list(prefix: string): Promise<StoredItem[]>;
  remove(pathnames: string[]): Promise<void>;
}

/** ADMIN_BLOB_ACCESS must match the store type chosen in Vercel ("private" by default). */
export function blobAccess(env: NodeJS.ProcessEnv = process.env): BlobAccessType {
  return env.ADMIN_BLOB_ACCESS === "public" ? "public" : "private";
}

export function vercelBlobStore(access: BlobAccessType = blobAccess()): ContentBlobStore {
  const common = {
    access,
    contentType: "application/json; charset=utf-8",
    addRandomSuffix: false,
    cacheControlMaxAge: 60,
  } as const;

  return {
    async read(pathname) {
      // useCache: false reads from origin storage, so a save is visible immediately.
      const res = await get(pathname, { access, useCache: false });
      if (res?.statusCode !== 200) return null;
      return { text: await new Response(res.stream).text(), etag: res.blob.etag };
    },
    async write(pathname, text, { ifMatch }) {
      if (ifMatch === null && (await this.read(pathname))) throw new ConflictError();
      try {
        const res = await put(pathname, text, {
          ...common,
          ...(ifMatch === null ? { allowOverwrite: false } : { ifMatch }),
        });
        return { etag: res.etag };
      } catch (e) {
        if (e instanceof BlobPreconditionFailedError) throw new ConflictError();
        throw e;
      }
    },
    async writeNew(pathname, text) {
      await put(pathname, text, { ...common, allowOverwrite: true });
    },
    async putFile(pathname, body, contentType) {
      await put(pathname, Buffer.from(body), {
        access,
        contentType,
        addRandomSuffix: false,
        allowOverwrite: true,
      });
    },
    async list(prefix) {
      const items: StoredItem[] = [];
      let cursor: string | undefined;
      do {
        const page = await list({ prefix, ...(cursor && { cursor }) });
        for (const b of page.blobs) {
          items.push({ pathname: b.pathname, uploadedAt: b.uploadedAt, size: b.size });
        }
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return items;
    },
    async remove(pathnames) {
      if (pathnames.length) await del(pathnames);
    },
  };
}

let override: ContentBlobStore | null = null;
let defaultStore: ContentBlobStore | null = null;

export function getStore(): ContentBlobStore {
  if (override) return override;
  defaultStore ??= vercelBlobStore();
  return defaultStore;
}

/** Tests only: replace the Blob-backed store (null restores it). */
export function setStoreForTests(store: ContentBlobStore | null): void {
  override = store;
}
