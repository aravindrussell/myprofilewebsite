import { json, requireAdmin } from "../_lib/auth.js";
import { ConflictError, readCurrent, saveContent } from "../_lib/content.js";
import { validateContent } from "../_lib/validate.js";

const CONFLICT =
  "The content changed since you opened it (saved from another tab?). Export your draft, reload, and re-apply your changes.";

/**
 * GET /api/content → { content, etag } as saved, or { content: null, etag: null } before the
 * first save (the editor then starts from the content the site was built with).
 */
export async function GET(request: Request): Promise<Response> {
  const denied = requireAdmin(request, { write: false });
  if (denied) return denied;
  return json((await readCurrent()) ?? { content: null, etag: null });
}

/** PUT /api/content  { content, etag } → validates, saves, keeps history, triggers a deploy. */
export async function PUT(request: Request): Promise<Response> {
  const denied = requireAdmin(request, { write: true });
  if (denied) return denied;

  let body: { content?: unknown; etag?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ detail: "Expected a JSON body." }, 400);
  }
  const etag = typeof body.etag === "string" ? body.etag : null;
  const issues = validateContent(body.content);
  if (issues.length) return json({ detail: "The content is not valid.", errors: issues }, 422);

  try {
    return json(await saveContent(body.content, etag));
  } catch (e) {
    if (e instanceof ConflictError) return json({ detail: CONFLICT }, 409);
    throw e;
  }
}
