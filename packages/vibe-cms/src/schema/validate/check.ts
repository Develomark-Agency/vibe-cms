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
  UnionSchema
} from "../types.ts";
import { applies } from "../conditions.ts";
import { checkLink } from "./check-link.ts";
import type { Path } from "./paths.ts";
import { duplicates } from "./unique.ts";
import { isBinding, isRecord } from "./value-guards.ts";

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

export function pickUnionOption(schema: UnionSchema, value: unknown): AnySchema | undefined {
  const matched = schema.options.find(option => matchesDiscriminators(option, value));
  if(matched) return matched;
  return schema.options.find(option => validate(option, value).issues.length === 0);
}
