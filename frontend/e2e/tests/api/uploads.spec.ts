import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import { SESSION_COOKIE, createToken } from "../../../../api/_lib/auth.ts";
import { setStoreForTests } from "../../../../api/_lib/store.ts";
import { MAX_PDF_BYTES, safeStem } from "../../../../api/_lib/uploads.ts";
import { POST as uploadResume } from "../../../../api/uploads/resume.ts";
import { pullContent } from "../../../../scripts/pull-content.mjs";
import { MemoryStore } from "../../support/memory-store";
import { SEED_CONTENT_DIR } from "../../support/env";
import type { PortfolioContent } from "../../../src/types/profile";

/** Resume upload (Vercel function) and the build step that copies uploads into the site. */
const HOST = "portfolio.example";
const ORIGIN = `https://${HOST}`;
const ENV = {
  ADMIN_USERNAME: "owner",
  ADMIN_PASSWORD: "correct horse battery",
  ADMIN_SESSION_SECRET: "s".repeat(48),
  VERCEL_ENV: "production",
};
const COOKIE = `${SESSION_COOKIE}=${createToken(ENV.ADMIN_USERNAME, ENV.ADMIN_SESSION_SECRET)}`;

/** Smallest file the checks accept as a PDF. */
const pdf = (body = "1 0 obj << /Type /Catalog >> endobj") =>
  Buffer.from(`%PDF-1.7\n${body}\ntrailer << /Root 1 0 R >>\n%%EOF\n`, "latin1");

function uploadRequest(
  file: { name: string; body: Buffer; type?: string } | null,
  opts: { cookie?: string | null; origin?: string; contentLength?: string } = {},
): Request {
  const form = new FormData();
  if (file) {
    form.append(
      "file",
      new File([new Uint8Array(file.body)], file.name, { type: file.type ?? "application/pdf" }),
    );
  }
  const cookie = opts.cookie === undefined ? COOKIE : opts.cookie;
  return new Request(`${ORIGIN}/api/uploads/resume`, {
    method: "POST",
    headers: {
      host: HOST,
      origin: opts.origin ?? ORIGIN,
      ...(cookie && { cookie }),
      ...(opts.contentLength && { "content-length": opts.contentLength }),
    },
    body: form,
  });
}

let store: MemoryStore;

test.describe("POST /api/uploads/resume", () => {
  test.beforeEach(() => {
    Object.assign(process.env, ENV);
    store = new MemoryStore();
    setStoreForTests(store);
  });
  test.afterEach(() => {
    for (const key of Object.keys(ENV)) Reflect.deleteProperty(process.env, key);
    setStoreForTests(null);
  });

  test("stores a PDF in Blob under a content-addressed name", async () => {
    const res = await uploadResume(uploadRequest({ name: "My Resume (v2).PDF", body: pdf() }));
    expect(res.status).toBe(200);
    const { path } = (await res.json()) as { path: string };
    expect(path).toMatch(/^assets\/my-resume-v2-[0-9a-f]{10}\.pdf$/);
    const stored = store.files.get(`assets/production/${path.slice("assets/".length)}`);
    expect(stored?.contentType).toBe("application/pdf");
    expect(Buffer.from(stored?.body ?? []).equals(pdf())).toBe(true);
  });

  test("the same file always gets the same name; a changed file a new one", async () => {
    const name = async (body: Buffer) =>
      (
        (await (await uploadResume(uploadRequest({ name: "cv.pdf", body }))).json()) as {
          path: string;
        }
      ).path;
    expect(await name(pdf())).toBe(await name(pdf()));
    expect(await name(pdf("2 0 obj << >> endobj"))).not.toBe(await name(pdf()));
  });

  test("needs a session and a same-origin request", async () => {
    const file = { name: "cv.pdf", body: pdf() };
    expect((await uploadResume(uploadRequest(file, { cookie: null }))).status).toBe(401);
    expect(
      (await uploadResume(uploadRequest(file, { origin: "https://evil.example" }))).status,
    ).toBe(403);
    expect(store.files.size).toBe(0);
  });

  for (const [name, body] of [
    ["a PNG renamed to .pdf", Buffer.from("\x89PNG\r\n\x1a\n....", "latin1")],
    ["a truncated PDF (no %%EOF)", Buffer.from("%PDF-1.7\n1 0 obj << >> endobj\n", "latin1")],
    ["a PDF with JavaScript", pdf("1 0 obj << /S /JavaScript /JS (app.alert(1)) >> endobj")],
    ["a PDF that launches a program", pdf("1 0 obj << /S /Launch /F (cmd.exe) >> endobj")],
    ["a PDF with an embedded file", pdf("1 0 obj << /Type /EmbeddedFile >> endobj")],
    ["a PDF with an open action", pdf("1 0 obj << /OpenAction 2 0 R >> endobj")],
  ] as const) {
    test(`rejects ${name}`, async () => {
      const res = await uploadResume(uploadRequest({ name: "cv.pdf", body }));
      expect(res.status).toBe(422);
      expect(store.files.size).toBe(0);
    });
  }

  test("rejects files over the limit", async () => {
    const big = pdf("x".repeat(MAX_PDF_BYTES));
    const res = await uploadResume(uploadRequest({ name: "cv.pdf", body: big }));
    expect([413, 422]).toContain(res.status);
    expect(((await res.json()) as { detail: string }).detail).toContain("at most 4 MB");
    // A declared Content-Length over the limit is refused before the body is read.
    const declared = uploadRequest(
      { name: "cv.pdf", body: pdf() },
      { contentLength: String(MAX_PDF_BYTES * 2) },
    );
    expect((await uploadResume(declared)).status).toBe(413);
    expect(store.files.size).toBe(0);
  });

  test("rejects a request without a file", async () => {
    expect((await uploadResume(uploadRequest(null))).status).toBe(400);
  });

  test("file names are slugified like the local API", () => {
    expect(safeStem("../../Evil Name (v2).PDF")).toBe("evil-name-v2");
    expect(safeStem("C:\\Users\\me\\CV Final.pdf")).toBe("cv-final");
    expect(safeStem("....pdf")).toBe("file");
    expect(safeStem(`${"a".repeat(60)}.pdf`)).toHaveLength(40);
  });
});

test.describe("Build step: pull-content", () => {
  let dir: string;
  const seed = () =>
    JSON.parse(readFileSync(join(SEED_CONTENT_DIR, "profile.json"), "utf8")) as PortfolioContent;

  test.beforeEach(() => {
    dir = `${mkdtempSync(join(tmpdir(), "pull-content-"))}/`;
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "profile.json"), "git copy");
    // Assets committed in git (the real content references the OG image).
    for (const asset of new Set([seed().seo.ogImage, seed().profile.photo].filter(Boolean))) {
      writeFileSync(join(dir, asset), "committed");
    }
  });
  test.afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const blob = (files: Record<string, Buffer>) => (pathname: string) =>
    Promise.resolve(files[pathname] ?? null);
  const run = (files: Record<string, Buffer>) =>
    pullContent({
      download: blob(files),
      contentDir: dir,
      env: "production",
      log: () => undefined,
    });

  test("keeps the git copy when nothing has been saved", async () => {
    expect(await run({})).toEqual({ source: "git", downloaded: [] });
    expect(readFileSync(join(dir, "profile.json"), "utf8")).toBe("git copy");
  });

  test("writes saved content and downloads the uploaded resume", async () => {
    const content = seed();
    content.profile.resume = { mode: "file", url: "", file: "assets/cv-0123456789.pdf" };
    const result = await run({
      "content/production/profile.json": Buffer.from(JSON.stringify(content)),
      "assets/production/cv-0123456789.pdf": pdf(),
    });
    expect(result).toEqual({ source: "blob", downloaded: ["assets/cv-0123456789.pdf"] });
    expect(JSON.parse(readFileSync(join(dir, "profile.json"), "utf8"))).toEqual(content);
    expect(readFileSync(join(dir, "assets", "cv-0123456789.pdf")).equals(pdf())).toBe(true);
  });

  test("doesn't download assets that are already in git", async () => {
    const content = seed();
    content.seo.ogImage = "assets/og.png";
    writeFileSync(join(dir, "assets", "og.png"), "committed");
    const result = await run({
      "content/production/profile.json": Buffer.from(JSON.stringify(content)),
    });
    expect(result.downloaded).toEqual([]);
  });

  test("fails the build when a referenced upload is missing (site stays as it is)", async () => {
    const content = seed();
    content.profile.resume = { mode: "file", url: "", file: "assets/missing.pdf" };
    await expect(
      run({ "content/production/profile.json": Buffer.from(JSON.stringify(content)) }),
    ).rejects.toThrow("missing from Blob");
  });

  test("fails the build on corrupt saved content", async () => {
    await expect(
      run({ "content/production/profile.json": Buffer.from("{nope") }),
    ).rejects.toThrow();
    expect(readFileSync(join(dir, "profile.json"), "utf8")).toBe("git copy");
  });

  test("never writes outside content/assets", async () => {
    const content = seed() as unknown as { profile: { photo: string } };
    content.profile.photo = "assets/../../../etc/x";
    await expect(
      run({ "content/production/profile.json": Buffer.from(JSON.stringify(content)) }),
    ).rejects.toThrow("bad asset path");
    expect(existsSync(join(dir, "..", "etc"))).toBe(false);
  });
});
