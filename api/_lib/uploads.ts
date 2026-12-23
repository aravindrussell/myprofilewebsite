// Upload checks for the production admin, ported from backend/app/uploads.py (resume PDFs).
import { createHash } from "node:crypto";

/** Vercel functions accept request bodies up to 4.5 MB, so production caps PDFs at 4 MB. */
export const MAX_PDF_BYTES = 4 * 1024 * 1024;

/** Markers of active content that has no place in a resume PDF. */
const PDF_ACTIVE_CONTENT = ["/JavaScript", "/JS", "/Launch", "/EmbeddedFile", "/OpenAction"];

export class UploadError extends Error {}

/** "My Resume (v2).PDF" -> "my-resume-v2" (same rules as safe_stem in uploads.py). */
export function safeStem(filename: string): string {
  const base = filename.replaceAll("\\", "/").split("/").pop() ?? "";
  const stem = base.includes(".") ? base.slice(0, base.lastIndexOf(".")) : base;
  const slug = stem
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.slice(0, 40) || "file";
}

/** Validates a resume PDF and returns its content-addressed file name, e.g. "cv-1a2b3c4d5e.pdf". */
export function checkResumePdf(filename: string, data: Uint8Array): string {
  if (data.byteLength > MAX_PDF_BYTES) {
    throw new UploadError(`PDFs must be at most ${String(MAX_PDF_BYTES / (1024 * 1024))} MB`);
  }
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  // latin1 maps every byte to one char, so marker searches work on binary data.
  const text = bytes.toString("latin1");
  if (!text.startsWith("%PDF-") || !text.slice(-2048).includes("%%EOF")) {
    throw new UploadError("Only PDF files are accepted");
  }
  if (PDF_ACTIVE_CONTENT.some((marker) => text.includes(marker))) {
    throw new UploadError("PDFs with scripts, actions or embedded files are not accepted");
  }
  const digest = createHash("sha256").update(bytes).digest("hex").slice(0, 10);
  return `${safeStem(filename)}-${digest}.pdf`;
}
