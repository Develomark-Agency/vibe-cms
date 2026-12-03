import type { AnySchema, ArraySchema, AssetSchema, LinkSchema, ObjectSchema, OptionalSchema, RecordSchema, UnionSchema } from "../types.ts";
import { isLinkNode, isLinkValue } from "../../links.ts";
import { pickUnionOption } from "./check.ts";
import { isBinding, isRecord } from "./value-guards.ts";

const linkSchemas = new WeakMap<AnySchema, boolean>();

/** Whether a schema holds any link field or rich text link node, so values without them needn't be walked. */
export function hasLinks(schema: AnySchema): boolean {
  const known = linkSchemas.get(schema);
  if(known !== undefined) return known;
  let found: boolean;
  switch(schema.type) {
    case "link": found = true; break;
    case "optional": found = hasLinks((schema as OptionalSchema).inner); break;
    case "array": found = hasLinks((schema as ArraySchema).item); break;
    case "record": found = hasLinks((schema as RecordSchema).value); break;
    case "union": found = (schema as UnionSchema).options.some(hasLinks); break;
    case "asset": found = Object.values((schema as AssetSchema).fields).some(hasLinks); break;
    case "object": found = isLinkNode(schema) || Object.values((schema as ObjectSchema).shape).some(hasLinks); break;
    default: found = false;
  }
  linkSchemas.set(schema, found);
  return found;
}

/**
 * Rebuilds a value with every link passed through `fn`: link fields' values (`field`) and rich text link nodes
 * (`node`, after their children). Values that aren't links are left alone.
 */
export function mapLinks(
  schema: AnySchema,
  value: unknown,
  fn: (value: { readonly [key: string]: unknown }, kind: "field" | "node", schema: AnySchema) => unknown
): unknown {
  if(value === undefined || value === null || isBinding(value)) return value;
  switch(schema.type) {
    case "optional":
      return mapLinks((schema as OptionalSchema).inner, value, fn);
    case "link":
      return isLinkValue(value) ? fn(value, "field", schema) : value;
    case "array":
      return Array.isArray(value) ? value.map(item => mapLinks((schema as ArraySchema).item, item, fn)) : value;
    case "record":
      return isRecord(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapLinks((schema as RecordSchema).value, item, fn)])) : value;
    case "asset":
    case "object": {
      if(!isRecord(value)) return value;
      const shape = schema.type === "asset" ? (schema as AssetSchema).fields : (schema as ObjectSchema).shape;
      const out: { [key: string]: unknown } = { ...value };
      for(const [key, field] of Object.entries(shape)) {
        if(key in out && hasLinks(field)) out[key] = mapLinks(field, out[key], fn);
      }
      return isLinkNode(schema) ? fn(out, "node", schema) : out;
    }
    case "union": {
      const option = pickUnionOption(schema as UnionSchema, value);
      return option ? mapLinks(option, value, fn) : value;
    }
    default:
      return value;
  }
}

/**
 * Gives a link field that reads text (`fromText`) its stored plain strings as links: `"/contact"` →
 * `{ href: "/contact" }`. Strings that were saved before the field was a link; everything else is left alone.
 * The engine then turns site paths that a document owns into links to that document.
 */
export function readTextLinks(schema: AnySchema, value: unknown): unknown {
  if(value === undefined || value === null || isBinding(value) || !hasTextLinks(schema)) return value;
  switch(schema.type) {
    case "optional":
      return readTextLinks((schema as OptionalSchema).inner, value);
    case "link":
      return typeof value === "string" ? textLink(value) : value;
    case "array":
      return Array.isArray(value) ? value.map(item => readTextLinks((schema as ArraySchema).item, item)) : value;
    case "record":
      return isRecord(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, readTextLinks((schema as RecordSchema).value, item)])) : value;
    case "asset":
    case "object": {
      if(!isRecord(value)) return value;
      const shape = schema.type === "asset" ? (schema as AssetSchema).fields : (schema as ObjectSchema).shape;
      const out: { [key: string]: unknown } = { ...value };
      for(const [key, field] of Object.entries(shape)) {
        if(key in out && hasTextLinks(field)) out[key] = readTextLinks(field, out[key]);
      }
      return out;
    }
    case "union": {
      const option = pickUnionOption(schema as UnionSchema, value);
      return option ? readTextLinks(option, value) : value;
    }
    default:
      return value;
  }
}

/** A string stored in a `fromText` link field, as a link value. Empty text is no link. */
function textLink(text: string): { href: string } | undefined {
  return text.trim() === "" ? undefined : { href: text.trim() };
}

const textLinkSchemas = new WeakMap<AnySchema, boolean>();

/** Whether a schema holds a link field with `fromText`. */
export function hasTextLinks(schema: AnySchema): boolean {
  const known = textLinkSchemas.get(schema);
  if(known !== undefined) return known;
  let found: boolean;
  switch(schema.type) {
    case "link": found = Boolean((schema as LinkSchema).fromText); break;
    case "optional": found = hasTextLinks((schema as OptionalSchema).inner); break;
    case "array": found = hasTextLinks((schema as ArraySchema).item); break;
    case "record": found = hasTextLinks((schema as RecordSchema).value); break;
    case "union": found = (schema as UnionSchema).options.some(hasTextLinks); break;
    case "asset": found = Object.values((schema as AssetSchema).fields).some(hasTextLinks); break;
    case "object": found = Object.values((schema as ObjectSchema).shape).some(hasTextLinks); break;
    default: found = false;
  }
  textLinkSchemas.set(schema, found);
  return found;
}
