import { ConflictError, type ContentBlobStore, type StoredDoc } from "../../../api/_lib/store.ts";

/** In-memory stand-in for Vercel Blob with the same ETag semantics, for the API unit tests. */
export class MemoryStore implements ContentBlobStore {
  readonly docs = new Map<string, StoredDoc & { at: Date }>();
  private n = 0;
  private clock = Date.UTC(2026, 0, 1);

  private save(pathname: string, text: string) {
    const etag = `"e${String(++this.n)}"`;
    this.docs.set(pathname, { text, etag, at: new Date((this.clock += 1000)) });
    return { etag };
  }

  read(pathname: string) {
    const d = this.docs.get(pathname);
    return Promise.resolve(d ? { text: d.text, etag: d.etag } : null);
  }

  write(pathname: string, text: string, { ifMatch }: { ifMatch: string | null }) {
    const current = this.docs.get(pathname);
    const ok = ifMatch === null ? !current : current?.etag === ifMatch;
    return ok ? Promise.resolve(this.save(pathname, text)) : Promise.reject(new ConflictError());
  }

  writeNew(pathname: string, text: string) {
    this.save(pathname, text);
    return Promise.resolve();
  }

  /** Uploaded files, stored as raw bytes. */
  readonly files = new Map<string, { body: Uint8Array; contentType: string }>();

  putFile(pathname: string, body: Uint8Array, contentType: string) {
    this.files.set(pathname, { body, contentType });
    return Promise.resolve();
  }

  list(prefix: string) {
    return Promise.resolve(
      [...this.docs]
        .filter(([p]) => p.startsWith(prefix))
        .map(([pathname, d]) => ({ pathname, uploadedAt: d.at, size: d.text.length })),
    );
  }

  remove(pathnames: string[]) {
    for (const p of pathnames) this.docs.delete(p);
    return Promise.resolve();
  }

  json(pathname: string): unknown {
    const d = this.docs.get(pathname);
    return d ? (JSON.parse(d.text) as unknown) : undefined;
  }
}
