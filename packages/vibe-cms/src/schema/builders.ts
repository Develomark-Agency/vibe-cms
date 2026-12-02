import type {
  AnySchema,
  ArrayOptions,
  ArraySchema,
  AssetOptions,
  AssetSchema,
  BooleanOptions,
  BooleanSchema,
  DateOptions,
  DateSchema,
  EnumOptions,
  EnumSchema,
  Exclusive,
  FieldOptions,
  Input,
  LinkOptions,
  LinkSchema,
  LiteralSchema,
  NumberOptions,
  NumberSchema,
  ObjectSchema,
  OptionalSchema,
  Output,
  Primitive,
  RecordOptions,
  RecordSchema,
  RefOptions,
  RefSchema,
  Shape,
  TextOptions,
  TextSchema,
  UnionSchema,
  When
} from "./types.ts";
import type { CollectionMarker } from "../config.ts";
import { withStandard } from "./standard.ts";

export type * from "./types.ts";

/** The stored shape of a schema (or collection), as written by editors and the API. */
export type Infer<S> = S extends CollectionMarker<any, infer O> ? Input<O> : Input<S>;
/** The shape returned by queries: assets resolved to records with URLs. */
export type InferOutput<S> = S extends CollectionMarker<any, infer O> ? Output<O> : Output<S>;

/** A string. `format` checks emails, URLs, slugs or site paths; `unique` (top-level only) is per type and locale. */
export function text<const O extends TextOptions = {}>(options: O = {} as O): TextSchema & When<O> {
  return withStandard<TextSchema>({ kind: "field", type: "text", ...options }) as TextSchema & When<O>;
}

/** A number. `integer` refuses fractions; `step` is the editor's increment. */
export function number<const O extends NumberOptions = {}>(options: O = {} as O): NumberSchema & When<O> {
  return withStandard<NumberSchema>({ kind: "field", type: "number", ...options }) as NumberSchema & When<O>;
}

/** True or false: a switch in the editor. */
export function boolean<const O extends BooleanOptions = {}>(options: O = {} as O): BooleanSchema & When<O> {
  return withStandard<BooleanSchema>({ kind: "field", type: "boolean", ...options }) as BooleanSchema & When<O>;
}

/** An ISO 8601 string: a date, or a date and time with `time: true`. Queries compare it as a string, and accept `Date`. */
export function date<const O extends DateOptions = {}>(options: O = {} as O): DateSchema & When<O> {
  return withStandard<DateSchema>({ kind: "field", type: "date", ...options }) as DateSchema & When<O>;
}

/** Exactly one value. Mostly the discriminant of a union member: `kind: v.literal("link")`. */
export function literal<const V extends Primitive, const O extends FieldOptions<V> = {}>(value: V, options: O = {} as O): LiteralSchema<V> & When<O> {
  return withStandard<LiteralSchema<V>>({ kind: "field", type: "literal", value, ...options }) as LiteralSchema<V> & When<O>;
}

// `enum` is reserved, so the builder is exported under that name below.
/** One of a fixed set of strings, exported as `v.enum`. `labels` sets what the editor shows. */
function enumeration<const V extends string, const O extends EnumOptions<V> = {}>(values: readonly V[], options: O = {} as O): EnumSchema<V> & When<O> {
  return withStandard<EnumSchema<V>>({ kind: "field", type: "enum", values, ...options }) as EnumSchema<V> & When<O>;
}

export { enumeration as enum };

/** Makes a field optional. Fields are required otherwise (an empty array satisfies a required array). */
export function optional<S extends AnySchema>(inner: S): OptionalSchema<S> {
  return withStandard({ kind: "field", type: "optional", inner });
}

/**
 * A list of `item`. `min`/`max` count items; `unique` refuses the same item twice; `exclusive` (lists of
 * references) lets a document be in this field on only one document. See `vibe-cms docs references`.
 */
export function array<S extends AnySchema, const O extends ArrayOptions<Input<S>> = {}>(item: S, options: O = {} as O): ArraySchema<S> & When<O> & Exclusive<O> {
  return withStandard<ArraySchema<S>>({ kind: "field", type: "array", item, ...options }) as ArraySchema<S> & When<O> & Exclusive<O>;
}

/**
 * Fields grouped under one key, and the root of every content type. Keys it doesn't declare
 * are dropped on write. See `vibe-cms docs schemas`.
 */
export function object<S extends Shape, const O extends FieldOptions<Input<ObjectSchema<S>>> = {}>(shape: S, options: O = {} as O): ObjectSchema<S> & When<O> {
  return withStandard<ObjectSchema<S>>({ kind: "field", type: "object", shape, ...options }) as ObjectSchema<S> & When<O>;
}

/**
 * Any number of keys, each holding a `value`: `v.record(v.union([v.text(), v.number()]))`. For data whose keys
 * aren't known up front, like a formatter's arguments. The editor has no control of its own for it.
 */
export function record<S extends AnySchema, const O extends RecordOptions<Input<S>> = {}>(value: S, options: O = {} as O): RecordSchema<S> & When<O> {
  return withStandard<RecordSchema<S>>({ kind: "field", type: "record", value, ...options }) as RecordSchema<S> & When<O>;
}

/**
 * One of several schemas. For objects, give each a `v.literal` discriminant so values (and
 * TypeScript types) can be told apart; the editor shows a type picker.
 */
export function union<const S extends readonly AnySchema[], const O extends FieldOptions<Input<S[number]>> = {}>(
  options: S,
  fieldOptions: O = {} as O
): UnionSchema<S> & When<O> {
  return withStandard<UnionSchema<S>>({ kind: "field", type: "union", options, ...fieldOptions }) as UnionSchema<S> & When<O>;
}

/**
 * A reference to a document of type `to` (stores its ID), or to any document when omitted
 * (stores `{ type, id }`). Writes check the target exists; queries expand it with `with`.
 * `where` limits it to documents with certain values: `v.ref("town", { where: { state: ["FL"] } })`.
 * See `vibe-cms docs references`.
 */
export function ref<const To extends string | undefined = undefined, const O extends RefOptions = {}>(to?: To, options: O = {} as O): RefSchema<To> & When<O> {
  return withStandard<RefSchema<To>>({ kind: "field", type: "ref", ...(to === undefined ? {} : { to }), ...options } as Omit<RefSchema<To>, "~standard">) as RefSchema<To> & When<O>;
}

/**
 * A link: to a document on this site, or with `external: true` also to a URL. Stores `{ to: { type, id }, anchor? }`
 * (or `{ href }`), never a path, so it follows the document when its address changes, and the document can't be
 * deleted while linked. Queries add `href`, worked out from the target collection's `url`.
 * See `vibe-cms docs links`.
 *
 * ```ts
 * cta: v.object({ label: v.text(), link: v.link({ to: ["page", "service"], external: true }) })
 * ```
 */
export function link<const To extends string = string, const External extends boolean = false, const O extends LinkOptions<To, External> = LinkOptions<To, External>>(
  options: O & LinkOptions<To, External> = {} as O
): LinkSchema<To, External> & When<O> {
  const { to, ...rest } = options;
  return withStandard<LinkSchema<To, External>>({
    kind: "field",
    type: "link",
    ...(to === undefined ? {} : { to: [...to] }),
    ...rest
  } as Omit<LinkSchema<To, External>, "~standard">) as LinkSchema<To, External> & When<O>;
}

/**
 * A media library file plus per-usage `fields` (stores `{ asset, …fields }`, never a URL). Queries
 * add `url`, `mime`, `size` and dimensions. The presets in `vibe-cms/media` build on it.
 * See `vibe-cms docs media`.
 */
export function asset<F extends Shape = {}, const O extends AssetOptions<F> = AssetOptions<F>>(options: O & AssetOptions<F> = {} as O): AssetSchema<F> & When<O> {
  const { maxSize, fields, ...rest } = options;
  return withStandard<AssetSchema<F>>({
    kind: "field",
    type: "asset",
    ...rest,
    ...(maxSize === undefined ? {} : { maxSize: parseSize(maxSize) }),
    fields: (fields ?? {}) as F
  }) as AssetSchema<F> & When<O>;
}

const units: Record<string, number> = { b: 1, kb: 1e3, mb: 1e6, gb: 1e9, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3 };

/** `"5MB"` → 5000000. Decimal (`kb`, `mb`, `gb`) and binary (`kib`, `mib`, `gib`) units. */
export function parseSize(size: string | number): number {
  if(typeof size === "number") return size;
  const match = /^\s*([\d.]+)\s*([a-z]*)\s*$/i.exec(size);
  const unit = units[(match?.[2] || "b").toLowerCase()];
  if(!match || unit === undefined) throw new Error(`vibe-cms: invalid size "${size}"`);
  return Math.round(Number(match[1]) * unit);
}

/** Any field schema. */
export type Schema = AnySchema;

/** Whether a value is a field schema built with `v`. */
export function isSchema(value: unknown): value is AnySchema {
  return typeof value === "object" && value !== null && (value as { kind?: unknown }).kind === "field";
}

/** The schema inside `v.optional`, or the schema itself. */
export function unwrapOptional(schema: AnySchema): AnySchema {
  return schema.type === "optional" ? (schema as OptionalSchema).inner : schema;
}
