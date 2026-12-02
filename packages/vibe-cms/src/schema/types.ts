import type { IconName } from "../icons.ts";
import type { WidgetDescriptor } from "../descriptor.ts";
import type { StandardProps } from "./standard.ts";
import type { Condition } from "./conditions.ts";

export type { Condition } from "./conditions.ts";

/** Phantom carrier for a schema's stored (input) and query result (output) types. */
export interface Types<I, O = I> {
  input: I,
  output: O
}

/** Any value a document can hold. Content is stored as JSON. */
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | JsonObject;
export type JsonObject = { [key: string]: JsonValue | undefined };

/**
 * A document's data when the content type isn't known statically: inside the
 * engine, the schema-driven editor, and plugins written for any site.
 */
export type DocumentData = JsonObject;

export interface BaseSchema<I = unknown, O = I> {
  kind: "field",
  type: string,
  label?: string,
  description?: string,
  icon?: IconName,
  widget?: WidgetDescriptor<any, any>,
  /** Shown but not editable, e.g. a value a plugin derives on write. */
  readOnly?: boolean,
  /** Not shown in the editor at all. */
  hidden?: boolean,
  /** Applies only when sibling fields have these values. See {@link FieldOptions.when}. */
  when?: Condition,
  readonly "~types"?: Types<I, O>,
  /**
   * Standard Schema and Standard JSON Schema, for the stored shape. Non-enumerable, so
   * schemas that arrive as JSON (as in the editor) don't carry it.
   */
  readonly "~standard": StandardProps<I>
}

export type AnySchema = BaseSchema<any, any>;

/** Options every field accepts. The widget must edit this field's value type. */
export interface FieldOptions<T> {
  label?: string,
  description?: string,
  /** Shown in the editor next to the label, e.g. for a block in a page's "Add block" menu. */
  icon?: IconName,
  widget?: WidgetDescriptor<T, any>,
  /** Shown but not editable, e.g. a value a plugin derives on write. */
  readOnly?: boolean,
  /** Not shown in the editor at all. */
  hidden?: boolean,
  /**
   * The field applies only when sibling fields (in the same object) have these values: `{ hasPage: true }`, or
   * one of several, `{ kind: ["video", "embed"] }`. Otherwise it's hidden in the editor (its draft value kept),
   * not validated, and left out when publishing. Optional in query results. See `vibe-cms docs schemas`.
   */
  when?: Condition
}

/** `{ when }` when options set one, so the field is optional in the types. */
export type When<O> = O extends { readonly when: infer C extends Condition } ? { when: C } : {};

export interface TextOptions extends FieldOptions<string> {
  /** Minimum length. `min: 1` refuses empty strings. */
  min?: number,
  /** Maximum length. */
  max?: number,
  /** `path`: a site path like `/about/team` (lowercase, no trailing slash). */
  format?: "email" | "url" | "slug" | "path",
  /** A regular expression (source, not a literal) the value must match. */
  pattern?: string,
  /** A textarea in the editor. */
  multiline?: boolean,
  /** Adds a database index, for fields you often filter or sort on. Filtering works without it. */
  indexed?: boolean,
  /** No two documents of this type may share the value in the same locale. Top-level fields only. */
  unique?: boolean,
  /**
   * `false`: `{{…}}` is just text here, never a site-wide variable. For code, or text in another
   * templating language. See `vibe-cms docs variables`.
   */
  variables?: false
}

export interface TextSchema extends BaseSchema<string>, Omit<TextOptions, "widget" | "label" | "description"> {
  type: "text",
  /**
   * Set by `defineBlock({ anchor })` on a block's Section ID field: the ID the block gets when none is
   * typed, or `true` for a block whose ID has no default. Not an option of `v.text()`.
   */
  section?: string | true
}

export interface NumberOptions extends FieldOptions<number> {
  min?: number,
  max?: number,
  /** Refuse fractions. */
  integer?: boolean,
  /** The editor's increment. Not validated. */
  step?: number,
  /** Adds a database index, for fields you often filter or sort on. */
  indexed?: boolean
}

export interface NumberSchema extends BaseSchema<number>, Omit<NumberOptions, "widget" | "label" | "description"> {
  type: "number"
}

export interface BooleanOptions extends FieldOptions<boolean> {
  indexed?: boolean
}

export interface BooleanSchema extends BaseSchema<boolean> {
  type: "boolean",
  indexed?: boolean
}

export interface DateOptions extends FieldOptions<string> {
  /** Include a time of day. Values are ISO 8601 strings either way. */
  time?: boolean,
  indexed?: boolean
}

export interface DateSchema extends BaseSchema<string> {
  type: "date",
  time?: boolean,
  indexed?: boolean
}

export type Primitive = string | number | boolean | null;

export interface LiteralSchema<V extends Primitive = Primitive> extends BaseSchema<V> {
  type: "literal",
  value: V
}

export interface EnumOptions<V extends string> extends FieldOptions<V> {
  /** Display labels per value. */
  labels?: Partial<Record<V, string>>,
  indexed?: boolean
}

export interface EnumSchema<V extends string = string> extends BaseSchema<V> {
  type: "enum",
  values: readonly V[],
  labels?: Partial<Record<V, string>>,
  indexed?: boolean
}

export interface OptionalSchema<S extends AnySchema = AnySchema>
  extends BaseSchema<Input<S> | undefined, Output<S> | undefined> {
  type: "optional",
  inner: S
}

export interface ArrayOptions<T> extends FieldOptions<T[]> {
  /** Fewest items. */
  min?: number,
  /** Most items. */
  max?: number,
  /**
   * No item twice in this list: the picker hides items already in it, and a duplicate is an issue. References
   * compare by document, files by asset, other items by value. See `vibe-cms docs references`.
   */
  unique?: boolean,
  /**
   * Lists of references only, as a top-level field: a document can be in this field on only one document of the
   * collection (a service in one category). Checked when publishing; `with` finds the one owner.
   * See `vibe-cms docs references`.
   */
  exclusive?: boolean
}

export interface ArraySchema<S extends AnySchema = AnySchema> extends BaseSchema<Array<Input<S>>, Array<Output<S>>> {
  type: "array",
  item: S,
  min?: number,
  max?: number,
  unique?: boolean,
  exclusive?: boolean
}

/** `{ exclusive: true }` when options set it, so reverse lookups (`with`) know they find one document. */
export type Exclusive<O> = O extends { readonly exclusive: true } ? { exclusive: true } : {};

export interface RecordOptions<T> extends FieldOptions<Record<string, T>> {}

/** Any keys, each holding `value`: `{ currency: "USD", decimals: 0 }`. No editor of its own; widgets use it. */
export interface RecordSchema<S extends AnySchema = AnySchema> extends BaseSchema<Record<string, Input<S>>, Record<string, Output<S>>> {
  type: "record",
  value: S
}

/** An object schema's fields: key → schema. */
export type Shape = Record<string, AnySchema>;

export interface ObjectSchema<S extends Shape = Shape> extends BaseSchema<ShapeInput<S>, ShapeOutput<S>> {
  type: "object",
  shape: S
}

/**
 * A block's Section ID field, added by `defineBlock({ anchor })`: optional to store, and returned by queries
 * with the block's default filled in, so `HasDefault` blocks always come back with one.
 */
export interface SectionIdSchema<HasDefault extends boolean = boolean>
  extends BaseSchema<string | undefined, HasDefault extends true ? string : string | undefined> {
  type: "optional",
  inner: TextSchema
}

export interface UnionSchema<S extends readonly AnySchema[] = readonly AnySchema[]>
  extends BaseSchema<Input<S[number]>, Output<S[number]>> {
  type: "union",
  options: S
}

/** A reference to another document. Targeted refs store the ID, untargeted ones `{ type, id }`. */
export type RefValue<To extends string | undefined> = To extends string ? string : { type: string, id: string };

export interface RefOptions extends FieldOptions<any> {
  /** Adds a database index, for references you filter by. */
  indexed?: boolean,
  /**
   * Only documents whose top-level fields have these values, in the same form as `when`: `{ state: ["FL"] }`,
   * `{ hasPage: true }`. The picker offers only those; a reference to any other is an issue, also when the
   * document changes later. Needs a target (`v.ref("type", …)`). See `vibe-cms docs references`.
   */
  where?: Condition
}

export interface RefSchema<To extends string | undefined = string | undefined> extends BaseSchema<RefValue<To>> {
  type: "ref",
  to?: To,
  indexed?: boolean,
  where?: Condition
}

/** A link field's target: a document of one of the field's collections. */
export interface LinkTarget<To extends string = string> {
  type: To,
  id: string
}

/**
 * What a link field stores: a document on this site (`to`, plus an optional `anchor`, a section ID without
 * the `#`), or with `external: true` a URL (`href`: `https://`, `mailto:`, `tel:` or a site path).
 */
export type LinkValue<To extends string = string, External extends boolean = boolean> =
  | { to: LinkTarget<To>, anchor?: string }
  | (true extends External ? { href: string } : never);

/**
 * A link as queries return it: `href` is the target's address, worked out from its collection's `url`, with
 * the anchor added. `null` when the document isn't published (or no longer exists) or has no address.
 */
export interface ResolvedLink<To extends string = string> {
  to?: LinkTarget<To>,
  anchor?: string,
  href: string | null
}

export interface LinkOptions<To extends string = string, External extends boolean = false> extends FieldOptions<any> {
  /** The collections it may point at. Defaults to every collection whose documents have an address (a `url`). */
  to?: readonly To[],
  /** Also allow URLs: `https://…`, `mailto:…`, `tel:…` (variables work: `tel:{{phone}}`) and site paths like `/search`. */
  external?: External,
  /**
   * Also read plain text stored before the field was a link (it used to be `v.text()`): a path that a document
   * lives at becomes a link to it, anything else a URL. Saving stores the link. See `vibe-cms docs links`.
   */
  fromText?: boolean
}

export interface LinkSchema<To extends string = string, External extends boolean = boolean>
  extends BaseSchema<LinkValue<To, External>, ResolvedLink<To>> {
  type: "link",
  to?: readonly To[],
  external?: boolean,
  fromText?: boolean
}

/** What's known about a file: image dimensions, plus whatever `media.analyze` plugins report. */
export interface AssetMeta {
  width?: number,
  height?: number,
  duration?: number,
  /** Location and camera details were removed on upload. */
  metadataRemoved?: boolean,
  /** An image's default focal point (0–1 from the top left), set in the media library. Uses can override it. */
  focal?: { x: number, y: number },
  [key: string]: unknown
}

/** An asset record merged into a query result. */
export interface ResolvedAsset {
  asset: string,
  url: string,
  mime: string,
  size: number,
  filename: string,
  width?: number,
  height?: number,
  duration?: number,
  meta: AssetMeta
}

export interface AssetOptions<F extends Shape = {}> extends FieldOptions<any> {
  /** Accepted MIME types, wildcards allowed (`image/*`). */
  accept?: string[],
  /** e.g. `"5MB"`, or bytes. */
  maxSize?: string | number,
  /** Default media library folder for uploads. Never part of the storage key. */
  folder?: string,
  /** Server-side check against extracted metadata. Return `true` or an error message. */
  validate?: (meta: AssetMeta & { mime: string, size: number }) => true | string | false,
  /** Per-usage data stored in the document, like alt text. */
  fields?: F
}

export interface AssetSchema<F extends Shape = Shape>
  extends BaseSchema<Simplify<{ asset: string } & ShapeInput<F>>, Simplify<ResolvedAsset & ShapeOutput<F>>> {
  type: "asset",
  accept?: string[],
  maxSize?: number,
  folder?: string,
  fields: F,
  validate?: AssetOptions["validate"]
}

/** A schema's stored type. `Infer` (from `vibe-cms`) also takes collections. */
export type Input<S> = S extends { readonly "~types"?: Types<infer I, any> } ? I : never;
/** A schema's query result type. `InferOutput` (from `vibe-cms`) also takes collections. */
export type Output<S> = S extends { readonly "~types"?: Types<any, infer O> } ? O : never;

export type Simplify<T> = { [K in keyof T]: T[K] } & {};

type OptionalKeys<S extends Shape> = { [K in keyof S]: S[K] extends OptionalSchema<any> | { when: Condition } ? K : never }[keyof S];
type RequiredKeys<S extends Shape> = Exclude<keyof S, OptionalKeys<S>>;
// An optional field whose query result is never missing (a Section ID with a default) is required in the output.
type OutputOptionalKeys<S extends Shape> = {
  [K in keyof S]: S[K] extends { when: Condition } ? K : S[K] extends OptionalSchema<any> ? (undefined extends Output<S[K]> ? K : never) : never
}[keyof S];
type OutputRequiredKeys<S extends Shape> = Exclude<keyof S, OutputOptionalKeys<S>>;

export type ShapeInput<S extends Shape> = Simplify<
  { [K in RequiredKeys<S>]: Input<S[K]> } & { [K in OptionalKeys<S>]?: Input<S[K]> }
>;

export type ShapeOutput<S extends Shape> = Simplify<
  { [K in OutputRequiredKeys<S>]: Output<S[K]> } & { [K in OutputOptionalKeys<S>]?: Output<S[K]> }
>;
