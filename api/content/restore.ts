import { json, requireAdmin } from "../_lib/auth.js";
import { ConflictError, readCurrent, readHistory, saveContent } from "../_lib/content.js";
import { validateContent } from "../_lib/validate.js";

/**
 * POST /api/content/restore  { name } → makes a history version current again. The version it
 * replaces goes into history too, so a restore can itself be undone.
 */
export async function POST(request: Request): Promise<Response> {
  const denied = requireAdmin(request, { write: true });
  if (denied) return denied;

  let name: unknown;
  try {
    ({ name } = (await request.json()) as { name?: unknown });
  } catch {
    return json({ detail: "Expected a JSON body." }, 400);
  }
  const content = typeof name === "string" ? await readHistory(name) : null;
  if (content === null) return json({ detail: "Backup not found" }, 404);
  if (validateContent(content).length) {
    return json({ detail: "That backup is not valid with the current schema." }, 422);
  }

  try {
    const current = await readCurrent();
    return json({ restored: name, ...(await saveContent(content, current?.etag ?? null)) });
  } catch (e) {
    if (e instanceof ConflictError)
      return json({ detail: "Someone saved meanwhile. Try again." }, 409);
    throw e;
  }
}
