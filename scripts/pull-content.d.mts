/** Types for pull-content.mjs (imported by the unit tests). */
export function referencedAssets(content: unknown): string[];

export function pullContent(opts: {
  download: (pathname: string) => Promise<Buffer | null>;
  contentDir: string;
  env: string;
  log?: (msg: string) => void;
}): Promise<{ source: "blob" | "git"; downloaded: string[] }>;
