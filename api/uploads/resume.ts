import { json, requireAdmin } from "../_lib/auth.js";
import { assetsPrefix } from "../_lib/content.js";
import { getStore } from "../_lib/store.js";
import { MAX_PDF_BYTES, UploadError, checkResumePdf } from "../_lib/uploads.js";

/**
 * POST /api/uploads/resume  (multipart form, field "file") → { path: "assets/<name>.pdf" }.
 * The PDF goes to Vercel Blob; the build copies the files the content references into the site.
 */
export async function POST(request: Request): Promise<Response> {
  const denied = requireAdmin(request, { write: true });
  if (denied) return denied;

  // Reject oversized bodies before reading them (Vercel's own limit is 4.5 MB).
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_PDF_BYTES + 64 * 1024) {
    return json(
      { detail: `PDFs must be at most ${String(MAX_PDF_BYTES / (1024 * 1024))} MB` },
      413,
    );
  }

  let file: FormDataEntryValue | null;
  try {
    file = (await request.formData()).get("file");
  } catch {
    return json({ detail: "Expected a multipart form with a file." }, 400);
  }
  if (!(file instanceof File)) return json({ detail: "No file was uploaded." }, 400);

  let name: string;
  const data = new Uint8Array(await file.arrayBuffer());
  try {
    name = checkResumePdf(file.name, data);
  } catch (e) {
    if (e instanceof UploadError) return json({ detail: e.message }, 422);
    throw e;
  }
  await getStore().putFile(assetsPrefix() + name, data, "application/pdf");
  return json({ path: `assets/${name}` });
}
