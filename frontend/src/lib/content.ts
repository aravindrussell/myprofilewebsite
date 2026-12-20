import type { PortfolioContent } from "../types/profile";
import raw from "../../../content/profile.json";

/** Content baked in at build time. Validated by scripts/validate-content.ts before every build. */
export const content = raw as PortfolioContent;

/** Formspree form ID. Accepts the bare ID or the full endpoint URL (https://formspree.io/f/<id>). */
export const formspreeId = (import.meta.env.VITE_FORMSPREE_ID ?? "")
  .trim()
  .replace(/^https?:\/\/(www\.)?formspree\.io\/f\//i, "")
  .replace(/\/+$/, "");
