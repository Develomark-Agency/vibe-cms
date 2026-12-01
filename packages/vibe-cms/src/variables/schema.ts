import * as v from "../schema/builders.ts";
import type { AnySchema, ArraySchema, ObjectSchema, OptionalSchema, Shape } from "../schema/types.ts";

/** The reserved content type that stores the site's variable values: one document, per locale. */
export const VARIABLES_TYPE = "$variables";
/** The one document of {@link VARIABLES_TYPE}. */
export const VARIABLES_ID = "variables";
/** Built-in variables live under this name, which the config can't use. */
export const GLOBAL = "global";

const NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/** Throws for variable names content couldn't refer to, or that would hide the built-ins. */
export function checkVariableNames(shape: Shape, prefix = ""): void {
  for(const [key, schema] of Object.entries(shape)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if(!NAME.test(key)) throw new Error(`vibe-cms: variable "${path}" must be letters, digits and _, starting with a letter`);
    if(!prefix && key === GLOBAL) throw new Error(`vibe-cms: "${GLOBAL}" is reserved for the built-in variables (global.site.name, global.year, global.locale)`);
    if(!schema || typeof schema !== "object" || (schema as { kind?: unknown }).kind !== "field") throw new Error(`vibe-cms: variable "${path}" isn't a schema; declare it with v, e.g. v.text()`);
    const inner = unwrapOptional(schema);
    if(inner.type === "object") checkVariableNames((inner as ObjectSchema).shape, path);
  }
}

function unwrapOptional(schema: AnySchema): AnySchema {
  return schema.type === "optional" ? (schema as OptionalSchema).inner : schema;
}

/**
 * The stored shape of the variables document: every variable, and every key of an object variable,
 * optional, so a value can be left unset (a translation then uses the default locale's).
 */
export function variablesSchema(shape: Shape): ObjectSchema {
  return v.object(Object.fromEntries(Object.entries(shape).map(([key, schema]) => [key, loosen(schema)])));
}

function loosen(schema: AnySchema): AnySchema {
  const inner = unwrapOptional(schema);
  if(inner.type === "object" && !inner.widget) {
    const object = inner as ObjectSchema;
    const loose = v.object(Object.fromEntries(Object.entries(object.shape).map(([key, field]) => [key, loosen(field)])), {
      label: object.label,
      description: object.description,
      icon: object.icon,
      readOnly: object.readOnly,
      hidden: object.hidden
    });
    return v.optional(loose);
  }
  if(inner.type === "array") return v.optional(inner as ArraySchema);
  return schema.type === "optional" ? schema : v.optional(schema);
}
