import type { PluginDescriptor, PluginPermission } from "./descriptor.ts";
import { setBreakpoints } from "./media/widths.ts";
import { conditionErrors } from "./schema/conditions.ts";
import { listRuleErrors } from "./schema/lists.ts";
import type {
  AnySchema,
  ArraySchema,
  AssetSchema,
  Input,
  LinkSchema,
  ObjectSchema,
  OptionalSchema,
  RefSchema,
  Shape,
  TextSchema,
  UnionSchema
} from "./schema/types.ts";
import type { IconName } from "./icons.ts";
import type { StandardProps } from "./schema/standard.ts";
import { checkVariableNames, VARIABLES_TYPE, variablesSchema } from "./variables/schema.ts";

/** What a role may do with a content type or the media library. Any of them also allows `read`. */
export type Action = "read" | "write" | "publish" | "delete";

/**
 * One role's rules, as the site stores them and the editor's Roles page edits them. A user may do anything any
 * of their roles allows.
 * See `vibe-cms docs permissions`.
 */
export interface RoleRules {
  /** Everything, everywhere. */
  all?: boolean,
  /**
   * `false` turns publishing (and scheduling) off for every type. Without it, a type is published only
   * when its rule lists `publish`.
   */
  publish?: false,
  /** Write (translate) every readable type, only in these locales. Also limits the role's other writes to them. */
  write?: { locales: string[] },
  /** Media library access. Without it: read, upload if the role writes any type, never delete. */
  media?: Action[],
  /** Editing the site's name, accent color and icon. */
  siteSettings?: boolean,
  /**
   * Creating, editing, deleting and giving out roles, but only roles that stay within what this
   * person's own roles allow. Never `all`, never owners.
   */
  manageRoles?: boolean,
  /**
   * `"take"`: taking snapshots, which reads every document, draft and file. `true`: taking and restoring
   * them; a restore replaces everything.
   */
  backups?: boolean | "take",
  /** Seeing everyone's activity (the Activity page, `activity.list`). Everyone sees their own. */
  viewActivity?: boolean,
  /** Managing the site's redirects (the Redirects page, `redirects.*`). */
  manageRedirects?: boolean,
  /**
   * Setting site-wide variables' values (the Variables page, `variables.set`), and publishing them unless
   * `publish: false`. Without it, a role that can read any content type can still see them.
   */
  variables?: boolean,
  /** Changing how long deleted documents and files stay restorable (the Trash page). */
  manageTrash?: boolean,
  /** Changing how long the activity log is kept (the Activity page). */
  manageActivity?: boolean,
  /**
   * Turning scheduled backups on or off for the site (the Site page): whether its hub may take snapshots
   * and restore them as itself, with no one signed in. Gives standing access to every draft and file.
   */
  manageScheduledBackups?: boolean,
  /**
   * Permissions plugins add, by plugin and then permission: `{ stripe: { manageKeys: true, keys: "view" } }`.
   * `true` for a yes or no permission, the level's value for one with levels. Not implied by anything but `all`.
   */
  plugins?: PluginGrants,
  /** Per content type, or `"*"` for every type without its own rule (a type's rule replaces `"*"`). `delete` is never implied. */
  [type: string]: Action[] | boolean | "take" | { locales: string[] } | PluginGrants | undefined
}

/** What a role gives of plugins' permissions: plugin name → permission → `true` or a level. */
export type PluginGrants = Record<string, Record<string, true | string>>;

/** Who may do what on a deployed site. Development sessions have every permission. */
type TextKeys<S> = S extends ObjectSchema<infer Sh>
  ? { [K in keyof Sh & string]: Unwrap<Sh[K]> extends TextSchema ? K : never }[keyof Sh & string]
  : string;

/** How a content type appears in the editor. Nothing here changes what's stored. See `vibe-cms docs config`. */
export interface CollectionSettings<S = ObjectSchema<any>> {
  /** Text field used as the document title in lists. Defaults to the first text field. */
  title?: TextKeys<S>,
  /** Shown in the editor navigation. Defaults to the content type's name. */
  label?: string,
  /** Only one document of this type, e.g. homepage content. The editor opens it directly; read it with `findFirst()`. */
  singleton?: boolean,
  /**
   * Editors drag the collection's documents into order in the editor, and that order is the default
   * order of `findMany` (`orderBy: [asc(collection.$order)]`). New documents go to the end. Reordering is
   * live at once and leaves nothing to publish. See `vibe-cms docs config`.
   */
  ordered?: boolean,
  /** Icon in the editor navigation. */
  icon?: IconName,
  /**
   * The document's URL on the site, where the editor's draft preview opens it.
   * `{field}` placeholders are filled from the document; `{id}` and `{locale}` also work.
   */
  preview?: string,
  /**
   * Where the document lives on the site, for redirects: a function of the document, or a template like
   * `preview`'s. Defaults to `preview` when that is a path on the site, and for `pageSchema()` collections
   * to their `path` field. Without a URL, renaming a document's slug offers no redirect.
   * Return null for a document with no page. See `vibe-cms docs redirects`.
   */
  url?: string | ((doc: Record<string, any>, context: { id: string, locale: string }) => string | null | undefined)
}

/** A content type as `defineConfig` takes it: its schema, with its editor settings beside it. */
export interface CollectionInput<S extends ObjectSchema<any> = ObjectSchema<any>> extends CollectionSettings<S> {
  /** The stored shape: `v.object({…})`. */
  schema: S
}

/** What `pageSchema()` adds to the schema it returns: the mark that makes a collection the site's pages. Not a field, never serialized. */
export interface PageSchemaBrand {
  readonly "~page": true
}

/** The mark itself, kept off the schema's own keys so it isn't serialized, hashed or spread into fields. */
const PAGE_MARK = Symbol.for("vibe-cms.pageSchema");

/** Marks a schema as a page schema. Used by `pageSchema()`. */
export function markPageSchema<S extends ObjectSchema<any>>(schema: S): S & PageSchemaBrand {
  Object.defineProperty(schema, PAGE_MARK, { value: true, enumerable: false });
  return schema as S & PageSchemaBrand;
}

/** Whether a schema came from `pageSchema()`. */
export function isPageSchema(schema: unknown): boolean {
  return typeof schema === "object" && schema !== null && (schema as Record<symbol, unknown>)[PAGE_MARK] === true;
}

/** What `defineConfig` takes. See `vibe-cms docs config`. */
export interface ConfigInput {
  /** Content types: name → schema and editor settings. `config.schemas.<name>` is then the collection you query. */
  collections: Record<string, CollectionInput<any>>,
  /** Plugin descriptors, e.g. `[SearchPlugin({ … })]`. See `vibe-cms docs plugins`. */
  plugins?: ReadonlyArray<PluginDescriptor<any, any, any>>,
  /** Locales documents can be translated into. Defaults to `[defaultLocale]`. See `vibe-cms docs localization`. */
  locales?: readonly string[],
  /** The locale reads fall back to. Defaults to the first of `locales`, else `"en"`. */
  defaultLocale?: string,
  /** URL prefix for everything the CMS serves. Defaults to `/_vibe`. */
  prefix?: string,
  /**
   * Site-wide variables: typed values declared once, set on the editor's Variables page, and used in any
   * text (`{{phone}}`), rich text, or bound to a whole field of a matching type. Changing a value changes
   * every use, with nothing to re-publish. Names are letters, digits and `_`; `global` is reserved for
   * the built-ins. See `vibe-cms docs variables`.
   */
  variables?: Shape,
  /** Defaults for variable formatters. */
  formatting?: {
    /** ISO currency code for `currency` when a use doesn't name one. Defaults to `USD`. */
    currency?: string,
    /** IANA time zone for `date` and `time` when a use doesn't name one, e.g. `Europe/Paris`. Defaults to UTC. */
    timeZone?: string
  },
  /** Media settings. See `vibe-cms docs media`. */
  media?: {
    /**
     * Breakpoint names for `img()`'s `sizes`, in pixels. Defaults to Tailwind's: `sm` 640, `md` 768,
     * `lg` 1024, `xl` 1280, `2xl` 1536.
     */
    breakpoints?: Record<string, number>
  }
}

/** A column's path into the document and its field type. */
export interface ColumnInfo {
  path: string[],
  type: string
}

/** A field of a collection, for `where` and `orderBy`: `config.schemas.post.slug`. */
export interface Column<T = unknown> {
  readonly "~column": ColumnInfo,
  readonly "~type"?: T
}

/** What makes a value a collection: its name and schema, and Standard Schema for its stored shape. */
export interface CollectionMarker<N extends string = string, S extends ObjectSchema<any> = ObjectSchema<any>> {
  readonly "~collection": { name: N, schema: S },
  /** The content type's stored shape as Standard Schema and Standard JSON Schema. */
  readonly "~standard": StandardProps<Input<S>>
}

type Unwrap<S> = S extends OptionalSchema<infer I> ? I : S;

type ColumnFor<S> = Column<Input<Unwrap<S>>> & (Unwrap<S> extends ObjectSchema<infer Sh> ? Columns<Sh> : {});

/** A column per field, nested for objects. */
export type Columns<Sh extends Shape> = { readonly [K in keyof Sh]: ColumnFor<Sh[K]> };

/** A content type as it appears on `config.schemas`: pass it to `cms.query()`, and use its fields as columns. */
export type Collection<N extends string = string, S extends ObjectSchema<any> = ObjectSchema<any>> =
  CollectionMarker<N, S> & Columns<S["shape"]> & {
    readonly id: Column<string>,
    /** The document's place in an `ordered: true` collection, for `orderBy: [asc(collection.$order)]`. */
    readonly $order: Column<string>
  };

/** `config.schemas`: a collection per content type. */
export type Collections<C extends ConfigInput> = {
  readonly [K in keyof C["collections"] & string]: Collection<K, C["collections"][K]["schema"]>
};

/**
 * What `defineConfig` returns: `schemas` holds the collections you query, `collections` the editor settings.
 * Pass `typeof config` to typed APIs.
 */
export type Config<C extends ConfigInput = ConfigInput> = Omit<C, "collections"> & PagesOf<C> & {
  readonly schemas: Collections<C>,
  readonly collections: { readonly [K in keyof C["collections"]]: Omit<C["collections"][K], "schema"> },
  readonly "~config": true
};

/** The collections whose schema comes from `pageSchema()`. */
type PageTypes<C extends ConfigInput> = { [K in Types<C>]: C["collections"][K]["schema"] extends PageSchemaBrand ? K : never }[Types<C>];

/** `config.pages`: the pages collection, typed with the site's blocks. Absent without `pageSchema()`. */
type PagesOf<C extends ConfigInput> = string extends Types<C> ? { readonly pages?: Collection } : PagesFrom<C, PageTypes<C>>;
type PagesFrom<C extends ConfigInput, P extends string> = [P] extends [never] ? {} : { readonly pages: Collection<P, C["collections"][P]["schema"]> };

/** Any site's config, for code written for every site. */
export type AnyConfig = Config<ConfigInput>;

// --- Checks that tie the config's strings to its own schemas ----------------------

type Types<C extends ConfigInput> = keyof C["collections"] & string;
type Locales<C> = C extends { locales: ReadonlyArray<infer L extends string> } ? L : string;

/** Every content type a `v.ref("...")` or `v.link({ to })` anywhere in a schema points at. */
type RefTargets<S> =
  S extends RefSchema<infer To> ? (To extends string ? To : never)
    : S extends LinkSchema<infer To, any> ? (string extends To ? never : To)
      : S extends OptionalSchema<infer I> ? RefTargets<I>
        : S extends ArraySchema<infer I> ? RefTargets<I>
          : S extends UnionSchema<infer O> ? RefTargets<O[number]>
            : S extends AssetSchema<infer F> ? { [K in keyof F]: RefTargets<F[K]> }[keyof F]
              : S extends ObjectSchema<infer Sh> ? { [K in keyof Sh]: RefTargets<Sh[K]> }[keyof Sh]
                : never;

type UnknownRefTargets<C extends ConfigInput> = Exclude<{ [K in Types<C>]: RefTargets<C["collections"][K]["schema"]> }[Types<C>], Types<C>>;

type Placeholders<T> = T extends `${string}{${infer K}}${infer Rest}` ? K | Placeholders<Rest> : never;
type FieldKeys<S> = S extends ObjectSchema<infer Sh> ? keyof Sh & string : string;

/** `"/posts/{slug}"` stays as is; `"/posts/{slugg}"` becomes an error message naming the unknown field. */
type CheckPreview<T, S> = [Exclude<Placeholders<T>, FieldKeys<S> | "id" | "locale">] extends [never]
  ? T
  : `Unknown field in preview: {${Exclude<Placeholders<T>, FieldKeys<S> | "id" | "locale"> & string}}`;

type OnlyOnePage = "Only one collection can use pageSchema(). Merge the page collections, or give the others their own schema and a url.";

type CollectionChecks<C extends ConfigInput> = {
  [K in Types<C>]: CollectionSettings<C["collections"][K]["schema"]> & {
    preview?: CheckPreview<C["collections"][K]["preview"], C["collections"][K]["schema"]>
  } & (K extends PageTypes<C> ? ([PageTypes<C>] extends [K] ? {} : { schema: OnlyOnePage }) : {})
};

type ConfigChecks<C extends ConfigInput> = {
  collections?: CollectionChecks<C>,
  defaultLocale?: Locales<C>
} & ([UnknownRefTargets<C>] extends [never] ? {} : {
  "~error": `v.ref("${UnknownRefTargets<C> & string}") or v.link({ to: ["${UnknownRefTargets<C> & string}"] }) points at a content type that isn't in collections`
});

/**
 * Defines the site: content types (each a schema with its editor settings), plugins and locales.
 * The default export of `vibe-cms.config.ts`, imported by the Worker and the editor, so
 * keep it to schemas and descriptors. Strings that name a collection's fields (`title`,
 * `preview` placeholders), `v.ref()` targets and locales are checked at the type level.
 * See `vibe-cms docs config`.
 */
export function defineConfig<const C extends ConfigInput>(input: C & ConfigChecks<C>): Config<C> {
  const schemas: Record<string, Collection> = {};
  const collections: Record<string, Omit<CollectionInput, "schema">> = {};
  for(const [name, { schema, ...settings }] of Object.entries(input.collections)) {
    if(!/^[a-zA-Z][\w-]*$/.test(name)) throw new Error(`vibe-cms: invalid content type name "${name}"`);
    if(!schema) throw new Error(`vibe-cms: content type "${name}" has no schema`);
    schemas[name] = createCollection(name, schema);
    collections[name] = settings;
  }
  if(input.variables && Object.keys(input.variables).length) {
    checkVariableNames(input.variables);
    // Stored as a singleton of a reserved type, so drafts, review, versions, schedules, locales and backups work as for any document.
    schemas[VARIABLES_TYPE] = createCollection(VARIABLES_TYPE, variablesSchema(input.variables));
    collections[VARIABLES_TYPE] = { label: "Variables", singleton: true, icon: "braces" };
  }
  const conditionProblems = Object.entries(input.collections).flatMap(([name, { schema }]) => conditionErrors(schema, `content type "${name}"`));
  if(conditionProblems.length) throw new Error(`vibe-cms: ${conditionProblems.join("; ")}. See \`vibe-cms docs schemas\` (Conditional fields).`);
  const listProblems = listRuleErrors(input.collections);
  if(listProblems.length) throw new Error(`vibe-cms: ${listProblems.join("; ")}. See \`vibe-cms docs references\` (Rules for lists).`);
  const pageTypes = Object.keys(input.collections).filter(name => isPageSchema(input.collections[name]!.schema));
  if(pageTypes.length > 1) {
    throw new Error(`vibe-cms: a site has at most one pages collection, but ${pageTypes.map(name => `"${name}"`).join(" and ")} all use pageSchema(). Merge them, or give the extra ones their own schema and a \`url\`.`);
  }
  // The editor lists collections in this order, and the pages come first.
  const first = pageTypes[0];
  const ordered = first ? [first, ...Object.keys(schemas).filter(name => name !== first)] : Object.keys(schemas);
  warnAboutPathFields(input.collections);
  warnAboutLinkTargets(input.collections, first);
  const locales = input.locales?.length ? input.locales : [input.defaultLocale ?? "en"];
  setBreakpoints(input.media?.breakpoints);
  return {
    ...input,
    locales,
    defaultLocale: input.defaultLocale ?? locales[0],
    collections: Object.fromEntries(ordered.map(name => [name, collections[name]])),
    schemas: Object.fromEntries(ordered.map(name => [name, schemas[name]])),
    ...(first ? { pages: schemas[first] } : {}),
    "~config": true
  } as unknown as Config<C>;
}

/**
 * A `path` text field of `format: "path"` used to make its collection pages. Now only `pageSchema()` does, so
 * one without it silently loses automatic redirects and search-engine hiding unless it has a `url`.
 */
function warnAboutPathFields(collections: Record<string, CollectionInput<any>>) {
  for(const [name, { schema, url, preview }] of Object.entries(collections)) {
    if(isPageSchema(schema) || url || preview?.startsWith("/")) continue;
    const field = schema.shape.path as AnySchema | undefined;
    const inner = field?.type === "optional" ? (field as OptionalSchema).inner : field;
    if(inner?.type === "text" && (inner as TextSchema).format === "path") {
      console.warn(`vibe-cms: "${name}" has a path field but doesn't use pageSchema(), so it isn't treated as pages and gets no automatic redirects or search-engine hiding. Use pageSchema(), or set \`url\` on the collection.`);
    }
  }
}

/** Whether a collection's documents have an address on the site: a `url`, a `preview` path, or `pageSchema()`'s `path`. */
function settingsHaveUrl(settings: Pick<CollectionSettings, "url" | "preview"> | undefined, isPages: boolean): boolean {
  return Boolean(settings?.url || settings?.preview?.startsWith("/") || isPages);
}

/** A link field pointing at a collection whose documents have no address would never get an `href`. */
function warnAboutLinkTargets(collections: Record<string, CollectionInput<any>>, pages: string | undefined) {
  const targets = new Set<string>();
  function visit(schema: AnySchema | undefined) {
    if(!schema) return;
    switch(schema.type) {
      case "link": for(const type of (schema as LinkSchema).to ?? []) targets.add(type); return;
      case "optional": return visit((schema as OptionalSchema).inner);
      case "array": return visit((schema as ArraySchema).item);
      case "union": return (schema as UnionSchema).options.forEach(visit);
      case "object": return Object.values((schema as ObjectSchema).shape).forEach(visit);
      case "asset": return Object.values((schema as AssetSchema).fields).forEach(visit);
      case "record": return visit((schema as { value?: AnySchema }).value);
    }
  }
  for(const { schema } of Object.values(collections)) visit(schema);
  for(const type of targets) {
    const settings = collections[type];
    if(settings && !settingsHaveUrl(settings, type === pages)) {
      console.warn(`vibe-cms: a link field can point at "${type}", but "${type}" documents have no address, so links to them never get an href. Give the collection a \`url\` (vibe-cms docs links).`);
    }
  }
}

/**
 * The content types whose documents have an address on the site, worked out from their collection's `url` (or
 * `preview` path, or `pageSchema()`'s `path`): what a link field without `to` may point at.
 */
export function linkableTypes(config: Pick<AnyConfig, "schemas" | "collections">): string[] {
  const pages = pagesType(config);
  return Object.keys(config.schemas).filter(type => type !== VARIABLES_TYPE && settingsHaveUrl(config.collections?.[type], type === pages));
}

function createCollection(name: string, schema: ObjectSchema): Collection {
  const collection = {
    ...createColumns(schema.shape, []),
    id: column(["id"], "text")
  } as Record<string, unknown>;
  Object.defineProperty(collection, "~collection", { value: { name, schema }, enumerable: false });
  // Not enumerable, so it isn't taken for a field.
  Object.defineProperty(collection, "$order", { value: column(["$order"], "text"), enumerable: false });
  const standard = schema["~standard"];
  Object.defineProperty(collection, "~standard", {
    value: {
      ...standard,
      jsonSchema: {
        input: options => ({ title: name, ...standard.jsonSchema.input(options) }),
        output: options => ({ title: name, ...standard.jsonSchema.output(options) })
      }
    } satisfies StandardProps,
    enumerable: false
  });
  return collection as unknown as Collection;
}

function createColumns(shape: Shape, path: string[]): Record<string, Column> {
  const out: Record<string, Column> = {};
  for(const [key, field] of Object.entries(shape)) {
    const inner: AnySchema = field.type === "optional" ? (field as OptionalSchema).inner : field;
    const col = column([...path, key], inner.type);
    if(inner.type === "object") Object.assign(col, createColumns((inner as ObjectSchema).shape, [...path, key]));
    out[key] = col;
  }
  return out;
}

function column(path: string[], type: string): Column {
  const col = {};
  Object.defineProperty(col, "~column", { value: { path, type }, enumerable: false });
  return col as Column;
}

/** Whether a value is a collection from `config.schemas`. */
export function isCollection(value: unknown): value is Collection {
  return typeof value === "object" && value !== null && "~collection" in value;
}

/** A collection's content type name and schema. */
export function collectionInfo(collection: CollectionMarker): { name: string, schema: ObjectSchema } {
  return collection["~collection"];
}

/** A column's path and type. Throws for anything that isn't a column. */
export function columnInfo(col: Column): ColumnInfo {
  const info = (col as { "~column"?: ColumnInfo })["~column"];
  if(!info) throw new Error("vibe-cms: expected a field from config.schemas, e.g. `post.slug`");
  return info;
}

/** A content type's schema by name. Throws a 404 `HttpError` for unknown types. */
export function getSchema(config: AnyConfig, type: string): ObjectSchema {
  const collection = (config.schemas as Record<string, Collection | undefined>)[type];
  if(!collection) throw new HttpError(404, `Unknown content type "${type}"`);
  return collection["~collection"].schema;
}

/** The name of the site's pages collection (the one using `pageSchema()`), or undefined when it has none. */
export function pagesType(config: Pick<AnyConfig, "schemas">): string | undefined {
  return Object.entries(config.schemas as Record<string, Collection>).find(([, collection]) => isPageSchema(collection["~collection"].schema))?.[0];
}

/** The site's content type names, the reserved variables type included. */
export function collectionNames(config: AnyConfig): string[] {
  return Object.keys(config.schemas);
}

/** The content types editors see as such: every one but the reserved type holding the site's variables. */
export function contentTypes(config: Pick<AnyConfig, "schemas">): string[] {
  return Object.keys(config.schemas).filter(type => type !== VARIABLES_TYPE);
}

/** An error with an HTTP status, thrown inside the engine and turned into a tagged action error at its boundary. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown
  ) {
    super(message);
  }
}

/** The schema tree as plain data: what the admin receives and what gets hashed for `schema_hash`. */
export function serializeConfig(config: AnyConfig) {
  const schemas: Record<string, ObjectSchema> = {};
  for(const [name, collection] of Object.entries(config.schemas as Record<string, Collection>)) {
    schemas[name] = collection["~collection"].schema;
  }
  return JSON.parse(JSON.stringify({
    locales: config.locales,
    defaultLocale: config.defaultLocale,
    ...(pagesType(config) ? { pages: pagesType(config) } : {}),
    linkable: linkableTypes(config),
    collections: config.collections ?? {},
    schemas,
    plugins: (config.plugins ?? []).map(p => ({ name: p.name, ...(p.permissions ? { permissions: p.permissions } : {}) }))
  })) as SerializedConfig;
}

/** The config as JSON, as the editor receives it. */
export interface SerializedConfig {
  locales: string[],
  defaultLocale: string,
  /** The content type that holds the site's pages, if it has one. */
  pages?: string,
  /** The content types whose documents have an address on the site, which link fields can point at. */
  linkable: string[],
  collections: Record<string, CollectionSettings>,
  schemas: Record<string, ObjectSchema>,
  plugins: Array<{ name: string, permissions?: Record<string, PluginPermission> }>
}
