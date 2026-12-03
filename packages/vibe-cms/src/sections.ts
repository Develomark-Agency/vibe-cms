import type { AnySchema, ArraySchema, AssetSchema, LiteralSchema, ObjectSchema, OptionalSchema, RecordSchema, TextSchema, UnionSchema } from "./schema/types.ts";
import { isAnchor, normalizeAnchor } from "./links.ts";
import { applies } from "./schema/conditions.ts";
import { isBinding, isRecord, pickUnionOption, type Issue, type Path } from "./schema/validate/index.ts";

// Section IDs: blocks declared with `defineBlock({ anchor })` get an optional Section ID field, and the
// block's ID is what's typed there or the block's default. Shared by the engine, the editor and site code.

/** The key of a block's Section ID field. Queries return the block's ID there, typed or default. */
export const SECTION_FIELD = "anchor";

/** A section of a document: a block with an ID that links can jump to. */
export interface Section {
  /** The ID links use after the `#`: the typed one, else the block's default. */
  id: string,
  /** Whether the ID was typed, rather than the block's default. */
  typed: boolean,
  /**
   * The block's own field called `anchor`, from a block defined without `defineBlock({ anchor })`: sites that
   * gave their blocks IDs before the CMS did. Links can jump to it, but it isn't checked for duplicates.
   */
  own?: true,
  /** The block's type, e.g. `faq`. */
  block: string,
  /** The block's label in the editor, e.g. `FAQ`. */
  label: string,
  /** The block's first text, e.g. its heading, to tell sections of one kind apart. */
  title?: string,
  /** From the document root to the block. Its Section ID field is at `[...path, "anchor"]`. */
  path: Path
}

/** The Section ID field's schema when an object schema is a block with an ID, else undefined. */
export function sectionField(schema: AnySchema): TextSchema | undefined {
  if(schema.type !== "object") return undefined;
  let field = (schema as ObjectSchema).shape[SECTION_FIELD];
  if(field?.type === "optional") field = (field as OptionalSchema).inner;
  return field?.type === "text" && (field as TextSchema).section !== undefined ? field as TextSchema : undefined;
}

/** A block's ID from its stored value: the typed Section ID, else the default. Undefined when it has neither. */
export function sectionId(field: TextSchema, block: unknown): string | undefined {
  const typed = isRecord(block) ? block[SECTION_FIELD] : undefined;
  if(typeof typed === "string" && typed.trim() !== "") return typed.trim();
  return typeof field.section === "string" ? field.section : undefined;
}

/**
 * A block's own text field called `anchor` (no `defineBlock({ anchor })`), the way sites gave blocks IDs
 * before the CMS did. Links may jump to it; it's never filled in or checked for duplicates.
 */
function ownAnchorField(schema: AnySchema): TextSchema | undefined {
  if(schema.type !== "object" || sectionField(schema)) return undefined;
  const shape = (schema as ObjectSchema).shape;
  if(shape.type?.type !== "literal") return undefined;
  let field = shape[SECTION_FIELD];
  if(field?.type === "optional") field = (field as OptionalSchema).inner;
  return field?.type === "text" ? field as TextSchema : undefined;
}

/** Whether a schema holds an object `matches` picks, memoized per schema. */
function holds(matches: (schema: AnySchema) => boolean): (schema: AnySchema) => boolean {
  const known = new WeakMap<AnySchema, boolean>();
  function check(schema: AnySchema): boolean {
    const cached = known.get(schema);
    if(cached !== undefined) return cached;
    // Recursive schemas come back here before they're known: assume none while walking.
    known.set(schema, false);
    let found: boolean;
    switch(schema.type) {
      case "optional": found = check((schema as OptionalSchema).inner); break;
      case "array": found = check((schema as ArraySchema).item); break;
      case "record": found = check((schema as RecordSchema).value); break;
      case "union": found = (schema as UnionSchema).options.some(check); break;
      case "asset": found = Object.values((schema as AssetSchema).fields).some(check); break;
      case "object": found = matches(schema) || Object.values((schema as ObjectSchema).shape).some(check); break;
      default: found = false;
    }
    known.set(schema, found);
    return found;
  }
  return check;
}

/** Whether a schema holds any block with a Section ID, so values without one needn't be walked. */
export const hasSections = holds(schema => sectionField(schema) !== undefined);

/** Whether a schema holds a block with a Section ID or its own `anchor` field: what `findSections` walks. */
const hasLinkable = holds(schema => sectionField(schema) !== undefined || ownAnchorField(schema) !== undefined);

/** The first text a block holds, for telling sections apart: its heading, usually. */
function blockTitle(schema: ObjectSchema, block: { readonly [key: string]: unknown }): string | undefined {
  for(const [key, field] of Object.entries(schema.shape)) {
    if(key === SECTION_FIELD || key === "type" || key === "_key") continue;
    const inner = field.type === "optional" ? (field as OptionalSchema).inner : field;
    if(inner.type !== "text" || inner.hidden) continue;
    const text = block[key];
    if(typeof text === "string" && text.trim() !== "" && !text.includes("{{")) {
      const line = text.trim().replace(/\s+/g, " ");
      return line.length > 80 ? `${line.slice(0, 77)}…` : line;
    }
  }
  return undefined;
}

/**
 * Every block with an ID in a document, in the order they appear on the page: blocks nested in other blocks
 * come right after the block holding them, and every block list in the document counts, since they render
 * on one page. Blocks declared with `anchor: true` and no typed ID have no ID and aren't listed, and neither
 * are blocks in a field whose `when` doesn't hold.
 */
export function findSections(schema: AnySchema, value: unknown): Section[] {
  const found: Section[] = [];
  if(!hasSections(schema)) return found;
  function visit(s: AnySchema, v: unknown, p: Path) {
    if(v === undefined || v === null || isBinding(v) || !hasLinkable(s)) return;
    switch(s.type) {
      case "optional":
        return visit((s as OptionalSchema).inner, v, p);
      case "array":
        if(Array.isArray(v)) v.forEach((item, i) => visit((s as ArraySchema).item, item, [...p, i]));
        return;
      case "record":
        if(isRecord(v)) for(const [key, item] of Object.entries(v)) visit((s as RecordSchema).value, item, [...p, key]);
        return;
      case "union": {
        const option = pickUnionOption(s as UnionSchema, v);
        if(option) visit(option, v, p);
        return;
      }
      case "asset":
      case "object": {
        if(!isRecord(v)) return;
        const field = sectionField(s);
        if(field) {
          const id = sectionId(field, v);
          const object = s as ObjectSchema;
          const type = object.shape.type?.type === "literal" ? String((object.shape.type as LiteralSchema).value) : "";
          if(id !== undefined) {
            const title = blockTitle(object, v);
            found.push({ id, typed: id !== field.section, block: type, label: object.label ?? type, ...(title ? { title } : {}), path: p });
          }
        } else if(ownAnchorField(s)) {
          const id = normalizeAnchor(v[SECTION_FIELD]);
          if(id !== undefined && isAnchor(id)) {
            const object = s as ObjectSchema;
            const type = String((object.shape.type as LiteralSchema).value);
            const title = blockTitle(object, v);
            found.push({ id, typed: true, own: true, block: type, label: object.label ?? type, ...(title ? { title } : {}), path: p });
          }
        }
        const shape = s.type === "asset" ? (s as AssetSchema).fields : (s as ObjectSchema).shape;
        // A field whose `when` doesn't hold is never published or rendered, so its blocks aren't sections.
        for(const [key, child] of Object.entries(shape)) if(applies(child, v)) visit(child, v[key], [...p, key]);
      }
    }
  }
  visit(schema, value, []);
  return found;
}

/** The IDs of a document's sections. */
export function sectionIds(schema: AnySchema, value: unknown): Set<string> {
  return new Set(findSections(schema, value).map(section => section.id));
}

/**
 * Two sections with one ID: every link to it would jump to the first. Each later one gets an issue on its
 * Section ID field, so publishing is refused until it has its own ID. Drafts save with the issue.
 */
export function sectionIssues(schema: AnySchema, value: unknown): Issue[] {
  const first = new Map<string, Section>();
  const issues: Issue[] = [];
  for(const section of findSections(schema, value)) {
    if(section.own) continue;
    const earlier = first.get(section.id);
    if(!earlier) {
      first.set(section.id, section);
      continue;
    }
    const which = earlier.block === section.block ? `another ${section.label} block` : `the ${earlier.label} block`;
    issues.push({
      path: [...section.path, SECTION_FIELD],
      message: `${which[0]!.toUpperCase()}${which.slice(1)} above already has the ID “${section.id}”, so links to #${section.id} would go there. Give this one its own Section ID.`
    });
  }
  return issues;
}

/** A value with every block's ID filled in: the typed Section ID, else the default. What queries return. */
export function resolveSections<T>(schema: AnySchema, value: T): T {
  if(!hasSections(schema)) return value;
  function map(s: AnySchema, v: unknown): unknown {
    if(v === undefined || v === null || isBinding(v) || !hasSections(s)) return v;
    switch(s.type) {
      case "optional":
        return map((s as OptionalSchema).inner, v);
      case "array":
        return Array.isArray(v) ? v.map(item => map((s as ArraySchema).item, item)) : v;
      case "record":
        return isRecord(v) ? Object.fromEntries(Object.entries(v).map(([key, item]) => [key, map((s as RecordSchema).value, item)])) : v;
      case "union": {
        const option = pickUnionOption(s as UnionSchema, v);
        return option ? map(option, v) : v;
      }
      case "asset":
      case "object": {
        if(!isRecord(v)) return v;
        const out: { [key: string]: unknown } = { ...v };
        const shape = s.type === "asset" ? (s as AssetSchema).fields : (s as ObjectSchema).shape;
        for(const [key, child] of Object.entries(shape)) {
          if(key in out && hasSections(child)) out[key] = map(child, out[key]);
        }
        const field = sectionField(s);
        if(field) {
          const id = sectionId(field, v);
          if(id === undefined) delete out[SECTION_FIELD];
          else out[SECTION_FIELD] = id;
        }
        return out;
      }
      default:
        return v;
    }
  }
  return map(schema, value) as T;
}

function humanize(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A field's labels from the document root, list items by their block's label: `Blocks › Call to action › Link`. */
export function labelAt(schema: AnySchema, value: unknown, path: Path): string {
  const labels: string[] = [];
  let s: AnySchema | undefined = schema;
  let v: unknown = value;
  for(const key of path) {
    while(s && (s.type === "optional" || s.type === "union")) {
      s = s.type === "optional" ? (s as OptionalSchema).inner : pickUnionOption(s as UnionSchema, v);
    }
    if(!s) break;
    if(s.type === "array") {
      s = (s as ArraySchema).item;
      v = Array.isArray(v) ? v[key as number] : undefined;
      let item: AnySchema | undefined = s;
      while(item && (item.type === "optional" || item.type === "union")) {
        item = item.type === "optional" ? (item as OptionalSchema).inner : pickUnionOption(item as UnionSchema, v);
      }
      if(item?.label) labels.push(item.label);
      s = item;
      continue;
    }
    const shape: Record<string, AnySchema> | undefined = s.type === "object" ? (s as ObjectSchema).shape : s.type === "asset" ? (s as AssetSchema).fields : undefined;
    s = shape?.[key as string] ?? (s.type === "record" ? (s as RecordSchema).value : undefined);
    v = isRecord(v) ? v[key as string] : undefined;
    if(s) labels.push(s.label ?? (s.type === "optional" ? (s as OptionalSchema).inner.label : undefined) ?? humanize(String(key)));
  }
  return labels.join(" › ");
}
