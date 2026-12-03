import type { AnySchema, ArraySchema, LiteralSchema, ObjectSchema, OptionalSchema, UnionSchema } from "../schema/types.ts";
import { isRecord, ITEM_KEY } from "./value-paths.ts";

/** Fields that can show before and after. Anything else (rich text, code, widgets) shows only that it changed. */
export type Detail = "value" | "changed-only";

export function unwrap(schema: AnySchema): AnySchema {
  return schema.type === "optional" ? unwrap((schema as OptionalSchema).inner) : schema;
}

export function humanize(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The union option (or the object) a value belongs to, by its literal fields. */
export function optionFor(schema: AnySchema, value: unknown): ObjectSchema | null {
  const s = unwrap(schema);
  if(s.type === "object") return s as ObjectSchema;
  if(s.type !== "union" || !isRecord(value)) return null;
  for(const option of (s as UnionSchema).options) {
    const o = unwrap(option);
    if(o.type !== "object") continue;
    const literals = Object.entries((o as ObjectSchema).shape).filter(([, f]) => f.type === "literal");
    if(literals.length && literals.every(([key, f]) => value[key] === (f as LiteralSchema).value)) return o as ObjectSchema;
  }
  return null;
}

/** Whether a list's items are objects that declare `_key`, so they can be matched across versions. */
export function isKeyedList(schema: AnySchema): boolean {
  const s = unwrap(schema);
  if(s.type !== "array") return false;
  const item = unwrap((s as ArraySchema).item);
  const options = item.type === "union" ? (item as UnionSchema).options.map(unwrap) : [item];
  return options.length > 0 && options.every(o => o.type === "object" && ITEM_KEY in (o as ObjectSchema).shape);
}

export function isSystemField(schema: AnySchema): boolean {
  return Boolean(schema.hidden || schema.readOnly || unwrap(schema).hidden || unwrap(schema).readOnly);
}

const SIMPLE = new Set(["text", "number", "boolean", "date", "enum", "literal", "ref", "asset", "link"]);

export function detailOf(schema: AnySchema): Detail {
  const s = unwrap(schema);
  // A file shows as itself, whatever widget picks it.
  if(s.type === "asset") return "value";
  if(s.widget) return "changed-only";
  if(SIMPLE.has(s.type)) return "value";
  if(s.type === "array") {
    const item = unwrap((s as ArraySchema).item);
    return !item.widget && SIMPLE.has(item.type) ? "value" : "changed-only";
  }
  return "changed-only";
}
