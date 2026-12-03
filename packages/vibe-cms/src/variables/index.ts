import * as v from "../schema/builders.ts";
import type {
  AnySchema,
  ArraySchema,
  AssetSchema,
  DocumentData,
  EnumSchema,
  LinkSchema,
  LiteralSchema,
  ObjectSchema,
  OptionalSchema,
  RecordSchema,
  RefSchema,
  Shape,
  TextSchema,
  UnionSchema
} from "../schema/types.ts";
import { isBinding, isRecord, LINK_HREF, pickUnionOption, type Issue, type Path } from "../schema/validate/index.ts";
import { formatterRegistry, type FormatContext, type FormatterRegistry, type ValueKind } from "./formatters.ts";
import { escapeText, parseTemplate, serializeUse, type FormatStep, type VariableUse } from "./tokens.ts";
import { GLOBAL } from "./schema.ts";

export * from "./tokens.ts";
export * from "./formatters.ts";
export { VARIABLES_TYPE, VARIABLES_ID, GLOBAL } from "./schema.ts";
export { isBinding, type Binding } from "../schema/validate/index.ts";

/** What the resolver and checks need from a config: its variables, plugins (for formatters) and defaults. */
export interface VariablesConfig {
  variables?: Shape,
  formatting?: { currency?: string, timeZone?: string },
  plugins?: ReadonlyArray<{ name: string, formatters?: readonly any[] }>
}

/** A variable content can use: one the config declares (each key of an object variable too), or a built-in. */
export interface VariableInfo {
  /** Dot path: `phone`, `office.address.city`, `global.year`. */
  key: string,
  label: string,
  description?: string,
  /** As declared, without `v.optional`. */
  schema: AnySchema,
  /** What it is inside text, or null when it can only be bound to a whole field (objects, images, rich text…). */
  kind: ValueKind | null,
  /** One of the read-only `global.*` ones. */
  builtin: boolean
}

function unwrap(schema: AnySchema): AnySchema {
  return schema.type === "optional" ? (schema as OptionalSchema).inner : schema;
}

function humanize(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What a value of this schema is inside text; null when it can't go in text. */
export function kindOf(schema: AnySchema): ValueKind | null {
  switch(unwrap(schema).type) {
    case "text":
    case "enum":
      return "text";
    case "number": return "number";
    case "date": return "date";
    case "boolean": return "boolean";
    default: return null;
  }
}

/** The read-only variables every site has. */
export const builtinVariables: ReadonlyArray<{ key: string, label: string, description: string, schema: AnySchema }> = [
  { key: `${GLOBAL}.site.name`, label: "Site name", description: "The name set on the Site page", schema: v.text() },
  { key: `${GLOBAL}.year`, label: "Current year", description: "The year when the content is read, e.g. for a copyright line", schema: v.number({ integer: true }) },
  { key: `${GLOBAL}.locale`, label: "Locale", description: "The language code the content is read in", schema: v.text() }
];

const lists = new WeakMap<object, VariableInfo[]>();

/** Every variable content can use, declared ones first (objects before their keys), then the built-ins. */
export function variableList(config: VariablesConfig): VariableInfo[] {
  let list = lists.get(config);
  if(list) return list;
  list = [];
  const out: VariableInfo[] = list;
  function visit(shape: Shape, prefix: string) {
    for(const [key, field] of Object.entries(shape)) {
      const schema = unwrap(field);
      const path = prefix ? `${prefix}.${key}` : key;
      out.push({ key: path, label: field.label ?? schema.label ?? humanize(key), ...(field.description ?? schema.description ? { description: field.description ?? schema.description } : {}), schema, kind: kindOf(schema), builtin: false });
      if(schema.type === "object" && !schema.widget) visit((schema as ObjectSchema).shape, path);
    }
  }
  visit(config.variables ?? {}, "");
  for(const builtin of builtinVariables) list.push({ ...builtin, schema: builtin.schema, kind: kindOf(builtin.schema), builtin: true });
  lists.set(config, list);
  return list;
}

/** A variable by key; undefined for one the site doesn't have. */
export function findVariable(config: VariablesConfig, key: string): VariableInfo | undefined {
  return variableList(config).find(info => info.key === key);
}

/** The value at a dot path. */
export function valueAt(data: unknown, key: string): unknown {
  let current = data;
  for(const part of key.split(".")) {
    if(!isRecord(current)) return undefined;
    current = current[part];
  }
  return current;
}

function empty(value: unknown): boolean {
  return value === undefined || value === null || value === "";
}

/** A locale's values over the default locale's, key by key: what a translation leaves unset, it shares. */
export function mergeValues(primary: DocumentData | null | undefined, fallback: DocumentData | null | undefined): DocumentData {
  if(!fallback) return primary ?? {};
  if(!primary) return fallback;
  const out: DocumentData = { ...fallback };
  for(const [key, value] of Object.entries(primary)) {
    const base = fallback[key];
    if(isRecord(value) && isRecord(base) && !isBinding(value) && !("asset" in value)) out[key] = mergeValues(value as DocumentData, base as DocumentData);
    else if(!empty(value)) out[key] = value;
  }
  return out;
}

/** What resolving needs besides the values: the locale and the site's defaults and name. */
export interface ResolveContext extends FormatContext {
  siteName: string,
  /** When the content is read, for `global.year`. */
  now?: Date
}

/** A rich text `var` node's schema: an object with `kind: "var"` and a text `key`. */
export function isVariableNode(schema: AnySchema): boolean {
  if(schema.type !== "object") return false;
  const shape = (schema as ObjectSchema).shape;
  const kind = shape.kind;
  return kind?.type === "literal" && (kind as LiteralSchema).value === "var" && shape.key?.type === "text";
}

/** A `var` node's use. */
export function nodeUse(node: { key?: unknown, format?: unknown, fallback?: unknown }): VariableUse {
  return {
    key: typeof node.key === "string" ? node.key : "",
    ...(Array.isArray(node.format) && node.format.length ? { format: node.format as FormatStep[] } : {}),
    ...(typeof node.fallback === "string" && node.fallback !== "" ? { fallback: node.fallback } : {})
  };
}

/** Whether text in this field is read for variables: every text field unless `variables: false`. */
export function readsVariables(schema: AnySchema): boolean {
  return schema.type === "text" && (schema as TextSchema).variables !== false;
}

function toText(value: unknown): string {
  if(typeof value === "string") return value;
  if(typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

/**
 * Fills in variables: in text fields' `{{…}}` tokens, rich text `var` nodes (which become `text` nodes)
 * and whole fields bound with `{ $var }`. Never throws: an unknown variable or formatter shows the use's
 * fallback, or nothing.
 */
export class VariableResolver {
  readonly registry: FormatterRegistry;

  constructor(
    readonly config: VariablesConfig,
    readonly values: DocumentData,
    readonly context: ResolveContext
  ) {
    this.registry = formatterRegistry(config);
  }

  /** A variable's raw value: a built-in, or what the site set. */
  value(key: string): unknown {
    if(key === `${GLOBAL}.site.name`) return this.context.siteName;
    if(key === `${GLOBAL}.year`) {
      const now = this.context.now ?? new Date();
      const year = new Intl.DateTimeFormat("en", { year: "numeric", timeZone: this.context.timeZone }).format(now);
      return Number(year) || now.getUTCFullYear();
    }
    if(key === `${GLOBAL}.locale`) return this.context.locale;
    if(key === GLOBAL || key.startsWith(`${GLOBAL}.`)) return undefined;
    return valueAt(this.values, key);
  }

  /** A use as the text shown. */
  format(use: VariableUse): string {
    const info = findVariable(this.config, use.key);
    const raw = info ? this.value(use.key) : undefined;
    if(!info || info.kind === null || empty(raw)) return use.fallback ?? "";
    const out = this.registry.apply(raw, info.kind, use.format ?? [], this.context);
    const text = toText(out.value);
    return text === "" ? use.fallback ?? "" : text;
  }

  /** Text with its tokens filled in and `\{{` unescaped. */
  text(text: string): string {
    if(!text.includes("{{")) return text;
    return parseTemplate(text, this.registry).map(part => (typeof part === "string" ? part : this.format(part.use))).join("");
  }

  /** A value of `schema` with every variable in it filled in. Returns a copy where anything changed. */
  resolve(schema: AnySchema, value: unknown): unknown {
    if(value === undefined || value === null) return value;
    if(isBinding(value)) {
      const bound = this.value(value.$var);
      return bound === undefined || bound === null ? undefined : structuredClone(bound);
    }
    switch(schema.type) {
      case "optional":
        return this.resolve((schema as OptionalSchema).inner, value);
      case "text":
        return typeof value === "string" && readsVariables(schema) ? this.text(value) : value;
      case "array": {
        if(!Array.isArray(value)) return value;
        const item = (schema as ArraySchema).item;
        return value.map(entry => this.resolve(item, entry));
      }
      case "object": {
        if(!isRecord(value)) return value;
        if(isVariableNode(schema)) {
          const marks = value.marks;
          return { kind: "text", text: this.format(nodeUse(value)), ...(Array.isArray(marks) && marks.length ? { marks } : {}) };
        }
        return this.resolveShape((schema as ObjectSchema).shape, value);
      }
      case "asset":
        return isRecord(value) ? this.resolveShape((schema as AssetSchema).fields, value) : value;
      case "link":
        return isRecord(value) && typeof value.href === "string" ? { ...value, href: this.text(value.href) } : value;
      case "record": {
        if(!isRecord(value)) return value;
        const item = (schema as RecordSchema).value;
        return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, this.resolve(item, entry)]));
      }
      case "union": {
        const option = pickUnionOption(schema as UnionSchema, value);
        return option ? this.resolve(option, value) : value;
      }
      default:
        return value;
    }
  }

  private resolveShape(shape: Shape, value: { readonly [key: string]: unknown }) {
    const out: Record<string, unknown> = { ...value };
    for(const [key, field] of Object.entries(shape)) {
      if(!(key in value)) continue;
      const resolved = this.resolve(field, value[key]);
      if(resolved === undefined) delete out[key];
      else out[key] = resolved;
    }
    return out;
  }
}

// --- Finding and checking uses ---------------------------------------------------------

/** A variable used in a document: in text, as a rich text node, or bound to a whole field. */
export interface FoundUse {
  path: Path,
  key: string,
  where: "text" | "node" | "binding",
  /** For text and nodes: how it's formatted. */
  use?: VariableUse,
  /** The field it's in, or bound to. */
  field: AnySchema
}

/** Every variable use in a value, following its schema. */
export function findUses(schema: AnySchema, value: unknown, registry?: FormatterRegistry, path: Path = []): FoundUse[] {
  const found: FoundUse[] = [];
  function visit(s: AnySchema, val: unknown, p: Path) {
    if(val === undefined || val === null) return;
    if(isBinding(val)) {
      found.push({ path: p, key: val.$var, where: "binding", field: s });
      return;
    }
    switch(s.type) {
      case "optional":
        return visit((s as OptionalSchema).inner, val, p);
      case "text":
        if(typeof val === "string" && readsVariables(s) && val.includes("{{")) {
          for(const part of parseTemplate(val, registry)) {
            if(typeof part !== "string") found.push({ path: p, key: part.use.key, where: "text", use: part.use, field: s });
          }
        }
        return;
      case "array":
        if(Array.isArray(val)) val.forEach((item, i) => visit((s as ArraySchema).item, item, [...p, i]));
        return;
      case "object":
        if(!isRecord(val)) return;
        if(isVariableNode(s)) {
          const use = nodeUse(val);
          found.push({ path: p, key: use.key, where: "node", use, field: s });
          return;
        }
        for(const [key, field] of Object.entries((s as ObjectSchema).shape)) visit(field, val[key], [...p, key]);
        return;
      case "asset":
        if(isRecord(val)) for(const [key, field] of Object.entries((s as AssetSchema).fields)) visit(field, val[key], [...p, key]);
        return;
      case "link":
        if(isRecord(val) && typeof val.href === "string") visit(LINK_HREF, val.href, [...p, "href"]);
        return;
      case "record":
        if(isRecord(val)) for(const [key, item] of Object.entries(val)) visit((s as RecordSchema).value, item, [...p, key]);
        return;
      case "union": {
        const option = pickUnionOption(s as UnionSchema, val);
        if(option) visit(option, val, p);
      }
    }
  }
  visit(schema, value, path);
  return found;
}

/**
 * A copy of `value` with every use of the variable `from`, and of its nested keys, changed to `to`
 * (`office.city` → `site.city` when `office` becomes `site`): tokens, rich text nodes and bindings.
 * Tokens that don't change keep their text as written. `count` is how many uses changed.
 */
export function renameUses(schema: AnySchema, value: unknown, from: string, to: string, registry?: FormatterRegistry): { value: unknown, count: number } {
  let count = 0;
  function renamed(key: string): string | null {
    if(key === from) return to;
    if(key.startsWith(`${from}.`)) return `${to}${key.slice(from.length)}`;
    return null;
  }
  function visit(s: AnySchema, val: unknown): unknown {
    if(val === undefined || val === null) return val;
    if(isBinding(val)) {
      const key = renamed(val.$var);
      if(key === null) return val;
      count++;
      return { $var: key };
    }
    switch(s.type) {
      case "optional":
        return visit((s as OptionalSchema).inner, val);
      case "text": {
        if(typeof val !== "string" || !readsVariables(s) || !val.includes("{{")) return val;
        let changed = false;
        const text = parseTemplate(val, registry).map(part => {
          if(typeof part === "string") return escapeText(part);
          const key = renamed(part.use.key);
          if(key === null) return part.raw;
          changed = true;
          count++;
          return serializeUse({ ...part.use, key }, registry);
        }).join("");
        return changed ? text : val;
      }
      case "array":
        return Array.isArray(val) ? val.map(item => visit((s as ArraySchema).item, item)) : val;
      case "object": {
        if(!isRecord(val)) return val;
        if(isVariableNode(s)) {
          const key = typeof val.key === "string" ? renamed(val.key) : null;
          if(key === null) return val;
          count++;
          return { ...val, key };
        }
        const out: Record<string, unknown> = { ...val };
        for(const [key, field] of Object.entries((s as ObjectSchema).shape)) if(key in val) out[key] = visit(field, val[key]);
        return out;
      }
      case "asset": {
        if(!isRecord(val)) return val;
        const out: Record<string, unknown> = { ...val };
        for(const [key, field] of Object.entries((s as AssetSchema).fields)) if(key in val) out[key] = visit(field, val[key]);
        return out;
      }
      case "link": {
        if(!isRecord(val) || typeof val.href !== "string") return val;
        const href = visit(LINK_HREF, val.href);
        return href === val.href ? val : { ...val, href };
      }
      case "record":
        return isRecord(val) ? Object.fromEntries(Object.entries(val).map(([key, item]) => [key, visit((s as RecordSchema).value, item)])) : val;
      case "union": {
        const option = pickUnionOption(s as UnionSchema, val);
        return option ? visit(option, val) : val;
      }
      default:
        return val;
    }
  }
  const result = visit(schema, value);
  return { value: result, count };
}

/** Whether a variable's values can stand in for a field's. */
export function fitsField(field: AnySchema, variable: AnySchema): boolean {
  const f = unwrap(field);
  const s = unwrap(variable);
  if(f.type === "text" && s.type === "enum") return true;
  if(f.type !== s.type) return false;
  switch(f.type) {
    case "ref": return (f as RefSchema).to === (s as RefSchema).to;
    case "link": {
      // Every collection the variable may point at must be one the field may, and URLs only where the field takes them.
      const fieldTo = (f as LinkSchema).to;
      const variableTo = (s as LinkSchema).to;
      const targets = !fieldTo || (variableTo !== undefined && variableTo.every(type => fieldTo.includes(type)));
      return targets && (!(s as LinkSchema).external || Boolean((f as LinkSchema).external));
    }
    case "enum": return (s as EnumSchema).values.every(value => (f as EnumSchema).values.includes(value));
    case "literal": return (f as LiteralSchema).value === (s as LiteralSchema).value;
    case "array": return fitsField((f as ArraySchema).item, (s as ArraySchema).item);
    case "record": return fitsField((f as RecordSchema).value, (s as RecordSchema).value);
    case "object": {
      const fs = (f as ObjectSchema).shape;
      const ss = (s as ObjectSchema).shape;
      return Object.entries(fs).every(([key, schema]) => (ss[key] ? fitsField(schema, ss[key]) : schema.type === "optional"));
    }
    case "union": return JSON.stringify(f) === JSON.stringify(s);
    case "asset": {
      // Every kind of file the variable takes must be one the field takes: an image fits an image
      // field or any file field, not one for PDFs.
      const fieldAccepts = (f as AssetSchema).accept;
      if(!fieldAccepts?.length) return true;
      const variableAccepts = (s as AssetSchema).accept;
      return Boolean(variableAccepts?.length) && variableAccepts!.every(type => fieldAccepts.some(pattern => acceptCovers(pattern, type)));
    }
    default: return true;
  }
}

/** Whether a field's accepted type (`image/*`, `.pdf`, `application/pdf`) covers one a variable takes. */
function acceptCovers(pattern: string, type: string): boolean {
  if(pattern === type || pattern === "*/*" || pattern === "*") return true;
  if(pattern.endsWith("/*")) return type.startsWith(pattern.slice(0, -1));
  return false;
}

/** What a variable is, for messages: "a number", "an image", "an object". */
export function describeSchema(schema: AnySchema): string {
  const s = unwrap(schema);
  switch(s.type) {
    case "text": return "text";
    case "asset": return (s as AssetSchema).accept?.every(type => type.startsWith("image/")) ? "an image" : "a file";
    case "ref": return (s as RefSchema).to ? `a reference to a ${(s as RefSchema).to}` : "a reference";
    case "array": return "a list";
    case "enum": return "a choice";
    case "link": return "a link";
    default: return /^[aeiou]/.test(s.type) ? `an ${s.type}` : `a ${s.type}`;
  }
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for(let i = 1; i <= a.length; i++) {
    let previous = row[0]!;
    row[0] = i;
    for(let j = 1; j <= b.length; j++) {
      const current = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1]!.toLowerCase() === b[j - 1]!.toLowerCase() ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length]!;
}

/** The closest variable to a key that doesn't exist, for "Did you mean…?". */
export function suggestVariable(config: VariablesConfig, key: string): string | undefined {
  let best: { key: string, score: number } | undefined;
  for(const info of variableList(config)) {
    const score = distance(key, info.key);
    if(!best || score < best.score) best = { key: info.key, score };
  }
  return best && best.score <= Math.max(2, Math.floor(key.length / 3)) ? best.key : undefined;
}

/** What's wrong with the variables a document uses: unknown ones, ones that don't fit where they're used, bad formatters. */
export function checkUses(config: VariablesConfig, uses: FoundUse[]): Issue[] {
  const registry = formatterRegistry(config);
  const issues: Issue[] = [];
  for(const found of uses) {
    const info = findVariable(config, found.key);
    const at = found.where === "binding" ? found.path : found.path;
    if(!info) {
      const suggestion = suggestVariable(config, found.key);
      issues.push({ path: at, message: `Unknown variable “${found.key}”${suggestion ? `. Did you mean “${suggestion}”?` : ""}` });
      continue;
    }
    if(found.where === "binding") {
      const field = unwrap(found.field) as { indexed?: boolean, unique?: boolean };
      if(field.indexed || field.unique) issues.push({ path: at, message: "Fields that are indexed or unique can't be bound to a variable, since filtering would see the binding" });
      else if(!fitsField(found.field, info.schema)) issues.push({ path: at, message: `“${found.key}” is ${describeSchema(info.schema)}, which doesn't fit this field` });
      continue;
    }
    if(info.kind === null) {
      issues.push({ path: at, message: `“${found.key}” is ${describeSchema(info.schema)}, which can only be bound to a whole field` });
      continue;
    }
    for(const problem of registry.check(found.use?.format ?? [], info.kind)) issues.push({ path: at, message: problem });
  }
  return issues;
}

/** The formatting defaults from the config. */
export function formatDefaults(config: VariablesConfig): { currency: string, timeZone?: string } {
  return { currency: config.formatting?.currency ?? "USD", ...(config.formatting?.timeZone ? { timeZone: config.formatting.timeZone } : {}) };
}

/** Whether a document's JSON could hold a variable: a token, a binding or a rich text node. A cheap check before walking it. */
export function mightUseVariables(json: string): boolean {
  return json.includes("{{") || json.includes("\"$var\"") || json.includes("\"kind\":\"var\"");
}
