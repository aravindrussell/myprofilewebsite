# Aravind Russell V — Portfolio

A fast, static portfolio for a Test Automation Architect. Every word on the site comes from
**one file**, `content/profile.json`, which you edit through a **local-only admin page**.
Vercel serves the public site as static files: no backend, no database, nothing to patch.

- **Public site:** React 19 + TypeScript + Vite, Tailwind CSS 4, Framer Motion. Prerendered to
  static HTML at build time (readable without JavaScript, LCP under 1 s).
- **Admin + API:** Python FastAPI + Pydantic, bound to `127.0.0.1`, for local editing.
- **Production admin:** `/admin` on the live site, behind a login. Vercel functions in `api/`
  save content to **Vercel Blob** and trigger a rebuild, so edits go live in about 1–2 minutes.
- **Quality:** pytest (79 tests), Playwright with Page Object Model (160 tests incl. axe and
  API unit tests), ruff,
  mypy `--strict`, ESLint `strict-type-checked`, Prettier, Lighthouse CI (≥ 95 asserted).

## Architecture

```mermaid
flowchart LR
  subgraph dev["Your machine (ENV=dev only)"]
    Admin["/admin page<br/>(Vite dev server :5173)"] -- "/api proxy<br/>CSRF + Origin checks" --> API["FastAPI<br/>127.0.0.1:8787"]
    API -- "validate (Pydantic)<br/>atomic write + backup" --> JSON[("content/profile.json<br/>content/assets/")]
    Admin -. "postMessage draft" .-> Preview["/__preview iframe<br/>(the real site)"]
  end
  JSON -- "git commit + push" --> Git[(GitHub)]
  Git --> Vercel["Vercel build:<br/>validate → vite build → prerender"]
  Vercel --> Site["Static site<br/>HTML + JS + assets"]
```

```
models.py (Pydantic) ──gen_schema.py──▶ profile.schema.json ──gen-types.mjs──▶ src/types/profile.ts
       │                                       │
       └─ API validation on save               └─ ajv: live admin validation + build gate
```

The **Pydantic models are the single source of truth**. The JSON Schema and the TypeScript
types are generated from them, and `npm run check:types` fails if either is stale.

### Admin security

**Production (`/admin` on Vercel)**

| Layer | Guard |
| --- | --- |
| Bundle | The admin is its own page (`admin.html`), so the public site ships none of its code. A Playwright test checks the public JS contains no admin or `/api` code. |
| Login | `ADMIN_USERNAME` / `ADMIN_PASSWORD` live only in Vercel env vars and are compared server-side in constant time. A failed login is delayed. If anything is missing, or the password is under 12 characters, login is disabled (fails closed). |
| Saving | Every content endpoint needs a session; writes also need a same-origin request. Content is checked against the JSON Schema plus the same cross-field rules as the Pydantic models before it is stored. Saves carry the ETag they started from, so a stale tab can't overwrite newer content (409). |
| Session | HMAC-SHA256-signed token (`ADMIN_SESSION_SECRET`) in a `__Host-` cookie: HttpOnly, Secure, SameSite=Strict, 8-hour expiry. Rotating the secret signs everyone out. |
| CSRF | Login and logout require a same-origin `Origin` header and reject cross-site `Sec-Fetch-Site`. |
| Indexing | `noindex` meta and `X-Robots-Tag` on `/admin`; the preview iframe may only be framed by the site itself. |

**Local (`npm run dev`)**: no login; the API only accepts loopback clients.

| Layer | Guard |
| --- | --- |
| Process | The API refuses to start unless `ENV=dev`, and `app.serve` always binds to `127.0.0.1`. |
| Network | Middleware rejects non-loopback clients, unexpected `Host` headers (DNS rebinding) and `Origin` headers, and cross-site `Sec-Fetch-Site`. |
| Writes | A double-submit CSRF token (SameSite=Strict, HttpOnly cookie plus `X-CSRF-Token` header) and an `Origin` header are required. |
| Data | Pydantic with `extra="forbid"`, length, URL, date and colour constraints, and cross-field rules. |
| Uploads | Type is sniffed from magic bytes (not the header), 5 MB image / 10 MB PDF limits enforced before parsing, images re-encoded to WebP (strips EXIF and payloads, SVG rejected), PDFs with JavaScript, actions or embedded files rejected, slugified and hashed filenames. |
| Storage | Atomic writes (temp file → fsync → rename), a timestamped backup before every save (last 30 kept), and undo. |

## Folder structure

```
api/                Vercel functions for the production admin
  auth/             login, logout, session
  content/          GET/PUT content, history, restore (Vercel Blob)
  uploads/          resume PDF upload (Vercel Blob)
  _lib/             shared auth, storage, validation (not deployed as endpoints)
backend/            FastAPI app (dev only)
  app/              models, security, storage, uploads, git_status, main, serve
  tests/            pytest: validation, localhost/CSRF rules, backups, uploads
content/
  profile.json      ← all site content (edit via /admin)
  profile.schema.json   generated from backend/app/models.py
  assets/           images, OG image, uploaded resume PDF
  backups/          automatic backups (git-ignored)
frontend/
  src/site/         public site (sections, components)
  src/admin/        admin editor (dev only)
  src/lib/          content, SEO, colour, date and font helpers
  plugins/          Vite plugin: head tags, fonts, assets, sitemap, robots
  scripts/          validate-content, prerender, gen-types
  e2e/              Playwright: pages/, components/, fixtures/, tests/{public,admin}
scripts/            setup, dev runner, schema + image generators
vercel.json         build settings + security headers
```

## Setup

Prerequisites: **Node 20+**, **Python 3.12+**, Git. [`uv`](https://docs.astral.sh/uv/) is
used if installed; otherwise setup falls back to `venv` + pip.

```bash
npm run setup        # creates backend/.venv, installs Python + npm dependencies
cp .env.example .env # optional: VITE_FORMSPREE_ID, VITE_SITE_URL
npx --prefix frontend playwright install chromium   # once, for e2e tests
```

`make` targets mirror the npm scripts (`make dev`, `make test`, …) where `make` is
available. On Windows without `make`, use the npm scripts or `scripts/dev.ps1`.

## Run

```bash
npm run dev
```

| URL | What |
| --- | --- |
| http://localhost:5173 | The site, with hot reload |
| http://localhost:5173/admin | Content editor |
| http://127.0.0.1:8787/api/health | API health check |

## Editing content

1. Open **/admin**. Each tab edits one part of `profile.json`. You can add, edit, delete,
   drag to reorder (or focus the ⠿ handle and use Space + arrow keys, or use ↑/↓), and
   show/hide items and whole sections.
2. The **live preview** on the right is the real site rendering your draft. Switch between
   Mobile, Tablet and Desktop widths.
3. Errors show inline as you type. Rules that span several fields (date order, alt text,
   unique ids) are checked on save.
4. **Save** (or Ctrl+S) writes `content/profile.json` and keeps a backup.
   **Undo last save** restores the newest backup. Undo is itself undoable.
5. **Import / Export JSON** for bulk edits. Imports are validated before they're loaded.
6. Open the **Publish** tab: it shows the git status of `content/` and the commands to run:

```bash
npm run check                               # lint, types, schema freshness, API tests, build
git add content
git commit -m "content: update portfolio"
git push                                    # Vercel redeploys automatically
```

**Resume button:** set *Profile → Resume* to a link (currently the OneDrive PDF) or upload a
PDF, which is then served from `/content/assets/…pdf`.

**Contact form:** set `VITE_FORMSPREE_ID` (locally in `.env`, on Vercel as an environment
variable). Without it, the Contact section shows email, LinkedIn and GitHub buttons instead.

**Changing the schema:** edit `backend/app/models.py`, then run `npm run gen:types`.

**Regenerating the OG image and touch icon** after a name or accent change:
`node scripts/py.mjs ../scripts/make_images.py`.

### Editing on the live site

Open `https://<your-site>/admin`, sign in, edit, and **Save**:

1. The content is validated and stored in Vercel Blob at `content/<env>/profile.json`
   (`<env>` is `production` or `preview`, so preview deployments never touch live content).
   The version it replaces is kept under `content/<env>/history/` (last 30), which is what
   **Undo last save** restores.
2. The save calls the Vercel Deploy Hook. The build runs `scripts/pull-content.mjs`, which
   writes the saved content over `content/profile.json` before building, so the prerendered
   HTML, SEO tags and sitemap all reflect it.
3. If Blob can't be reached during a build, the build fails and the current site stays live
   (rather than deploying the older git copy over your edits).

**Resume PDF:** in *Profile → Resume*, choose *An uploaded PDF* and pick the file (up to 4 MB,
because Vercel functions accept 4.5 MB bodies). It gets the same checks as local uploads (real
PDF, no scripts, actions or embedded files) and a content-addressed name, and is stored in Blob
at `assets/<env>/`. **Save** to publish it: the build copies every referenced upload into the
site, so visitors download it from Vercel's CDN at `/content/assets/<name>.pdf`. (Image uploads
are still local-dev only, because they're re-encoded to WebP with Python.)

**Keeping git in sync:** once you save from the live site, Blob (not git) is the master copy.
To bring it back into the repo, use **Export JSON** in the admin, replace `content/profile.json`
with it, and commit (plus any uploaded PDF it references, downloaded from the live site). Editing locally and pushing does **not** override Blob content; save it
through the live admin (Import JSON → Save) if you want a local edit to go live.

## Build and preview

```bash
npm run build      # validate content → vite build → SSR prerender → frontend/dist
npm run preview    # serves the build at http://localhost:4173 (404s like Vercel)
```

## Tests

```bash
npm run test:api     # pytest
npm run test:e2e     # Playwright: builds + previews the site, starts an isolated admin stack
npm run lighthouse   # Lighthouse CI, asserts ≥ 0.95 in all four categories (mobile)
npm run lint && npm run typecheck
```

The Playwright suite uses the **Page Object Model**:

- `e2e/pages/`: `HomePage`, `AdminPage` (extending `BasePage`)
- `e2e/components/`: `NavBar`, `SortableListEditor`, `PreviewFrame`
- `e2e/fixtures/`: a custom `test` that injects page objects, an axe builder and a
  `ContentStore` for arranging and asserting on the content file
- `e2e/tests/public`: runs against the **production build** (desktop and Pixel 7), including
  the production `/admin` login (auth endpoints mocked with `support/auth-mock.ts`)
- `e2e/tests/api`: unit tests for the Vercel functions in `api/`, called in-process
- `e2e/tests/admin`: runs against an isolated stack (ports 5174/8788) using a throwaway copy
  of `content/`, reset before every test. Your real `profile.json` is never touched.

## Deploy to Vercel

1. Push this repo to GitHub and **Import Project** in Vercel. Keep the root directory as the
   repo root.
2. `vercel.json` already sets the install command (`npm ci && npm --prefix frontend ci`), the
   build command (`node scripts/pull-content.mjs && npm --prefix frontend run build`), the
   output (`frontend/dist`), the admin routes and functions, plus
   security headers (CSP, HSTS, nosniff, Referrer-Policy, Permissions-Policy) and caching.
3. Environment variables (optional): `VITE_SITE_URL` (e.g. `https://your-domain`) and
   `VITE_FORMSPREE_ID`.
4. For the production admin, set `ADMIN_USERNAME`, `ADMIN_PASSWORD` (12+ characters) and
   `ADMIN_SESSION_SECRET` (32+ random characters, e.g. `openssl rand -base64 48`), then
   redeploy. Without them `/admin` shows "not configured" and nobody can sign in.
5. To save from the live admin: **Storage → Create → Blob**, choose **Private** access and
   connect it to the project (this adds `BLOB_READ_WRITE_TOKEN`). Then **Settings → Git →
   Deploy Hooks**: create a hook for `main` and set its URL as `DEPLOY_HOOK_URL` (Production).
6. Each push to `main` redeploys. If `profile.json` is invalid, the build fails and the
   current site stays live.

The live site is `aravindrussellv.vercel.app` (Vercel project name `aravindrussellv`). To reuse it, connect this repo to that Vercel
project instead of creating a new one.

## Environment variables

| Variable | Where | Purpose |
| --- | --- | --- |
| `VITE_SITE_URL` | build | Canonical, OG and sitemap URLs (falls back to `seo.siteUrl`) |
| `VITE_FORMSPREE_ID` | build | Enables the contact form |
| `ENV` | API | Must be `dev` or the API refuses to start |
| `API_PORT` / `WEB_PORT` | dev | Default 8787 / 5173 |
| `CONTENT_DIR` | dev/tests | Point the API and Vite at another content folder |
| `ADMIN_USERNAME` | Vercel (runtime) | Production admin login name |
| `ADMIN_PASSWORD` | Vercel (runtime) | Production admin password, 12+ characters |
| `ADMIN_SESSION_SECRET` | Vercel (runtime) | 32+ random characters used to sign session cookies |
| `BLOB_READ_WRITE_TOKEN` | Vercel (build + runtime) | Added automatically when you connect a Blob store to the project |
| `ADMIN_BLOB_ACCESS` | Vercel (build + runtime) | `private` (default) or `public`; must match the Blob store's access type |
| `DEPLOY_HOOK_URL` | Vercel (runtime) | Deploy Hook for `main` (Settings → Git → Deploy Hooks). Without it, saves are stored but go live only on the next deploy |

Admin secrets live only in Vercel's environment variables, never in git or the browser bundle.
`.env` files are git-ignored.
