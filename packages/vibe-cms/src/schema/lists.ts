import type {
  AnySchema,
  ArraySchema,
  AssetSchema,
  ObjectSchema,
  OptionalSchema,
  RecordSchema,
  RefSchema,
  UnionSchema
} from "./types.ts";
import { possibleValues } from "./conditions.ts";

// Rules on lists of references: `unique` and `exclusive` on arrays, `where` on `v.ref`. `unique` is checked by
// `validate`; `where` and `exclusive` need other documents, so the engine checks them.

function unwrap(schema: AnySchema): AnySchema {
  return schema.type === "optional" ? (schema as OptionalSchema).inner : schema;
}

/** A top-level `exclusive: true` list of references: its key and the content type it lists. */
export interface ExclusiveField {
  key: string,
  to: string
}

const exclusiveCache = new WeakMap<ObjectSchema, ExclusiveField[]>();

/** A content type's `exclusive` fields. Only top-level lists of targeted references can be (see `listRuleErrors`). */
export function exclusiveFields(schema: ObjectSchema): ExclusiveField[] {
  const known = exclusiveCache.get(schema);
  if(known) return known;
  const found: ExclusiveField[] = [];
  for(const [key, field] of Object.entries(schema.shape)) {
    const inner = unwrap(field);
    if(inner.type !== "array" || !(inner as ArraySchema).exclusive) continue;
    const item = unwrap((inner as ArraySchema).item);
    if(item.type === "ref" && (item as RefSchema).to) found.push({ key, to: (item as RefSchema).to! });
  }
  exclusiveCache.set(schema, found);
  return found;
}

const whereCache = new WeakMap<AnySchema, boolean>();

/** Whether a schema has a `v.ref` with `where` anywhere, so documents without one needn't be checked. */
export function hasWhere(schema: AnySchema): boolean {
  const known = whereCache.get(schema);
  if(known !== undefined) return known;
  let found: boolean;
  switch(schema.type) {
    case "ref": found = Boolean((schema as RefSchema).where); break;
    case "optional": found = hasWhere((schema as OptionalSchema).inner); break;
    case "array": found = hasWhere((schema as ArraySchema).item); break;
    case "record": found = hasWhere((schema as RecordSchema).value); break;
    case "union": found = (schema as UnionSchema).options.some(hasWhere); break;
    case "asset": found = Object.values((schema as AssetSchema).fields).some(hasWhere); break;
    case "object": found = Object.values((schema as ObjectSchema).shape).some(hasWhere); break;
    default: found = false;
  }
  whereCache.set(schema, found);
  return found;
}

/** Field types a `where` can compare: ones stored as a single text, number or true/false. */
const COMPARABLE = new Set(["text", "number", "boolean", "date", "enum", "literal", "ref"]);

/**
 * Problems with `unique`, `exclusive` and `where` in a site's collections, for `defineConfig`: `exclusive` on
 * anything but a top-level list of references to one content type, and a `where` without a target, naming a
 * field the target doesn't have (or one it can't compare), or a value that field can't hold.
 */
export function listRuleErrors(collections: Record<string, { schema: ObjectSchema }>): string[] {
  const errors: string[] = [];
  for(const [type, { schema }] of Object.entries(collections)) {
    const prefix = `content type "${type}"`;
    function visit(s: AnySchema, at: string, topLevel: boolean) {
      switch(s.type) {
        case "optional": return visit((s as OptionalSchema).inner, at, topLevel);
        case "array": {
          const array = s as ArraySchema;
          const item = unwrap(array.item);
          if(array.exclusive) {
            if(item.type !== "ref" || !(item as RefSchema).to) {
              errors.push(`${prefix}: "${at}" has \`exclusive\`, which is for lists of references to one content type, like v.array(v.ref("service"), { exclusive: true }). For other values, use \`unique\` on a top-level text field`);
            } else if(!topLevel) {
              errors.push(`${prefix}: "${at}" has \`exclusive\`, which only works on a top-level field`);
            }
          }
          return visit(array.item, `${at}[]`, false);
        }
        case "record": return visit((s as RecordSchema).value, `${at}.*`, false);
        case "union": return (s as UnionSchema).options.forEach(option => visit(option, at, false));
        case "object":
        case "asset": {
          const shape = s.type === "asset" ? (s as AssetSchema).fields : (s as ObjectSchema).shape;
          for(const [key, field] of Object.entries(shape)) visit(field, at ? `${at}.${key}` : key, at === "" && s === schema);
          return;
        }
        case "ref": {
          const ref = s as RefSchema;
          if(ref.where) errors.push(...whereErrors(ref, `${prefix}: "${at}" has \`where\``));
        }
      }
    }
    function whereErrors(ref: RefSchema, where: string): string[] {
      if(!ref.to) return [`${where}, which needs a target: v.ref("type", { where })`];
      const target = collections[ref.to];
      if(!target) return [];
      const entries = Object.entries(ref.where!);
      if(entries.length === 0) return [`${where} with no fields`];
      const out: string[] = [];
      for(const [on, expected] of entries) {
        const field = target.schema.shape[on];
        if(!field) {
          out.push(`${where} on "${on}", which isn't a field of "${ref.to}" (only its top-level fields can be used)`);
          continue;
        }
        const inner = unwrap(field);
        if(!COMPARABLE.has(inner.type)) {
          out.push(`${where} on "${on}", a ${inner.type} field of "${ref.to}"; only text, numbers, dates, switches, choices and references can be compared`);
          continue;
        }
        const allowed = possibleValues(field);
        const wrong = (Array.isArray(expected) ? expected : [expected]).filter(value => allowed && !allowed.includes(value));
        if(wrong.length) {
          out.push(`${where} on "${on}" = ${wrong.map(value => JSON.stringify(value)).join(", ")}, which "${ref.to}.${on}" can't hold (it holds ${allowed!.map(value => JSON.stringify(value)).join(", ")})`);
        }
      }
      return out;
    }
    visit(schema, "", true);
  }
  return errors;
}
