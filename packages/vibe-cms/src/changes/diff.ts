import type { AnySchema, ArraySchema, ObjectSchema, RefSchema } from "../schema/types.ts";
import { detailOf, humanize, isKeyedList, isSystemField, optionFor, unwrap, type Detail } from "./schema-fields.ts";
import { deepEqual, isRecord, ITEM_KEY, itemKey, keyable, pathString, type Segment } from "./value-paths.ts";

type Json = unknown;

export interface Change {
  /** `title`, `seo.description`, `blocks[b_8f2].heading`, `tags`. Unique within one branch's changes. */
  path: string,
  segments: Segment[],
  kind: "set" | "add" | "remove" | "move",
  /** The value at the branch's base; `undefined` for an add. For a move, the item's position. */
  before: Json,
  /** The value on the branch; `undefined` for a remove. For a move, the item's new position. */
  after: Json,
  detail: Detail,
  /** Field labels from the root, e.g. `["Blocks", "Hero", "Heading"]`. */
  label: string[],
  /** The field's schema type, for choosing how to show it: `text`, `ref`, `asset`, `array`, `block`… */
  field: string,
  /** For a reference, or a list of them: the content type it points at, when the field names one. */
  ref?: string
}

/** What `after` changes against `before`, field by field, following the schema. */
export function diff(schema: AnySchema, before: unknown, after: unknown): Change[] {
  const out: Change[] = [];
  walk(schema, before, after, [], [], out);
  return out;
}

function walk(schema: AnySchema, before: unknown, after: unknown, segments: Segment[], label: string[], out: Change[]) {
  if(deepEqual(before, after)) return;
  const s = unwrap(schema);
  function push(kind: Change["kind"], b: unknown, a: unknown, detail: Detail, field: string) {
    out.push({ path: pathString(segments), segments, kind, before: b, after: a, detail, label, field });
  }

  if(!s.widget && s.type === "object" && isRecord(before) && isRecord(after)) {
    for(const [key, field] of Object.entries((s as ObjectSchema).shape)) {
      // Hidden and read-only fields are the system's: plugins derive them again when publishing.
      if(key === ITEM_KEY || isSystemField(field)) continue;
      walk(field, before[key], after[key], [...segments, key], [...label, field.label ?? humanize(key)], out);
    }
    return;
  }
  if(!s.widget && s.type === "union" && isRecord(before) && isRecord(after)) {
    const option = optionFor(s, before);
    if(option && option === optionFor(s, after)) return walk(option, before, after, segments, label, out);
    return push("set", before, after, "changed-only", "block");
  }
  if(!s.widget && s.type === "array" && Array.isArray(before) && Array.isArray(after) && isKeyedList(s) && keyable(before, after)) {
    return diffList(s as ArraySchema, before, after, segments, label, out);
  }
  const target = s.type === "array" ? unwrap((s as ArraySchema).item) : s;
  const ref = target.type === "ref" ? (target as RefSchema).to : undefined;
  out.push({ path: pathString(segments), segments, kind: "set", before, after, detail: detailOf(s), label, field: s.type, ...(ref ? { ref } : {}) });
}

/** The label of a list item: its block or object label. */
function itemLabel(list: ArraySchema, item: unknown): string {
  return optionFor(list.item, item)?.label ?? "Item";
}

function diffList(list: ArraySchema, before: unknown[], after: unknown[], segments: Segment[], label: string[], out: Change[]) {
  const beforeKeys = before.map(item => itemKey(item)!);
  const afterKeys = after.map(item => itemKey(item)!);
  const beforeSet = new Set(beforeKeys);
  const afterSet = new Set(afterKeys);
  function at(key: string): Segment[] {
    return [...segments, { key }];
  }
  for(const [i, key] of beforeKeys.entries()) {
    if(afterSet.has(key)) continue;
    out.push({ path: pathString(at(key)), segments: at(key), kind: "remove", before: before[i], after: undefined, detail: "changed-only", label: [...label, itemLabel(list, before[i])], field: "block" });
  }
  // Items that kept their place relative to each other aren't moved; the rest are.
  const common = afterKeys.filter(key => beforeSet.has(key));
  const stay = longestIncreasing(common.map(key => beforeKeys.indexOf(key)));
  const stayKeys = new Set(stay.map(i => beforeKeys[i]!));
  for(const [i, key] of afterKeys.entries()) {
    const item = after[i];
    const itemLabels = [...label, itemLabel(list, item)];
    if(!beforeSet.has(key)) {
      out.push({ path: pathString(at(key)), segments: at(key), kind: "add", before: undefined, after: item, detail: "changed-only", label: itemLabels, field: "block" });
      continue;
    }
    if(!stayKeys.has(key)) {
      out.push({ path: pathString(at(key)), segments: at(key), kind: "move", before: beforeKeys.indexOf(key), after: i, detail: "value", label: itemLabels, field: "block" });
    }
    walk(list.item, before[beforeKeys.indexOf(key)], item, at(key), itemLabels, out);
  }
}

/** Indices (into `values`' values) of a longest strictly increasing subsequence. */
function longestIncreasing(values: number[]): number[] {
  const tails: number[] = [];
  const prev: number[] = Array.from({ length: values.length }, () => -1);
  for(const [i, value] of values.entries()) {
    let lo = 0;
    let hi = tails.length;
    while(lo < hi) {
      const mid = (lo + hi) >> 1;
      if(values[tails[mid]!]! < value) lo = mid + 1;
      else hi = mid;
    }
    if(lo > 0) prev[i] = tails[lo - 1]!;
    tails[lo] = i;
  }
  const out: number[] = [];
  for(let i = tails.length ? tails[tails.length - 1]! : -1; i >= 0; i = prev[i]!) out.unshift(values[i]!);
  return out;
}
