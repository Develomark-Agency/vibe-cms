import type {
  AnySchema,
  ArraySchema,
  AssetSchema,
  EnumSchema,
  LiteralSchema,
  ObjectSchema,
  OptionalSchema,
  Primitive,
  RecordSchema,
  Shape,
  UnionSchema
} from "./types.ts";

/**
 * A condition on sibling fields, as data: each key names a field in the same object, each value is the value it
 * must have, or a list of values it may have (one of). Every key must hold.
 *
 * ```ts
 * { hasPage: true }               // equal to a value
 * { kind: ["video", "embed"] }    // one of these values
 * ```
 */
export type Condition = { readonly [field: string]: Primitive | readonly Primitive[] };

/**
 * Whether `values` (the object holding the fields a condition names) meets the condition. A field without a
 * value is `null`, and also counts as `false`: a switch that was never turned on is off, so `{ hasPage: false }`
 * matches a document saved before the field existed.
 */
export function matches(condition: Condition, values: unknown): boolean {
  const record = typeof values === "object" && values !== null && !Array.isArray(values) ? values as Record<string, unknown> : {};
  return Object.entries(condition).every(([key, expected]) => {
    const actual = record[key] ?? null;
    const allowed: readonly Primitive[] = Array.isArray(expected) ? expected : [expected ?? null];
    return allowed.includes(actual as Primitive) || (actual === null && allowed.includes(false));
  });
}

/** A field's `when`, on the field or inside its `v.optional`. */
export function conditionOf(field: AnySchema): Condition | undefined {
  if(field.when) return field.when;
  return field.type === "optional" ? (field as OptionalSchema).inner.when : undefined;
}

/** Whether a field of an object applies, given the object's values: it has no `when`, or its `when` holds. */
export function applies(field: AnySchema, values: unknown): boolean {
  const condition = conditionOf(field);
  return !condition || matches(condition, values);
}

/** Describes a condition in words: "has page is true", "kind is one of video, embed". */
export function describeCondition(condition: Condition, shape?: Shape): string {
  return Object.entries(condition).map(([key, expected]) => {
    const name = shape?.[key]?.label ?? (shape?.[key]?.type === "optional" ? (shape[key] as OptionalSchema).inner.label : undefined) ?? key;
    return Array.isArray(expected)
      ? `${name} is one of ${expected.map(value => JSON.stringify(value)).join(", ")}`
      : `${name} is ${JSON.stringify(expected)}`;
  }).join(" and ");
}

/** A field whose condition doesn't hold but which has a value, as found by {@link inactiveFields}. */
export interface InactiveField {
  path: Array<string | number>,
  condition: Condition,
  shape: Shape
}

type Visitor = (shape: Shape, value: Record<string, unknown>, path: Array<string | number>) => void;

/** Calls `fn` for every object (and asset fields) in a value, following the schema. */
function eachObject(schema: AnySchema, value: unknown, fn: Visitor, path: Array<string | number> = []) {
  if(value === undefined || value === null) return;
  switch(schema.type) {
    case "optional": return eachObject((schema as OptionalSchema).inner, value, fn, path);
    case "array":
      if(Array.isArray(value)) value.forEach((item, i) => eachObject((schema as ArraySchema).item, item, fn, [...path, i]));
      return;
    case "record":
      if(isObject(value)) for(const [key, item] of Object.entries(value)) eachObject((schema as RecordSchema).value, item, fn, [...path, key]);
      return;
    case "union": {
      const option = (schema as UnionSchema).options.find(o => o.type === "object" && discriminated(o as ObjectSchema, value));
      if(option) eachObject(option, value, fn, path);
      return;
    }
    case "object":
    case "asset": {
      if(!isObject(value)) return;
      const shape = schema.type === "asset" ? (schema as AssetSchema).fields : (schema as ObjectSchema).shape;
      fn(shape, value, path);
      for(const [key, field] of Object.entries(shape)) {
        if(applies(field, value)) eachObject(field, value[key], fn, [...path, key]);
      }
    }
  }
}

function discriminated(option: ObjectSchema, value: unknown): boolean {
  if(!isObject(value)) return false;
  const literals = Object.entries(option.shape).filter(([, s]) => s.type === "literal");
  return literals.length > 0 && literals.every(([key, s]) => value[key] === (s as LiteralSchema).value);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Fields that hold a value although their `when` doesn't hold: hidden in the editor, and left out when publishing. */
export function inactiveFields(schema: AnySchema, value: unknown): InactiveField[] {
  const found: InactiveField[] = [];
  eachObject(schema, value, (shape, values, path) => {
    for(const [key, field] of Object.entries(shape)) {
      const condition = conditionOf(field);
      if(condition && values[key] !== undefined && !matches(condition, values)) found.push({ path: [...path, key], condition, shape });
    }
  });
  return found;
}

/** A copy of a value without the fields whose `when` doesn't hold: what gets published. */
export function stripInactive<T>(schema: AnySchema, value: T): T {
  if(!hasConditions(schema)) return value;
  const copy = structuredClone(value);
  eachObject(schema, copy, (shape, values) => {
    for(const [key, field] of Object.entries(shape)) {
      if(!applies(field, values)) delete values[key];
    }
  });
  return copy;
}

const conditional = new WeakMap<AnySchema, boolean>();

/** Whether a schema has any field with `when`, so values without them needn't be walked. */
export function hasConditions(schema: AnySchema): boolean {
  const known = conditional.get(schema);
  if(known !== undefined) return known;
  let found = Boolean(schema.when);
  switch(schema.type) {
    case "optional": found ||= hasConditions((schema as OptionalSchema).inner); break;
    case "array": found ||= hasConditions((schema as ArraySchema).item); break;
    case "record": found ||= hasConditions((schema as RecordSchema).value); break;
    case "union": found ||= (schema as UnionSchema).options.some(hasConditions); break;
    case "asset": found ||= Object.values((schema as AssetSchema).fields).some(hasConditions); break;
    case "object": found ||= Object.values((schema as ObjectSchema).shape).some(hasConditions); break;
  }
  conditional.set(schema, found);
  return found;
}

/**
 * Problems with the conditions in a schema, for `defineConfig`: a condition naming a field the object doesn't have,
 * one that itself has `when`, or a value the field can't hold (checked for booleans, enums and literals).
 */
export function conditionErrors(schema: AnySchema, where: string): string[] {
  const errors: string[] = [];
  function visit(s: AnySchema, at: string) {
    switch(s.type) {
      case "optional": return visit((s as OptionalSchema).inner, at);
      case "array": return visit((s as ArraySchema).item, `${at}[]`);
      case "record": return visit((s as RecordSchema).value, `${at}.*`);
      case "union": return (s as UnionSchema).options.forEach(option => visit(option, at));
      case "object":
      case "asset": {
        const shape = s.type === "asset" ? (s as AssetSchema).fields : (s as ObjectSchema).shape;
        for(const [key, field] of Object.entries(shape)) {
          const name = at ? `${at}.${key}` : key;
          const condition = conditionOf(field);
          if(condition) errors.push(...checkCondition(condition, shape, key, name));
          visit(field, name);
        }
      }
    }
  }
  function checkCondition(condition: Condition, shape: Shape, key: string, name: string): string[] {
    const out: string[] = [];
    const prefix = `${where}: "${name}" has \`when\``;
    if(Object.keys(condition).length === 0) out.push(`${prefix} with no fields`);
    for(const [on, expected] of Object.entries(condition)) {
      const sibling = shape[on];
      if(on === key) { out.push(`${prefix} on itself`); continue; }
      if(!sibling) { out.push(`${prefix} on "${on}", which isn't a field next to it`); continue; }
      if(conditionOf(sibling)) { out.push(`${prefix} on "${on}", which has \`when\` itself; conditions can't depend on conditional fields`); continue; }
      const allowed = possibleValues(sibling);
      const wrong = (Array.isArray(expected) ? expected : [expected]).filter(value => allowed && !allowed.includes(value));
      if(wrong.length) {
        out.push(`${prefix} on "${on}" = ${wrong.map(value => JSON.stringify(value)).join(", ")}, which "${on}" can't hold (it holds ${allowed!.map(value => JSON.stringify(value)).join(", ")})`);
      }
    }
    return out;
  }
  visit(schema, "");
  return errors;
}

/** The values a field can hold, when they're few enough to list: booleans, enums and literals. */
export function possibleValues(field: AnySchema): Primitive[] | undefined {
  const optional = field.type === "optional";
  const inner = optional ? (field as OptionalSchema).inner : field;
  let values: Primitive[];
  switch(inner.type) {
    case "boolean": values = [true, false]; break;
    case "enum": values = [...(inner as EnumSchema).values]; break;
    case "literal": values = [(inner as LiteralSchema).value]; break;
    default: return undefined;
  }
  return optional ? [...values, null] : values;
}
