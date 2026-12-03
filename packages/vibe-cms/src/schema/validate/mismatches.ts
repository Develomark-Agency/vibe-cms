import type { AnySchema, ArraySchema, AssetSchema, EnumSchema, LinkSchema, ObjectSchema, OptionalSchema, RecordSchema, RefSchema, UnionSchema } from "../types.ts";
import { isLinkValue } from "../../links.ts";
import { pickUnionOption } from "./check.ts";
import type { Path } from "./paths.ts";
import { isAssetValue, isBinding, isRecord, isRefValue } from "./value-guards.ts";

/** A stored value whose type doesn't fit its field, e.g. a string where an image now goes. */
export interface Mismatch {
  path: Path,
  expected: string,
  found: string
}

/**
 * Values of the wrong type for their field, as left behind by a schema change. Unlike `validate`,
 * missing values and broken rules (`min`, `format`, …) aren't mismatches: only values a reader
 * can't use as the schema says, so reads of content written under an older schema can say what's wrong.
 */
export function shapeMismatches(schema: AnySchema, value: unknown, path: Path = []): Mismatch[] {
  const out: Mismatch[] = [];
  function visit(s: AnySchema, v: unknown, p: Path) {
    if(v === undefined || v === null || isBinding(v)) return;
    function wrong(expected: string) {
      out.push({ path: p, expected, found: describeValue(v) });
    }
    switch(s.type) {
      case "optional":
        return visit((s as OptionalSchema).inner, v, p);
      case "text":
        if(typeof v !== "string") wrong("text");
        return;
      case "date":
        if(typeof v !== "string") wrong("a date (an ISO 8601 string)");
        return;
      case "enum":
        if(typeof v !== "string") wrong(`one of ${(s as EnumSchema).values.map(x => JSON.stringify(x)).join(", ")}`);
        return;
      case "number":
        if(typeof v !== "number") wrong("a number");
        return;
      case "boolean":
        if(typeof v !== "boolean") wrong("true or false");
        return;
      case "ref":
        if(!isRefValue(s as RefSchema, v)) wrong((s as RefSchema).to ? `a reference to a ${(s as RefSchema).to} (its document ID)` : "a reference ({ type, id })");
        return;
      case "link":
        if(!isLinkValue(v) && !((s as LinkSchema).fromText && typeof v === "string")) wrong("a link: { to: { type, id } } for a document, or { href } for a URL");
        return;
      case "asset":
        if(!isAssetValue(v)) return void wrong("a media library file ({ asset: \"ast_…\" }, uploaded with assets.upload)");
        for(const [key, field] of Object.entries((s as AssetSchema).fields)) visit(field, v[key as never], [...p, key]);
        return;
      case "array":
        if(!Array.isArray(v)) return void wrong("a list");
        v.forEach((item, i) => visit((s as ArraySchema).item, item, [...p, i]));
        return;
      case "object":
        if(!isRecord(v)) return void wrong("an object");
        for(const [key, field] of Object.entries((s as ObjectSchema).shape)) visit(field, v[key], [...p, key]);
        return;
      case "record":
        if(!isRecord(v)) return void wrong("an object");
        for(const [key, item] of Object.entries(v)) visit((s as RecordSchema).value, item, [...p, key]);
        return;
      case "union": {
        const option = pickUnionOption(s as UnionSchema, v);
        if(!option) return void wrong("one of the union's options");
        return visit(option, v, p);
      }
    }
  }
  visit(schema, value, path);
  return out;
}

function describeValue(value: unknown): string {
  if(typeof value === "string") return `the text ${JSON.stringify(value.length > 60 ? `${value.slice(0, 57)}...` : value)}`;
  if(typeof value === "number" || typeof value === "boolean") return `${typeof value === "number" ? "the number " : ""}${value}`;
  if(Array.isArray(value)) return `a list of ${value.length}`;
  if(isRecord(value)) {
    const keys = Object.keys(value);
    return keys.length ? `an object with ${keys.slice(0, 5).join(", ")}${keys.length > 5 ? ", …" : ""}` : "an empty object";
  }
  return String(value);
}
