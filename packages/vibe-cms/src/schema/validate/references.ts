import type { AnySchema, ArraySchema, AssetSchema, LinkSchema, ObjectSchema, OptionalSchema, RecordSchema, RefSchema, UnionSchema } from "../types.ts";
import { isLinkNode, linkTarget, normalizeAnchor } from "../../links.ts";
import { pickUnionOption } from "./check.ts";
import type { Path } from "./paths.ts";
import { isAssetValue, isBinding, isRecord, isRefValue } from "./value-guards.ts";

export interface FoundReference {
  /** `link`: a link field's document, `{ type, id }`, found at its `to`. */
  kind: "ref" | "asset" | "link",
  schema: RefSchema | AssetSchema | LinkSchema,
  value: unknown,
  path: Path,
  /** A link's section ID, when it has one: a link field's, or a rich text link node's. */
  anchor?: string,
  /** The reference is a rich text link node's `to` (`{ kind: "link", to, anchor? }`). */
  node?: true
}

/** Finds every reference and asset in a (validated) value, following the schema. */
export function findReferences(schema: AnySchema, value: unknown, path: Path = []): FoundReference[] {
  const found: FoundReference[] = [];
  function visit(s: AnySchema, v: unknown, p: Path) {
    if(v === undefined || v === null || isBinding(v)) return;
    switch(s.type) {
      case "optional":
        return visit((s as OptionalSchema).inner, v, p);
      case "record":
        if(isRecord(v)) for(const [key, item] of Object.entries(v)) visit((s as RecordSchema).value, item, [...p, key]);
        return;
      // Malformed values (an invalid draft, content stored under an older schema) aren't references.
      case "ref":
        if(isRefValue(s as RefSchema, v)) found.push({ kind: "ref", schema: s as RefSchema, value: v, path: p });
        return;
      case "link": {
        const target = linkTarget(v);
        const anchor = normalizeAnchor((v as { anchor?: unknown }).anchor);
        if(target) found.push({ kind: "link", schema: s as LinkSchema, value: target, path: [...p, "to"], ...(anchor ? { anchor } : {}) });
        return;
      }
      case "asset":
        if(isAssetValue(v)) found.push({ kind: "asset", schema: s as AssetSchema, value: v, path: p });
        for(const [key, field] of Object.entries((s as AssetSchema).fields)) {
          visit(field, isRecord(v) ? v[key] : undefined, [...p, key]);
        }
        return;
      case "array":
        if(Array.isArray(v)) v.forEach((item, i) => visit((s as ArraySchema).item, item, [...p, i]));
        return;
      case "object": {
        const start = found.length;
        for(const [key, field] of Object.entries((s as ObjectSchema).shape)) {
          visit(field, isRecord(v) ? v[key] : undefined, [...p, key]);
        }
        // A rich text link node: its `to` is a ref, and the node carries the section it jumps to.
        if(isLinkNode(s) && isRecord(v)) {
          const to = found.slice(start).find(f => f.kind === "ref" && f.path.length === p.length + 1 && f.path.at(-1) === "to");
          const anchor = normalizeAnchor(v.anchor);
          if(to) Object.assign(to, { node: true }, anchor ? { anchor } : {});
        }
        return;
      }
      case "union": {
        const option = pickUnionOption(s as UnionSchema, v);
        if(option) visit(option, v, p);
      }
    }
  }
  visit(schema, value, path);
  return found;
}
