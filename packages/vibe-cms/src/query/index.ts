import { collectionInfo, columnInfo, type AnyConfig, type Collection, type CollectionMarker, type Column } from "../config.ts";
import type {
  ArraySchema,
  AssetSchema,
  DocumentData,
  Input,
  ObjectSchema,
  OptionalSchema,
  Output,
  RefSchema,
  Shape
} from "../schema/types.ts";

type Primitive = string | number | boolean | null;

/** Where-clause AST. Plain data, so it can be sent over HTTP as-is. */
export type Condition =
  | { op: "eq" | "ne" | "gt" | "gte" | "lt" | "lte" | "like" | "has", path: string[], value: Primitive }
  | { op: "in" | "nin", path: string[], values: Primitive[] }
  | { op: "null" | "notNull", path: string[] }
  | { op: "and" | "or", conditions: Condition[] }
  | { op: "not", condition: Condition }
  | { op: "search", value: string }
  /** Full-text match against the search index, best for editor search. Working copies (drafts) only. */
  | { op: "fulltext", value: string };

/** A sort key, from `asc()` / `desc()`. */
export interface Order {
  path: string[],
  dir: "asc" | "desc"
}

type ValueOf<C> = C extends Column<infer T> ? (T extends string ? T | Date : T) : never;

function path(col: Column): string[] {
  return columnInfo(col).path;
}

function scalar(value: unknown): Primitive {
  return value instanceof Date ? value.toISOString() : (value as Primitive);
}

/** Equal. Date columns take ISO strings or `Date`. See `vibe-cms docs queries`. */
export function eq<C extends Column>(col: C, value: ValueOf<C>): Condition {
  return { op: "eq", path: path(col), value: scalar(value) };
}

/** Not equal. */
export function ne<C extends Column>(col: C, value: ValueOf<C>): Condition {
  return { op: "ne", path: path(col), value: scalar(value) };
}

/** Greater than. */
export function gt<C extends Column>(col: C, value: ValueOf<C>): Condition {
  return { op: "gt", path: path(col), value: scalar(value) };
}

/** Greater than or equal. */
export function gte<C extends Column>(col: C, value: ValueOf<C>): Condition {
  return { op: "gte", path: path(col), value: scalar(value) };
}

/** Less than. */
export function lt<C extends Column>(col: C, value: ValueOf<C>): Condition {
  return { op: "lt", path: path(col), value: scalar(value) };
}

/** Less than or equal. */
export function lte<C extends Column>(col: C, value: ValueOf<C>): Condition {
  return { op: "lte", path: path(col), value: scalar(value) };
}

/** SQL `LIKE`, case-insensitive for ASCII. Use `%` as the wildcard. */
export function like(col: Column<string | undefined>, pattern: string): Condition {
  return { op: "like", path: path(col), value: pattern };
}

/** Equal to one of the values. */
export function inArray<C extends Column>(col: C, values: ReadonlyArray<ValueOf<C>>): Condition {
  return { op: "in", path: path(col), values: values.map(scalar) };
}

/** Equal to none of the values. */
export function notInArray<C extends Column>(col: C, values: ReadonlyArray<ValueOf<C>>): Condition {
  return { op: "nin", path: path(col), values: values.map(scalar) };
}

/** Array field contains a value: `has(post.tags, "news")`. */
export function has<T>(col: Column<T[] | undefined>, value: T): Condition {
  return { op: "has", path: path(col), value: scalar(value) };
}

/** The field is missing or null. */
export function isNull(col: Column): Condition {
  return { op: "null", path: path(col) };
}

/** The field has a value. */
export function isNotNull(col: Column): Condition {
  return { op: "notNull", path: path(col) };
}

/** All of the conditions. `undefined` and `false` are skipped, for optional filters. */
export function and(...conditions: Array<Condition | undefined | false>): Condition {
  return { op: "and", conditions: conditions.filter((c): c is Condition => Boolean(c)) };
}

/** Any of the conditions. `undefined` and `false` are skipped. */
export function or(...conditions: Array<Condition | undefined | false>): Condition {
  return { op: "or", conditions: conditions.filter((c): c is Condition => Boolean(c)) };
}

/** The condition doesn't hold. */
export function not(condition: Condition): Condition {
  return { op: "not", condition };
}

/** The text anywhere in the document's JSON (a `LIKE` over all of it, keys included). */
export function search(value: string): Condition {
  return { op: "search", value };
}

/** Ascending. */
export function asc(col: Column): Order {
  return { path: path(col), dir: "asc" };
}

/** Descending. */
export function desc(col: Column): Order {
  return { path: path(col), dir: "desc" };
}

/** Sorts by document metadata rather than a field. */
export const meta = {
  updatedAt: metaColumn("$updatedAt"),
  createdAt: metaColumn("$createdAt"),
  publishedAt: metaColumn("$publishedAt")
};

function metaColumn(name: string): Column<string> {
  const col = {};
  Object.defineProperty(col, "~column", { value: { path: [name], type: "date" }, enumerable: false });
  return col as Column<string>;
}

// --- Requests -------------------------------------------------------------

/** Options for one `with:` expansion. Reverse expansions use them all; forward ones only a nested `with`. */
export interface WithOptions {
  where?: Condition,
  orderBy?: Order[],
  limit?: number,
  with?: Record<string, true | WithOptions>
}

/** `with:` keys: reference fields, or `<type>s` for documents of that type pointing here. */
export type WithSpec = Record<string, true | WithOptions>;

/** Options for `findMany`, `findFirst` and (without `where`) `findById`. */
export interface FindOptions<W extends WithSpec = WithSpec, L extends string = string> {
  where?: Condition,
  /** Defaults to most recently updated first. */
  orderBy?: Order[],
  /** Defaults to 100, at most 1000. */
  limit?: number,
  offset?: number,
  /** One of the site's `locales`; falls back to the default locale per document. */
  locale?: L,
  with?: W
}

/** The site's locales, from `defineConfig({ locales })`. */
export type LocaleOf<Cfg> = Cfg extends { locales: ReadonlyArray<infer L extends string> } ? L : string;

/** A query's arguments as sent to the engine. */
export interface QueryArgs {
  where?: Condition,
  orderBy?: Order[],
  limit?: number,
  offset?: number,
  locale?: string,
  with?: WithSpec,
  id?: string,
  /** `linkFor`: the address to look up. */
  path?: string
}

/** A serializable query. Awaiting it runs it through the client that built it. */
export interface QueryRequest<T = unknown> extends PromiseLike<T> {
  readonly type: string,
  /** `urlOf` and `linkFor` are `cms.urlOf` and `cms.linkFor`; `linkFor`'s `type` is `*`. */
  readonly op: "findMany" | "findFirst" | "findById" | "count" | "urlOf" | "linkFor",
  readonly args: QueryArgs,
  readonly drafts?: boolean,
  readonly "~result"?: T
}

/** A query as JSON, the body of `POST /_vibe/api/query`. */
export type SerializedQuery = Pick<QueryRequest, "type" | "op" | "args" | "drafts">;

/** Runs serialized queries and returns their results in order: in-process or over HTTP. */
export type Executor = (queries: SerializedQuery[]) => Promise<unknown[]>;

/**
 * Every result's `$meta`. `status`: `draft` (never published), `published`, or `changed`
 * (published, and someone has unpublished changes). `locale` is the one returned, after fallback.
 * `pending`, on draft reads only: who has unpublished changes, most recent first.
 */
// A type alias (not an interface) so documents carrying it stay valid JSON objects.
export type DocumentMeta = {
  locale: string,
  createdAt: string,
  updatedAt: string,
  publishedAt: string | null,
  status: "draft" | "published" | "changed",
  pending?: Array<{ owner: string, name: string | null }>
};

type SchemasOf<Cfg> = Cfg extends { schemas: infer S } ? S : never;

type ShapeOf<C> = C extends CollectionMarker<any, infer S> ? (S extends ObjectSchema<infer Sh> ? Sh : never) : never;

/** A query result for a collection: its output fields plus `id` and `$meta`. */
export type Doc<C> = (C extends CollectionMarker<any, infer S> ? Output<S> : never) & {
  id: string,
  $meta: DocumentMeta
};

type Unwrap<S> = S extends OptionalSchema<infer I> ? I : S;
type Optionality<S> = S extends OptionalSchema<any> ? undefined : never;

type TargetDoc<Cfg, To, Spec> = To extends keyof SchemasOf<Cfg>
  ? Result<Cfg, SchemasOf<Cfg>[To], Spec extends { with: infer W } ? W : {}>
  : Doc<CollectionMarker> & DocumentData;

type ExpandField<Cfg, S, Spec> = Unwrap<S> extends RefSchema<infer To>
  ? TargetDoc<Cfg, To, Spec> | null | Optionality<S>
  : Unwrap<S> extends ArraySchema<infer I>
    ? I extends RefSchema<infer To> ? Array<TargetDoc<Cfg, To, Spec>> | Optionality<S> : never
    : never;

type ReverseTarget<Cfg, K> = K extends keyof SchemasOf<Cfg>
  ? K
  : K extends `${infer Base}s` ? Base extends keyof SchemasOf<Cfg> ? Base : never : never;

type NameOf<C> = C extends CollectionMarker<infer N, any> ? N : never;

/** The field types of a collection that point at `To`: what a reverse `with` follows. */
type RefsTo<Sh, To> = {
  [K in keyof Sh]: Unwrap<Sh[K]> extends RefSchema<infer T> ? (To extends T ? Unwrap<Sh[K]> : never)
    : Unwrap<Sh[K]> extends ArraySchema<infer I> ? (I extends RefSchema<infer T> ? (To extends T ? Unwrap<Sh[K]> : never) : never)
      : never
}[keyof Sh];

/** Whether `Source` points at `To` only through `exclusive` lists, so `with: { source: true }` finds one document. */
type OwnedBy<Cfg, Source extends keyof SchemasOf<Cfg>, To> = [RefsTo<ShapeOf<SchemasOf<Cfg>[Source]>, To>] extends [never]
  ? false
  : [RefsTo<ShapeOf<SchemasOf<Cfg>[Source]>, To>] extends [{ exclusive: true }] ? true : false;

type ReverseResult<Cfg, K, Spec> = Result<Cfg, SchemasOf<Cfg>[ReverseTarget<Cfg, K>], Spec extends { with: infer N } ? N : {}>;

type Expansions<Cfg, C, W> = {
  [K in keyof W]: K extends keyof ShapeOf<C>
    ? ExpandField<Cfg, ShapeOf<C>[K], W[K]>
    : K extends keyof SchemasOf<Cfg>
      ? OwnedBy<Cfg, K, NameOf<C>> extends true ? ReverseResult<Cfg, K, W[K]> | null : Array<ReverseResult<Cfg, K, W[K]>>
      : Array<ReverseResult<Cfg, K, W[K]>>
};

/** A query result with `with:` expansions applied. */
export type Result<Cfg, C, W = {}> = {} extends W
  ? Doc<C>
  : Omit<Doc<C>, keyof W> & Expansions<Cfg, C, W>;

/** Keys a `with:` may name: forward refs, or a collection whose refs point back here. */
type RefKeys<Sh> = { [K in keyof Sh]: Unwrap<Sh[K]> extends RefSchema<any> | ArraySchema<RefSchema<any>> ? K : never }[keyof Sh];
export type WithFor<Cfg, C> = { [K in RefKeys<ShapeOf<C>>]?: true | WithOptions } & {
  [K in keyof SchemasOf<Cfg> as `${K & string}s`]?: true | WithOptions
} & {
  // The one document whose `exclusive` list has this one: `with: { serviceCategory: true }`.
  [K in keyof SchemasOf<Cfg> as OwnedBy<Cfg, K, NameOf<C>> extends true ? K : never]?: true | WithOptions
};

/** `cms.query(collection)`. Each method returns a lazy request: it runs when awaited, or in `cms.batch`. */
export interface QueryBuilder<Cfg, C> {
  findMany<const W extends WithFor<Cfg, C> = {}>(options?: FindOptions<W & WithSpec, LocaleOf<Cfg>>): QueryRequest<Array<Result<Cfg, C, W>>>,
  findFirst<const W extends WithFor<Cfg, C> = {}>(options?: FindOptions<W & WithSpec, LocaleOf<Cfg>>): QueryRequest<Result<Cfg, C, W> | null>,
  findById<const W extends WithFor<Cfg, C> = {}>(id: string, options?: Omit<FindOptions<W & WithSpec, LocaleOf<Cfg>>, "where">): QueryRequest<Result<Cfg, C, W> | null>,
  count(options?: Pick<FindOptions<WithSpec, LocaleOf<Cfg>>, "where" | "locale">): QueryRequest<number>
}

export interface QueryOptions {
  /** Read working copies instead of published content. Requires an authorized client. */
  drafts?: boolean
}

/** A query builder over any executor. Use a client's `query()` instead. */
export function createQueryBuilder<Cfg, C extends CollectionMarker>(
  collection: C,
  execute: Executor,
  options: QueryOptions = {}
): QueryBuilder<Cfg, C> {
  const { name } = collectionInfo(collection);
  function request<T>(op: QueryRequest["op"], args: QueryArgs): QueryRequest<T> {
    const query = { type: name, op, args, ...(options.drafts ? { drafts: true } : {}) };
    let promise: Promise<T> | undefined;
    return {
      ...query,
      // Lazy thenable: queries run when awaited, or are batched without running.
      // oxlint-disable-next-line unicorn/no-thenable
      then(resolve, reject) {
        promise ??= execute([query]).then(results => results[0] as T);
        return promise.then(resolve, reject);
      }
    };
  }
  return {
    findMany: opts => request("findMany", opts ?? {}),
    findFirst: opts => request("findFirst", opts ?? {}),
    findById: (id, opts) => request("findById", { ...opts, id }),
    count: opts => request("count", opts ?? {})
  };
}

/** Options for `cms.urlOf` and `cms.linkFor`. */
export interface LinkLookupOptions<L extends string = string> {
  /** One of the site's `locales`; falls back to the default locale per document. */
  locale?: L,
  /** Use working copies instead of live ones. Requires an authorized client. */
  drafts?: boolean
}

/** A link field's value for a document, as `cms.linkFor` finds it. */
export interface DocumentLink {
  to: { type: string, id: string },
  anchor?: string
}

/**
 * Typed content reads: `vibe.client(env)` in the Worker, `ctx.cms` in plugins, `createClient({ url })`
 * over HTTP. Read-only; writes go through actions. See `vibe-cms docs queries`.
 */
export interface QueryClient<Cfg> {
  query<C extends Collection>(collection: C, options?: QueryOptions): QueryBuilder<Cfg, C>,
  /** Runs several queries in one round trip. */
  batch<const Q extends readonly QueryRequest[]>(queries: Q): Promise<{ [K in keyof Q]: Awaited<Q[K]> }>,
  /**
   * Where a document lives on the site, from its collection's `url`: `/services/packing`. Null when it isn't
   * published (or with `drafts`, doesn't exist), or its collection gives no address. See `vibe-cms docs links`.
   */
  urlOf(ref: { type: SchemaName<Cfg>, id: string }, options?: LinkLookupOptions<LocaleOf<Cfg>>): QueryRequest<string | null>,
  /**
   * The document at an address on the site, as a link field's value: `cms.linkFor("/services/packing#pricing")` →
   * `{ to: { type: "service", id }, anchor: "pricing" }`. For seed scripts and imports. Null when no document lives
   * there (store `{ href: path }` instead, or fix the path). See `vibe-cms docs links`.
   */
  linkFor(path: string, options?: LinkLookupOptions<LocaleOf<Cfg>>): QueryRequest<DocumentLink | null>
}

type SchemaName<Cfg> = [keyof SchemasOf<Cfg>] extends [never] ? string : keyof SchemasOf<Cfg> & string;

/** A lazy request for one of the client's own operations (`urlOf`, `linkFor`). */
function lookup<T>(execute: Executor, type: string, op: "urlOf" | "linkFor", args: QueryArgs, drafts?: boolean): QueryRequest<T> {
  const query = { type, op, args, ...(drafts ? { drafts: true } : {}) };
  let promise: Promise<T> | undefined;
  return {
    ...query,
    // oxlint-disable-next-line unicorn/no-thenable
    then(resolve, reject) {
      promise ??= execute([query]).then(results => results[0] as T);
      return promise.then(resolve, reject);
    }
  };
}

/** A query client over any executor, e.g. your own transport. */
export function createQueryClient<Cfg extends AnyConfig>(execute: Executor): QueryClient<Cfg> {
  return {
    query: (collection, options) => createQueryBuilder(collection, execute, options),
    batch: async queries => (await execute(queries.map(serializeQuery))) as never,
    urlOf: (ref, options = {}) => lookup(execute, ref.type, "urlOf", { id: ref.id, ...(options.locale ? { locale: options.locale } : {}) }, options.drafts),
    linkFor: (path, options = {}) => lookup(execute, "*", "linkFor", { path, ...(options.locale ? { locale: options.locale } : {}) }, options.drafts)
  };
}

/** A request's JSON form, without its `then`. */
export function serializeQuery(query: QueryRequest | SerializedQuery): SerializedQuery {
  return { type: query.type, op: query.op, args: query.args, ...(query.drafts ? { drafts: true } : {}) };
}

export type { Input, Output, Shape, AssetSchema };
