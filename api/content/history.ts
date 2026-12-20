import { json, requireAdmin } from "../_lib/auth.js";
import { listHistory } from "../_lib/content.js";

/** GET /api/content/history → saved versions, newest first. */
export async function GET(request: Request): Promise<Response> {
  const denied = requireAdmin(request, { write: false });
  if (denied) return denied;
  return json(await listHistory());
}
