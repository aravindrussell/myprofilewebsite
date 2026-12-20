// Vite plugin providing `virtual:profile-validator`: the profile JSON Schema compiled to plain
// JavaScript at build time (ajv "standalone" mode). Compiling in the browser would need
// `new Function`, which the site's Content-Security-Policy (script-src 'self') blocks.
import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import standaloneCode from "ajv/dist/standalone/index.js";
import type { Plugin } from "vite";

const ID = "virtual:profile-validator";
const RESOLVED = `\0${ID}`;

/** Copy of ajv/dist/runtime/ucs2length: string length in code points (an emoji counts as 1). */
const UCS2LENGTH = `function ucs2length(str) {
  const len = str.length;
  let length = 0;
  let pos = 0;
  while (pos < len) {
    length++;
    const value = str.charCodeAt(pos++);
    if (value >= 0xd800 && value <= 0xdbff && pos < len && (str.charCodeAt(pos) & 0xfc00) === 0xdc00) {
      pos++;
    }
  }
  return length;
}`;

export function validatorPlugin(opts: { schemaPath: string }): Plugin {
  return {
    name: "profile-validator",
    resolveId(id) {
      return id === ID ? RESOLVED : undefined;
    },
    load(id) {
      if (id !== RESOLVED) return undefined;
      this.addWatchFile(opts.schemaPath);
      const schema = JSON.parse(readFileSync(opts.schemaPath, "utf8")) as object;
      // Same options as scripts/validate-content.ts, plus code generation as an ES module.
      const ajv = new Ajv2020({
        allErrors: true,
        strict: false,
        code: { source: true, esm: true },
      });
      // ajv emits its runtime helpers as CommonJS require() even in ESM mode. Browsers (and the
      // Vite dev server) can't run that, so inline the one helper this schema needs.
      const code = standaloneCode(ajv, ajv.compile(schema)).replaceAll(
        'require("ajv/dist/runtime/ucs2length")',
        "{ default: ucs2length }",
      );
      if (code.includes("require(")) {
        throw new Error("profile-validator: unexpected require() in the generated validator");
      }
      return `${UCS2LENGTH}\n${code}`;
    },
  };
}
