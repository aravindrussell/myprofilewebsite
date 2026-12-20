import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import { SESSION_COOKIE, createToken } from "../../../../api/_lib/auth.ts";
import { MAX_HISTORY } from "../../../../api/_lib/content.ts";
import { setStoreForTests } from "../../../../api/_lib/store.ts";
import { validateContent } from "../../../../api/_lib/validate.ts";
import { GET as getContent, PUT as putContent } from "../../../../api/content/index.ts";
import { GET as getHistory } from "../../../../api/content/history.ts";
import { POST as restore } from "../../../../api/content/restore.ts";
import { MemoryStore } from "../../support/memory-store";
import { SEED_CONTENT_DIR } from "../../support/env";
import type { PortfolioContent } from "../../../src/types/profile";

/** Unit tests for the production content API (Vercel functions) with an in-memory Blob store. */
const HOST = "portfolio.example";
const ORIGIN = `https://${HOST}`;
const ENV = {
  ADMIN_USERNAME: "owner",
  ADMIN_PASSWORD: "correct horse battery",
  ADMIN_SESSION_SECRET: "s".repeat(48),
  VERCEL_ENV: "production",
};
const CURRENT = "content/production/profile.json";
const HISTORY = "content/production/history/";
const COOKIE = `${SESSION_COOKIE}=${createToken(ENV.ADMIN_USERNAME, ENV.ADMIN_SESSION_SECRET)}`;

const seed = () =>
  JSON.parse(readFileSync(join(SEED_CONTENT_DIR, "profile.json"), "utf8")) as PortfolioContent;

/** Array element that must exist (keeps the tests free of non-null assertions). */
function at<T>(items: T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`No item at index ${String(index)}`);
  return item;
}

function edited(mutate: (c: PortfolioContent) => void): PortfolioContent {
  const c = seed();
  mutate(c);
  return c;
}

function req(
  method: string,
  path: string,
  body?: unknown,
  opts: { cookie?: string | null; origin?: string } = {},
): Request {
  const cookie = opts.cookie === undefined ? COOKIE : opts.cookie;
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: {
      host: HOST,
      origin: opts.origin ?? ORIGIN,
      "content-type": "application/json",
      ...(cookie && { cookie }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
}

async function save(content: unknown, etag: string | null) {
  const res = await putContent(req("PUT", "/api/content", { content, etag }));
  return { res, body: (await res.json()) as Record<string, unknown> };
}

let store: MemoryStore;
let hookCalls: string[];
const realFetch = globalThis.fetch;

test.describe("Admin content API", () => {
  test.beforeEach(() => {
    Object.assign(process.env, ENV);
    store = new MemoryStore();
    setStoreForTests(store);
    hookCalls = [];
  });
  test.afterEach(() => {
    for (const key of [...Object.keys(ENV), "DEPLOY_HOOK_URL"]) {
      Reflect.deleteProperty(process.env, key);
    }
    setStoreForTests(null);
    globalThis.fetch = realFetch;
  });

  function stubDeployHook(status = 201) {
    process.env.DEPLOY_HOOK_URL = "https://api.vercel.com/v1/integrations/deploy/prj_x/abc";
    globalThis.fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      hookCalls.push(`${init?.method ?? "GET"} ${url}`);
      return Promise.resolve(new Response("{}", { status }));
    };
  }

  test.describe("access", () => {
    test("every endpoint needs a session", async () => {
      for (const res of [
        await getContent(req("GET", "/api/content", undefined, { cookie: null })),
        await putContent(req("PUT", "/api/content", { content: seed() }, { cookie: null })),
        await getHistory(req("GET", "/api/content/history", undefined, { cookie: null })),
        await restore(req("POST", "/api/content/restore", { name: "x" }, { cookie: null })),
      ]) {
        expect(res.status).toBe(401);
      }
      expect(store.docs.size).toBe(0);
    });

    test("writes from another site are blocked even with a session cookie", async () => {
      const opts = { origin: "https://evil.example" };
      expect((await putContent(req("PUT", "/api/content", { content: seed() }, opts))).status).toBe(
        403,
      );
      expect((await restore(req("POST", "/api/content/restore", { name: "x" }, opts))).status).toBe(
        403,
      );
      expect(store.docs.size).toBe(0);
    });
  });

  test.describe("GET /api/content", () => {
    test("returns nulls before the first save (the editor then uses the built content)", async () => {
      const res = await getContent(req("GET", "/api/content"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ content: null, etag: null });
    });

    test("returns the saved content and its ETag", async () => {
      const { body } = await save(seed(), null);
      const res = await getContent(req("GET", "/api/content"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ content: seed(), etag: body.etag });
    });
  });

  test.describe("PUT /api/content", () => {
    test("first save creates the current version for this environment", async () => {
      const { res, body } = await save(seed(), null);
      expect(res.status).toBe(200);
      expect(body).toMatchObject({ backup: null, published: "not-configured" });
      expect(store.json(CURRENT)).toEqual(seed());
    });

    test("preview deployments write to their own folder", async () => {
      process.env.VERCEL_ENV = "preview";
      await save(seed(), null);
      expect(store.json("content/preview/profile.json")).toEqual(seed());
      expect(store.json(CURRENT)).toBeUndefined();
    });

    test("keeps the replaced version in history", async () => {
      const first = await save(seed(), null);
      const changed = edited((c) => (c.profile.headline = "New headline"));
      const second = await save(changed, first.body.etag as string);
      expect(second.res.status).toBe(200);
      expect(store.json(CURRENT)).toEqual(changed);
      const backup = second.body.backup as string;
      expect(store.json(HISTORY + backup)).toEqual(seed());
    });

    test("rejects a save based on an outdated version (409), changing nothing", async () => {
      const first = await save(seed(), null);
      await save(
        edited((c) => (c.profile.headline = "From tab A")),
        first.body.etag as string,
      );
      const stale = await save(
        edited((c) => (c.profile.headline = "From tab B")),
        first.body.etag as string,
      );
      expect(stale.res.status).toBe(409);
      expect((store.json(CURRENT) as PortfolioContent).profile.headline).toBe("From tab A");
    });

    test("rejects a 'first' save when content already exists (409)", async () => {
      await save(seed(), null);
      expect((await save(seed(), null)).res.status).toBe(409);
    });

    test("rejects invalid content with field paths (422)", async () => {
      const { res, body } = await save(
        edited((c) => (c.profile.name = "")),
        null,
      );
      expect(res.status).toBe(422);
      expect(body.errors).toContainEqual(expect.objectContaining({ path: "/profile/name" }));
      expect(store.docs.size).toBe(0);
    });

    test("rejects a body without content", async () => {
      expect((await save(undefined, null)).res.status).toBe(422);
    });

    test("triggers the deploy hook after saving", async () => {
      stubDeployHook();
      const { body } = await save(seed(), null);
      expect(body.published).toBe("triggered");
      expect(hookCalls).toEqual([`POST ${process.env.DEPLOY_HOOK_URL ?? ""}`]);
    });

    test("reports a failed deploy hook but keeps the save", async () => {
      stubDeployHook(500);
      const { res, body } = await save(seed(), null);
      expect(res.status).toBe(200);
      expect(body.published).toBe("failed");
      expect(store.json(CURRENT)).toEqual(seed());
    });

    test("ignores a DEPLOY_HOOK_URL that isn't a Vercel hook", async () => {
      stubDeployHook();
      process.env.DEPLOY_HOOK_URL = "https://example.com/hook";
      expect((await save(seed(), null)).body.published).toBe("not-configured");
      expect(hookCalls).toEqual([]);
    });
  });

  test.describe("history and restore", () => {
    async function saveVersions(n: number): Promise<string> {
      let etag: string | null = null;
      for (let i = 0; i < n; i++) {
        const { body } = await save(
          edited((c) => (c.profile.headline = `Version ${String(i)}`)),
          etag,
        );
        etag = body.etag as string;
      }
      return etag as string;
    }

    test("lists saved versions newest first", async () => {
      await saveVersions(3);
      const res = await getHistory(req("GET", "/api/content/history"));
      const list = (await res.json()) as { name: string; created_at: string }[];
      expect(list).toHaveLength(2);
      const headlines = list.map(
        (e) => (store.json(HISTORY + e.name) as PortfolioContent).profile.headline,
      );
      expect(headlines).toEqual(["Version 1", "Version 0"]);
    });

    test(`keeps only the last ${String(MAX_HISTORY)} versions`, async () => {
      await saveVersions(MAX_HISTORY + 3);
      const list = (await (await getHistory(req("GET", "/api/content/history"))).json()) as {
        name: string;
      }[];
      expect(list).toHaveLength(MAX_HISTORY);
      const oldest = store.json(HISTORY + (list.at(-1)?.name ?? "")) as PortfolioContent;
      expect(oldest.profile.headline).toBe("Version 2");
    });

    test("restore makes a version current and keeps the replaced one (undoable)", async () => {
      stubDeployHook();
      await saveVersions(2);
      const [latest] = (await (await getHistory(req("GET", "/api/content/history"))).json()) as {
        name: string;
      }[];
      const res = await restore(req("POST", "/api/content/restore", { name: latest?.name }));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ restored: latest?.name, published: "triggered" });
      expect((store.json(CURRENT) as PortfolioContent).profile.headline).toBe("Version 0");

      const after = (await (await getHistory(req("GET", "/api/content/history"))).json()) as {
        name: string;
      }[];
      expect(
        (store.json(HISTORY + (after[0]?.name ?? "")) as PortfolioContent).profile.headline,
      ).toBe("Version 1");
    });

    for (const name of ["missing.json", "../profile.json", "../../production/profile.json", 42]) {
      test(`restore rejects unknown or unsafe name ${JSON.stringify(name)}`, async () => {
        await saveVersions(2);
        const res = await restore(req("POST", "/api/content/restore", { name }));
        expect(res.status).toBe(404);
      });
    }
  });
});

test.describe("Server-side validation (mirrors backend/app/models.py)", () => {
  test("the real content is valid", () => {
    expect(validateContent(seed())).toEqual([]);
  });

  const cases: [string, (c: PortfolioContent) => void, string][] = [
    [
      "duplicate project ids",
      (c) => c.projects.push(structuredClone(at(c.projects, 0))),
      "Duplicate project id",
    ],
    [
      "end date before start date",
      (c) => {
        at(c.experience, 0).start = "2020-05";
        at(c.experience, 0).end = "2019-01";
      },
      "end date is before start date",
    ],
    [
      "hero not first",
      (c) => c.sections.push(at(c.sections.splice(0, 1), 0)),
      "The hero section must come first",
    ],
    ["a section missing", (c) => c.sections.pop(), "Sections must list each section exactly once"],
    [
      "resume mode 'url' without a URL",
      (c) => {
        c.profile.resume.mode = "url";
        c.profile.resume.url = "";
      },
      "no URL is set",
    ],
    [
      "photo without alt text",
      (c) => {
        c.profile.photo = "assets/me.webp";
        c.profile.photoAlt = "";
      },
      "Photo needs alt text",
    ],
    ["unknown property", (c) => Object.assign(c, { extra: 1 }), "must NOT have additional"],
  ];
  for (const [name, mutate, message] of cases) {
    test(`rejects ${name}`, () => {
      const issues = validateContent(edited(mutate));
      expect(issues.map((i) => i.message).join("\n")).toContain(message);
    });
  }
});
