/// <reference types="vite/client" />

declare module "virtual:fonts";

/** The profile JSON Schema precompiled by plugins/validator.ts (no runtime eval). */
declare module "virtual:profile-validator" {
  import type { ErrorObject } from "ajv";
  const validate: ((data: unknown) => boolean) & { errors?: ErrorObject[] | null };
  export default validate;
}

interface ImportMetaEnv {
  readonly VITE_SITE_URL?: string;
  readonly VITE_FORMSPREE_ID?: string;
}
