import type { AnySchema, ArraySchema, ObjectSchema } from "../schema/types.ts";
import { isKeyedList, optionFor, unwrap } from "./schema-fields.ts";
import { isRecord, ITEM_KEY, itemKey } from "./value-paths.ts";

/**
 * Keys for blocks saved before blocks had them, by position. Every copy of a document gets the same
 * ones, so an unchanged block matches across the live copy and the branches until it's saved with a real key.
 */
export function withPositionalKeys<T>(schema: AnySchema, value: T): T {
  assignKeys(schema, value, index => `pos${index}`);
  return value;
}

/**
 * Gives every item of a keyed list (blocks) a key it lacks, and a new one where two share a key (a
 * duplicated block). `newKey` gets the item's position. Mutates `value`; returns whether anything changed.
 */
export function assignKeys(schema: AnySchema, value: unknown, newKey: (index: number) => string): boolean {
  let changed = false;
  function visit(s: AnySchema, v: unknown) {
    const inner = unwrap(s);
    if(inner.type === "object" && isRecord(v)) {
      for(const [key, field] of Object.entries((inner as ObjectSchema).shape)) visit(field, v[key]);
    } else if(inner.type === "union" && isRecord(v)) {
      const option = optionFor(inner, v);
      if(option) visit(option, v);
    } else if(inner.type === "array" && Array.isArray(v)) {
      const item = (inner as ArraySchema).item;
      if(isKeyedList(inner)) {
        const seen = new Set<string>();
        for(const [index, entry] of v.entries()) {
          if(!isRecord(entry)) continue;
          const key = itemKey(entry);
          if(!key || seen.has(key)) {
            entry[ITEM_KEY] = newKey(index);
            changed = true;
          }
          seen.add(entry[ITEM_KEY] as string);
        }
      }
      for(const entry of v) visit(item, entry);
    }
  }
  visit(schema, value);
  return changed;
}
