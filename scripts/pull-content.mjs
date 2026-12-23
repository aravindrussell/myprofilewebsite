// Runs before the Vercel build: if the admin has saved content to Vercel Blob, write it over
// content/profile.json, and download the files it references that git doesn't have (for
// example a resume PDF uploaded from the live admin) into content/assets/. The site is then
// built and prerendered from them, and visitors download those files from Vercel's CDN.
// Without a Blob token (local builds, CI) the git copy is used unchanged.
//
// A Blob error fails the build on purpose: Vercel then keeps the current site live instead of
// deploying the older git copy over the saved edits.
import { existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ASSET_PATH = /^assets\/[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Every asset the content points at (the same list validate-content.ts checks). */
export function referencedAssets(content) {
  const { profile, projects = [], seo } = content;
  const refs = [profile?.photo, seo?.ogImage, ...projects.map((p) => p.image)];
  if (profile?.resume?.mode === "file") refs.push(profile.resume.file);
  return [...new Set(refs.filter(Boolean))];
}

/**
 * @param {object} opts
 * @param {(pathname: string) => Promise<Buffer | null>} opts.download  Blob read (null = missing)
 * @param {string} opts.contentDir  path of content/ with a trailing slash
 * @param {string} opts.env  VERCEL_ENV
 * @param {(msg: string) => void} [opts.log]
 * @returns {Promise<{ source: "blob" | "git"; downloaded: string[] }>}
 */
export async function pullContent({ download, contentDir, env, log = console.log }) {
  const pathname = `content/${env}/profile.json`;
  const saved = await download(pathname);
  if (!saved) {
    log(`pull-content: nothing saved at ${pathname} yet, using the git copy`);
    return { source: "git", downloaded: [] };
  }
  const content = JSON.parse(saved.toString("utf8")); // fail fast on a corrupt file
  writeFileSync(`${contentDir}profile.json`, saved);
  log(`pull-content: built from ${pathname}`);

  const downloaded = [];
  for (const asset of referencedAssets(content)) {
    // The schema only allows "assets/<name>", so a name can't escape content/assets.
    if (!ASSET_PATH.test(asset)) throw new Error(`pull-content: bad asset path ${asset}`);
    if (existsSync(`${contentDir}${asset}`)) continue; // committed in git
    const blobPath = `assets/${env}/${asset.slice("assets/".length)}`;
    const body = await download(blobPath);
    if (!body) {
      throw new Error(`pull-content: ${asset} is referenced but missing from Blob (${blobPath})`);
    }
    writeFileSync(`${contentDir}${asset}`, body);
    downloaded.push(asset);
    log(`pull-content: downloaded ${blobPath} (${String(body.length)} bytes)`);
  }
  return { source: "blob", downloaded };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    console.log("pull-content: no BLOB_READ_WRITE_TOKEN, using content/profile.json from git");
  } else {
    const { get } = await import("@vercel/blob");
    const access = process.env.ADMIN_BLOB_ACCESS === "public" ? "public" : "private";
    await pullContent({
      contentDir: fileURLToPath(new URL("../content/", import.meta.url)),
      env: process.env.VERCEL_ENV ?? "development",
      async download(pathname) {
        const res = await get(pathname, { access, useCache: false });
        if (res?.statusCode !== 200) return null;
        return Buffer.from(await new Response(res.stream).arrayBuffer());
      },
    });
  }
}
