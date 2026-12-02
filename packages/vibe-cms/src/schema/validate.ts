import type {
  AnySchema,
  ArraySchema,
  AssetSchema,
  DateSchema,
  EnumSchema,
  LinkSchema,
  LiteralSchema,
  NumberSchema,
  ObjectSchema,
  OptionalSchema,
  RecordSchema,
  RefSchema,
  Shape,
  TextSchema,
  UnionSchema,
  JsonObject,
  JsonValue
} from "./types.ts";
import { applies } from "./conditions.ts";
import { isAnchor, isExternalHref, isLinkNode, isLinkValue, linkTarget, normalizeAnchor } from "../links.ts";

/** Keys and array indexes from the document root to a field: `["sessions", 0, "title"]`. */
export type Path = Array<string | number>;

/** A validation problem, as returned with drafts and in `Rejected` errors. */
export interface Issue {
  path: Path,
  message: string
}

/** The normalized value (always set) and its issues (empty when valid). */
export interface ValidationResult<T = unknown> {
  value: T,
  issues: Issue[]
}

/** `v.text({ format })` checks: pattern and message. */
export const formats: Record<string, [RegExp, string]> = {
  email: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Must be an email address"],
  url: [/^(https?:\/\/|\/)\S*$/, "Must be a URL"],
  slug: [/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Must be lowercase letters, numbers and dashes"],
  path: [/^\/(?:[a-z0-9]+(?:[-_.][a-z0-9]+)*(?:\/[a-z0-9]+(?:[-_.][a-z0-9]+)*)*)?$/, "Must be a path like /about/team: lowercase, starting with / and without a trailing /"]
};

/** A whole field bound to a site-wide variable: `{ $var: "phone" }`. Queries return the variable's value instead. */
export interface Binding {
  $var: string
}

/** Whether a stored value is a {@link Binding}. */
export function isBinding(value: unknown): value is Binding {
  return isRecord(value) && typeof value.$var === "string" && Object.keys(value).length === 1;
}

export interface ValidateOptions {
  /**
   * What a text value reads as once its variables are filled in. Length, `format` and `pattern` are
   * checked on that, so `{{site}}/contact` is a URL when the variable is one.
   */
  text?: (value: string, schema: TextSchema) => string
}

/**
 * Validates and normalizes a value against a schema. Unknown object keys are
 * dropped, `Date` instances become ISO strings. References and assets are only
 * checked for shape here; existence is checked by the engine. A field bound to a
 * variable (`{ $var }`) is only checked for shape too; the engine checks the variable.
 */
export function validate<T = unknown>(schema: AnySchema, value: unknown, options: ValidateOptions = {}): ValidationResult<T> {
  const issues: Issue[] = [];
  const result = check(schema, value, [], issues, options);
  return { value: result as T, issues };
}

function check(schema: AnySchema, value: unknown, path: Path, issues: Issue[], options: ValidateOptions = {}): unknown {
  function fail(message: string) {
    issues.push({ path, message });
    return value;
  }
  if(isBinding(value) && schema.type !== "optional" && schema.type !== "literal") return { $var: value.$var };

  if(schema.type === "optional") {
    if(value === undefined || value === null) return undefined;
    return check((schema as OptionalSchema).inner, value, path, issues, options);
  }
  if(value === undefined || value === null) {
    if(schema.type === "literal" && (schema as LiteralSchema).value === null) return null;
    return fail("Required");
  }

  switch(schema.type) {
    case "text": {
      const s = schema as TextSchema;
      if(typeof value !== "string") return fail("Must be text");
      const text = options.text ? options.text(value, s) : value;
      if(s.min !== undefined && text.length < s.min) {
        return fail(s.min === 1 ? "Required" : `Must be at least ${s.min} characters`);
      }
      if(s.max !== undefined && text.length > s.max) return fail(`Must be at most ${s.max} characters`);
      if(s.format && text !== "") {
        const [pattern, message] = formats[s.format]!;
        if(!pattern.test(text)) return fail(message);
      }
      if(s.pattern && !new RegExp(s.pattern).test(text)) return fail("Invalid format");
      return value;
    }
    case "number": {
      const s = schema as NumberSchema;
      if(typeof value !== "number" || Number.isNaN(value)) return fail("Must be a number");
      if(s.integer && !Number.isInteger(value)) return fail("Must be a whole number");
      if(s.min !== undefined && value < s.min) return fail(`Must be at least ${s.min}`);
      if(s.max !== undefined && value > s.max) return fail(`Must be at most ${s.max}`);
      return value;
    }
    case "boolean":
      return typeof value === "boolean" ? value : fail("Must be true or false");
    case "date": {
      const s = schema as DateSchema;
      const date = value instanceof Date ? value : typeof value === "string" ? new Date(value) : undefined;
      if(!date || Number.isNaN(date.getTime())) return fail("Must be a date");
      if(!s.time && typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
      return s.time ? date.toISOString() : date.toISOString().slice(0, 10);
    }
    case "literal":
      return value === (schema as LiteralSchema).value ? value : fail(`Must be ${JSON.stringify((schema as LiteralSchema).value)}`);
    case "enum": {
      const s = schema as EnumSchema;
      return typeof value === "string" && s.values.includes(value) ? value : fail(`Must be one of ${s.values.join(", ")}`);
    }
    case "array": {
      const s = schema as ArraySchema;
      if(!Array.isArray(value)) return fail("Must be a list");
      if(s.min !== undefined && value.length < s.min) return fail(`Must have at least ${s.min} items`);
      if(s.max !== undefined && value.length > s.max) return fail(`Must have at most ${s.max} items`);
      const items = value.map((item, i) => check(s.item, item, [...path, i], issues, options));
      if(s.unique) {
        for(const i of duplicates(s.item, items)) issues.push({ path: [...path, i], message: "Already in this list" });
      }
      return items;
    }
    case "object":
      return checkShape((schema as ObjectSchema).shape, value, path, issues, options);
    case "record": {
      if(!isRecord(value)) return fail("Must be an object");
      const out: { [key: string]: unknown } = {};
      for(const [key, item] of Object.entries(value)) {
        const result = check((schema as RecordSchema).value, item, [...path, key], issues, options);
        if(result !== undefined) out[key] = result;
      }
      return out;
    }
    case "union":
      return checkUnion(schema as UnionSchema, value, path, issues, options);
    case "ref": {
      const s = schema as RefSchema;
      if(s.to !== undefined) return typeof value === "string" && value ? value : fail("Must be a document ID");
      const ref = value as { type?: unknown, id?: unknown };
      if(typeof ref !== "object" || typeof ref.type !== "string" || typeof ref.id !== "string") {
        return fail("Must be a reference");
      }
      return { type: ref.type, id: ref.id };
    }
    case "link":
      return checkLink(schema as LinkSchema, value, path, issues, options);
    case "asset": {
      const s = schema as AssetSchema;
      const asset = value as { asset?: unknown };
      if(typeof asset !== "object" || typeof asset.asset !== "string") return fail("Must be an asset");
      const fields = checkShape(s.fields, value, path, issues, options);
      return { asset: asset.asset, ...(isRecord(fields) ? fields : {}) };
    }
    default:
      return fail(`Unknown field type "${schema.type}"`);
  }
}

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

/** The schema a link's `href` is checked against: text that reads variables. */
export const LINK_HREF: TextSchema = { kind: "field", type: "text" } as TextSchema;

function checkLink(s: LinkSchema, value: unknown, path: Path, issues: Issue[], options: ValidateOptions): unknown {
  function fail(message: string, at: Path = path) {
    issues.push({ path: at, message });
    return value;
  }
  const allowed = s.to?.length ? s.to.map(type => `a ${type}`).join(" or ") : "a page on this site";
  // Text saved before the field was a link reads as a URL; the engine has already matched paths to documents.
  if(s.fromText && typeof value === "string" && value.trim() !== "") value = { href: value };
  if(!isRecord(value)) return fail(s.external ? "Must be a link: a document or a URL" : "Must be a link to a document");
  if(value.to !== undefined && value.to !== null) {
    const to = value.to;
    if(!isRecord(to) || typeof to.type !== "string" || typeof to.id !== "string" || !to.id) {
      return fail("Must be a document: { type, id }", [...path, "to"]);
    }
    if(s.to && !s.to.includes(to.type)) return fail(`Must link to ${allowed}`, [...path, "to"]);
    const anchor = normalizeAnchor(value.anchor);
    if(value.anchor !== undefined && value.anchor !== null && typeof value.anchor !== "string") fail("Must be text", [...path, "anchor"]);
    if(anchor !== undefined && !isAnchor(anchor)) fail("Must be a section ID, like pricing: no spaces", [...path, "anchor"]);
    return { to: { type: to.type, id: to.id }, ...(anchor !== undefined ? { anchor } : {}) };
  }
  if(typeof value.href === "string" && value.href.trim() !== "") {
    if(!s.external) return fail(`Must link to ${allowed}, not a URL`);
    const href = value.href.trim();
    const reads = options.text ? options.text(href, LINK_HREF) : href;
    if(!isExternalHref(reads)) return fail("Must be a URL starting with https://, mailto: or tel:, or a path like /contact", [...path, "href"]);
    return { href };
  }
  return fail("Required");
}

/** Input arrives as untrusted JSON; this is the one place it's treated as a plain object. */
export function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkShape(shape: Shape, value: unknown, path: Path, issues: Issue[], options: ValidateOptions = {}) {
  if(!isRecord(value)) {
    issues.push({ path, message: "Must be an object" });
    return value;
  }
  const out: { [key: string]: unknown } = {};
  for(const [key, field] of Object.entries(shape)) {
    // A field whose `when` doesn't hold isn't checked; a draft keeps its value, publishing leaves it out.
    if(!applies(field, value)) {
      if(value[key] !== undefined && value[key] !== null) out[key] = value[key];
      continue;
    }
    const result = check(field, value[key], [...path, key], issues, options);
    if(result !== undefined) out[key] = result;
  }
  return out;
}

function checkUnion(schema: UnionSchema, value: unknown, path: Path, issues: Issue[], options: ValidateOptions = {}) {
  const candidates = schema.options.filter(option => matchesDiscriminators(option, value));
  let best: { value: unknown, issues: Issue[] } | undefined;
  for(const option of candidates.length ? candidates : schema.options) {
    const attempt: Issue[] = [];
    const result = check(option, value, path, attempt, options);
    if(attempt.length === 0) return result;
    if(!best || attempt.length < best.issues.length) best = { value: result, issues: attempt };
  }
  if(!best) {
    issues.push({ path, message: "No matching variant" });
    return value;
  }
  issues.push(...best.issues);
  return best.value;
}

/** Union variants are told apart by their literal fields (e.g. `kind: v.literal("p")`). */
export function matchesDiscriminators(option: AnySchema, value: unknown): boolean {
  if(option.type !== "object") return false;
  if(typeof value !== "object" || value === null) return false;
  const literals = Object.entries((option as ObjectSchema).shape).filter(([, s]) => s.type === "literal");
  if(literals.length === 0) return false;
  return isRecord(value) && literals.every(([key, s]) => value[key] === (s as LiteralSchema).value);
}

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

export function isRefValue(schema: RefSchema, value: unknown): boolean {
  if(schema.to) return typeof value === "string";
  return isRecord(value) && typeof value.type === "string" && typeof value.id === "string";
}

export function isAssetValue(value: unknown): value is { asset: string } {
  return isRecord(value) && typeof value.asset === "string";
}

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

export function pickUnionOption(schema: UnionSchema, value: unknown): AnySchema | undefined {
  const matched = schema.options.find(option => matchesDiscriminators(option, value));
  if(matched) return matched;
  return schema.options.find(option => validate(option, value).issues.length === 0);
}

/** Resolves a field path (`["seo", "description"]`) to its schema. */
export function schemaAt(schema: AnySchema, path: Path): AnySchema | undefined {
  let current: AnySchema | undefined = schema;
  for(const key of path) {
    while(current?.type === "optional") current = (current as OptionalSchema).inner;
    if(!current) return undefined;
    if(current.type === "object") current = (current as ObjectSchema).shape[key];
    else if(current.type === "array") current = (current as ArraySchema).item;
    else if(current.type === "asset") current = (current as AssetSchema).fields[key];
    else if(current.type === "record") current = (current as RecordSchema).value;
    else return undefined;
  }
  return current;
}

/** Builds an empty value for a schema, used when creating documents and list items. */
export function emptyValue(schema: AnySchema): JsonValue | undefined {
  switch(schema.type) {
    case "optional": return undefined;
    case "text": return "";
    case "number": return 0;
    case "boolean": return false;
    case "date": return undefined;
    case "literal": return (schema as LiteralSchema).value;
    case "enum": return (schema as EnumSchema).values[0];
    case "array": return [];
    case "record": return {};
    case "object": {
      const out: JsonObject = {};
      for(const [key, field] of Object.entries((schema as ObjectSchema).shape)) {
        const value = emptyValue(field);
        if(value !== undefined) out[key] = value;
      }
      return out;
    }
    case "union": return emptyValue((schema as UnionSchema).options[0]!);
    default: return undefined;
  }
}
