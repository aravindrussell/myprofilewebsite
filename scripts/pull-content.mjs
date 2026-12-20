// Runs before the Vercel build: if the admin has saved content to Vercel Blob, write it over
// content/profile.json so the site is built (and prerendered) from it. Without a Blob token
// (local builds, CI) the git copy is used unchanged.
//
// A Blob error fails the build on purpose: Vercel then keeps the current site live instead of
// deploying the older git copy over the saved edits.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { get } from "@vercel/blob";

const target = fileURLToPath(new URL("../content/profile.json", import.meta.url));
const env = process.env.VERCEL_ENV ?? "development";
const access = process.env.ADMIN_BLOB_ACCESS === "public" ? "public" : "private";
const pathname = `content/${env}/profile.json`;

if (!process.env.BLOB_READ_WRITE_TOKEN) {
  console.log("pull-content: no BLOB_READ_WRITE_TOKEN, using content/profile.json from git");
  process.exit(0);
}

const res = await get(pathname, { access, useCache: false });
if (res?.statusCode !== 200) {
  console.log(`pull-content: nothing saved at ${pathname} yet, using the git copy`);
  process.exit(0);
}
const text = await new Response(res.stream).text();
JSON.parse(text); // fail fast on a corrupt file; full validation runs in the build's prebuild step
writeFileSync(target, text);
console.log(`pull-content: built from ${pathname} (saved ${res.blob.uploadedAt.toISOString()})`);
