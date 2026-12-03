import type { AnySchema } from "../../schema/types.ts";
import type { PickSource } from "./scope.ts";

type Schema = AnySchema & { inner?: AnySchema, item?: AnySchema, shape?: Record<string, AnySchema>, options?: readonly AnySchema[], to?: string };

/** The collection an expanded reference at `path` in a `type` document points to: a ref field's `to`, or a reverse `with` (`posts`). */
function referenced(schemas: Record<string, AnySchema>, type: string, path: Array<string | number>): string | null {
  let schema = schemas[type] as Schema | undefined;
  for(const key of path) {
    while(schema?.type === "optional") schema = schema.inner as Schema;
    if(!schema) return null;
    if(typeof key === "number") schema = schema.type === "array" ? schema.item as Schema : undefined;
    else if(schema.type === "union") schema = schema.options!.map(option => (option as Schema).shape?.[key]).find(Boolean) as Schema | undefined;
    else if(schema.type === "object") {
      const field = schema.shape![key] as Schema | undefined;
      if(!field && key.endsWith("s") && schemas[key.slice(0, -1)] && key === path.at(-1)) return key.slice(0, -1);
      schema = field;
    } else return null;
  }
  while(schema?.type === "optional") schema = schema.inner as Schema;
  return schema?.type === "ref" && schema.to ? schema.to : null;
}

/**
 * Remembers where each array and object in query results came from. Expanded references count as their
 * own documents, when the schema says which collection they're from.
 */
export function recordSources(schemas: Record<string, AnySchema>, sources: WeakMap<object, PickSource>, types: string[], results: unknown[]) {
  type Doc = { id?: unknown, $meta?: { locale?: string } };
  function document(doc: Doc, type: string) {
    walk(doc, { type, id: doc.id as string, locale: doc.$meta?.locale ?? "" }, []);
  }
  function walk(value: unknown, source: Omit<PickSource, "path">, path: Array<string | number>) {
    if(typeof value !== "object" || value === null) return;
    if(path.length > 0 && !Array.isArray(value) && "$meta" in value) {
      const doc = value as Doc;
      // The last key naming the collection, for the list of a reverse `with` (`posts`, then an index).
      const at = typeof path.at(-1) === "number" ? path.slice(0, -1) : path;
      const type = referenced(schemas, source.type, at);
      if(type && typeof doc.id === "string") document(doc, type);
      return;
    }
    sources.set(value, { ...source, path });
    if(Array.isArray(value)) value.forEach((item, i) => walk(item, source, [...path, i]));
    else for(const [key, item] of Object.entries(value)) if(key !== "$meta") walk(item, source, [...path, key]);
  }
  results.forEach((result, i) => {
    for(const doc of (Array.isArray(result) ? result : [result]) as Array<Doc | null>) {
      if(typeof doc === "object" && doc !== null && typeof doc.id === "string") document(doc, types[i]!);
    }
  });
}
