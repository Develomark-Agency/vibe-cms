import type { AnySchema, ArraySchema, DocumentData, ObjectSchema, UnionSchema } from "../../../schema/types.ts";
import { matchesDiscriminators } from "../../../schema/validate/index.ts";
import { humanize } from "../context.tsx";
import { unwrap } from "./unwrap.ts";
import { variantIndex, variantLabel } from "./union-control.tsx";

export function itemSummary(schema: AnySchema, value: unknown, index: number): string {
  const inner = unwrap(schema);
  if(inner.type === "union") {
    const option = (inner as UnionSchema).options[variantIndex(inner as UnionSchema, value)];
    return option ? variantLabel(option, index) : `Item ${index + 1}`;
  }
  if(inner.type === "object" && value && typeof value === "object") {
    const text = Object.entries((inner as ObjectSchema).shape)
      .map(([key, field]) => (unwrap(field).type === "text" ? (value as DocumentData)[key] : undefined))
      .find(v => typeof v === "string" && v.trim());
    if(typeof text === "string") return text;
  }
  if(inner.type === "ref" || inner.type === "asset" || inner.type === "link") return `Item ${index + 1}`;
  if(typeof value === "string" || typeof value === "number") return String(value) || `Item ${index + 1}`;
  return `Item ${index + 1}`;
}

/**
 * A block's collapsed summary: the first text it has (a heading, a quote, the
 * start of rich text), found through its schema so settings like a column
 * count don't show up; else how many items its first list holds ("6 images").
 */
export function summarize(schema: AnySchema, value: unknown, depth = 0): string | undefined {
  const inner = unwrap(schema);
  // Rich text nests ~8 deep (block → body → node → children → text). Hidden fields (a block's `_key`) aren't content.
  if(depth > 10 || value === null || value === undefined || schema.hidden || inner.hidden) return undefined;
  if(inner.type === "text") return typeof value === "string" && value.trim() && !/^(https?:|\/|#)/.test(value) ? value.trim().slice(0, 120) : undefined;
  if(inner.type === "union") {
    const option = (inner as UnionSchema).options.find(o => matchesDiscriminators(o, value));
    return option ? summarize(option, value, depth + 1) : undefined;
  }
  if(inner.type === "array" && Array.isArray(value)) {
    for(const entry of value) {
      const found = summarize((inner as ArraySchema).item, entry, depth + 1);
      if(found) return found;
    }
    return undefined;
  }
  if(inner.type === "object" && typeof value === "object") {
    const shape = (inner as ObjectSchema).shape;
    for(const [key, field] of Object.entries(shape)) {
      const found = summarize(field, (value as DocumentData)[key], depth + 1);
      if(found) return found;
    }
    if(depth === 0) {
      for(const [key, field] of Object.entries(shape)) {
        const list = (value as DocumentData)[key];
        if(unwrap(field).type === "array" && Array.isArray(list) && list.length > 0) {
          return `${list.length} ${(field.label ?? humanize(key)).toLowerCase()}`;
        }
      }
    }
  }
  return undefined;
}
