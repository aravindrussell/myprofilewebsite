// Server-side validation for content saved from the production admin: the same JSON Schema the
// build and the editor use, plus the cross-field rules from backend/app/models.py.
import { readFileSync } from "node:fs";
import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";

export interface ValidationIssue {
  path: string;
  message: string;
}

type Json = Record<string, unknown>;

// vercel.json includes content/profile.schema.json with the content functions.
const SCHEMA_URL = new URL("../../content/profile.schema.json", import.meta.url);

let compiled: { validate: ValidateFunction; sectionIds: string[] } | null = null;

function schemaValidator() {
  if (compiled) return compiled;
  const schema = JSON.parse(readFileSync(SCHEMA_URL, "utf8")) as {
    $defs: { SectionMeta: { properties: { id: { enum: string[] } } } };
  };
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  compiled = {
    validate: ajv.compile(schema),
    sectionIds: schema.$defs.SectionMeta.properties.id.enum,
  };
  return compiled;
}

const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function uniqueIds(items: Json[], kind: string, path: string, out: ValidationIssue[]) {
  const seen = new Set<string>();
  items.forEach((item, i) => {
    const id = str(item.id);
    if (seen.has(id))
      out.push({ path: `${path}/${String(i)}/id`, message: `Duplicate ${kind} id: "${id}"` });
    seen.add(id);
  });
}

/** Rules a JSON Schema can't express (mirrors the Pydantic model validators). */
function crossFieldIssues(c: Json, sectionIds: string[]): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const profile = (c.profile ?? {}) as Json;
  const resume = (profile.resume ?? {}) as Json;

  if (resume.mode === "url" && !str(resume.url)) {
    out.push({ path: "/profile/resume/url", message: "Resume mode is 'url' but no URL is set" });
  }
  if (resume.mode === "file" && !str(resume.file)) {
    out.push({ path: "/profile/resume/file", message: "Resume mode is 'file' but no file is set" });
  }
  if (str(profile.photo) && !str(profile.photoAlt)) {
    out.push({ path: "/profile/photoAlt", message: "Photo needs alt text" });
  }
  uniqueIds(list(profile.stats), "stat", "/profile/stats", out);

  list(c.experience).forEach((e, i) => {
    const start = str(e.start);
    const end = str(e.end);
    if (end && end < start) {
      out.push({
        path: `/experience/${String(i)}/end`,
        message: `${str(e.company)}: end date is before start date`,
      });
    }
  });
  list(c.projects).forEach((p, i) => {
    if (str(p.image) && !str(p.imageAlt)) {
      out.push({
        path: `/projects/${String(i)}/imageAlt`,
        message: `Project "${str(p.title)}": image needs alt text`,
      });
    }
  });

  const ids = list(c.sections).map((s) => str(s.id));
  const missing = sectionIds.filter((id) => !ids.includes(id));
  const dupes = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  if (missing.length || dupes.length || ids.length !== sectionIds.length) {
    out.push({
      path: "/sections",
      message: `Sections must list each section exactly once (missing: [${missing.join(", ")}], duplicated: [${dupes.join(", ")}])`,
    });
  } else if (ids[0] !== "hero") {
    out.push({ path: "/sections", message: "The hero section must come first" });
  }

  for (const [key, kind] of [
    ["skills", "skill group"],
    ["experience", "experience"],
    ["projects", "project"],
    ["education", "education"],
    ["certifications", "certification"],
    ["testimonials", "testimonial"],
  ] as const) {
    uniqueIds(list(c[key]), kind, `/${key}`, out);
  }
  return out;
}

export function validateContent(data: unknown): ValidationIssue[] {
  const { validate, sectionIds } = schemaValidator();
  if (!validate(data)) {
    return (validate.errors ?? []).map((e) => ({
      path:
        e.keyword === "required"
          ? `${e.instancePath}/${String((e.params as { missingProperty: string }).missingProperty)}`
          : e.instancePath || "/",
      message: e.message ?? "Invalid value",
    }));
  }
  return crossFieldIssues(data as Json, sectionIds);
}
