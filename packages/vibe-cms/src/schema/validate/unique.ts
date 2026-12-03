import type { AnySchema, OptionalSchema } from "../types.ts";
import { linkTarget, normalizeAnchor } from "../../links.ts";
import { isAssetValue, isRecord } from "./value-guards.ts";

/**
 * What makes two list items the same, for `unique`: a reference's document, a file's asset, a link's target (or
 * URL), otherwise the value itself. Undefined for an empty item, which is never a duplicate.
 */
export function itemKey(schema: AnySchema, value: unknown): string | undefined {
  if(value === undefined || value === null) return undefined;
  const s = schema.type === "optional" ? (schema as OptionalSchema).inner : schema;
  switch(s.type) {
    case "ref":
      if(typeof value === "string") return value || undefined;
      return isRecord(value) && typeof value.id === "string" ? `${String(value.type)}/${value.id}` : JSON.stringify(value);
    case "asset":
      return isAssetValue(value) ? value.asset : JSON.stringify(value);
    case "link": {
      const target = linkTarget(value);
      if(target) return `${target.type}/${target.id}#${normalizeAnchor(isRecord(value) ? value.anchor : undefined) ?? ""}`;
      return isRecord(value) && typeof value.href === "string" ? value.href.trim() : JSON.stringify(value);
    }
    default:
      // A block's `_key` tells copies apart in the editor; it doesn't make them different items.
      return JSON.stringify(value, (key, item: unknown) => (key === "_key" ? undefined : item));
  }
}

/** Indexes of items that repeat an earlier one, by {@link itemKey}. */
export function duplicates(item: AnySchema, values: readonly unknown[]): number[] {
  const seen = new Set<string>();
  const out: number[] = [];
  values.forEach((value, i) => {
    const key = itemKey(item, value);
    if(key === undefined) return;
    if(seen.has(key)) out.push(i);
    else seen.add(key);
  });
  return out;
}
