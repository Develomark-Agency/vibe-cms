import type { Collection, Column } from "../index.ts";
import type { LocaleOf, QueryClient } from "../query/index.ts";
import { eq } from "../query/index.ts";
import v from "../schema/index.ts";
import type { FieldOptions, LiteralSchema, ObjectSchema, OptionalSchema, Output, SectionIdSchema, Shape, TextSchema } from "../schema/types.ts";
import { formats } from "../schema/validate/index.ts";
import { SECTION_FIELD } from "../sections.ts";

type Icon = FieldOptions<unknown>["icon"];

/** A block's stored shape: its fields plus `type`, which tells kinds of block apart, and `_key`, which tells blocks apart. */
export type BlockSchema<T extends string = string, F extends Shape = Shape> = ObjectSchema<{ type: LiteralSchema<T>, _key: OptionalSchema<TextSchema> } & F>;

/**
 * What a block is: its type, how it's labelled in the editor and which inputs
 * it has. How it renders lives with your site's components (see the html,
 * react and astro adapters), so the CMS config never imports UI code.
 */
export interface BlockDefinition<T extends string = string, F extends Shape = Shape> {
  readonly type: T,
  readonly label: string,
  readonly schema: BlockSchema<T, F>
}

/** The Section ID field `anchor` adds: returned with the default filled in when there is one. */
export type AnchorShape<A> = A extends string ? { anchor: SectionIdSchema<true> } : A extends true ? { anchor: SectionIdSchema<false> } : {};

/** A block's Section ID field: optional, a slug, with the default as its placeholder. */
function sectionIdField(anchor: string | true): SectionIdSchema {
  const field = v.text({
    format: "slug",
    max: 60,
    variables: false,
    label: "Section ID",
    description: typeof anchor === "string"
      ? `Links jump here with #ID after the page's address. Leave empty to use “${anchor}”.`
      : "Links jump here with #ID after the page's address. Leave empty if nothing links here."
  });
  field.section = anchor;
  return v.optional(field) as unknown as SectionIdSchema;
}

export function defineBlock<const T extends string, const F extends Shape, const A extends string | true | undefined = undefined>(definition: {
  /** Stored with each block, so keep it stable: `pricing`, `team-grid`. */
  type: T,
  label: string,
  description?: string,
  icon?: Icon,
  /**
   * Gives the block a Section ID, so links can jump to it (`/services/packing#estimate`): the ID it gets
   * when editors leave its Section ID field empty, or `true` for an ID with no default. Components receive
   * the ID as `anchor`, to render `id={anchor}`; two blocks on a page with one ID can't be published.
   */
  anchor?: A,
  fields: F
}): BlockDefinition<T, F & AnchorShape<A>> {
  if(!/^[a-z][a-z0-9-]*$/.test(definition.type)) {
    throw new Error(`Block type "${definition.type}" must be lowercase letters, numbers and dashes`);
  }
  if("type" in definition.fields) throw new Error(`Block "${definition.type}" can't have a field called "type"`);
  if("_key" in definition.fields) throw new Error(`Block "${definition.type}" can't have a field called "_key"`);
  const anchor = definition.anchor;
  if(anchor !== undefined) {
    if(anchor !== true && (typeof anchor !== "string" || !formats.slug![0].test(anchor))) {
      throw new Error(`Block "${definition.type}": anchor must be true or a section ID of lowercase letters, numbers and dashes, like "estimate"`);
    }
    if(SECTION_FIELD in definition.fields) throw new Error(`Block "${definition.type}" uses \`anchor\`, so it can't have its own field called "${SECTION_FIELD}"`);
  }
  const schema = v.object(
    // `_key` tells a block apart from its siblings across saves, so changes show as moves and edits, not replacements. The engine assigns it.
    {
      type: v.literal(definition.type, { hidden: true }),
      _key: v.optional(v.text({ hidden: true })),
      ...definition.fields,
      ...(anchor !== undefined ? { [SECTION_FIELD]: sectionIdField(anchor) } : {})
    },
    { label: definition.label, description: definition.description, icon: definition.icon }
  ) as unknown as BlockSchema<T, F & AnchorShape<A>>;
  return { type: definition.type, label: definition.label, schema };
}

/** The data a block receives when rendered: what queries return for it, with assets resolved. */
export type BlockProps<B> = B extends BlockDefinition<any, any> ? Output<B["schema"]> : never;

/** Any rendered block: an object tagged with its `type`. */
export interface AnyBlock {
  type: string
}

type SchemasOf<B extends ReadonlyArray<BlockDefinition<any, any>>> = { [K in keyof B]: B[K] extends BlockDefinition<any, any> ? B[K]["schema"] : never };

/** An ordered list of blocks: editors add, reorder and remove them. Use it for page-like fields of your own. */
export function blocks<const B extends ReadonlyArray<BlockDefinition<any, any>>>(definitions: B, options: { label?: string, description?: string, min?: number, max?: number } = {}) {
  const seen = new Set<string>();
  for(const definition of definitions) {
    if(seen.has(definition.type)) throw new Error(`Two blocks share the type "${definition.type}"`);
    seen.add(definition.type);
  }
  const schemas = definitions.map(definition => definition.schema) as unknown as SchemasOf<B>;
  return v.array(v.union(schemas), { label: options.label ?? "Blocks", description: options.description, min: options.min, max: options.max });
}

/** `"/About/Team/"` → `"/about/team"`. Also how page paths are stored. */
export function normalizePath(pathname: string): string {
  let path = pathname.split(/[?#]/)[0] ?? "";
  try {
    path = decodeURI(path);
  } catch {
    // Malformed escapes: use the path as given.
  }
  path = `/${path}`.replace(/\/{2,}/g, "/").replace(/\/index(\.html?)?$/i, "/").toLowerCase();
  return path.length > 1 ? path.replace(/\/+$/, "") : "/";
}

/**
 * The published page at `pathname`, or null. `pages` is your page collection,
 * e.g. `config.schemas.page`; pass `drafts: true` from preview routes.
 */
export async function findPage<Cfg, C extends Collection & { readonly path: Column<string> }>(
  cms: QueryClient<Cfg>,
  pages: C,
  pathname: string,
  options: { locale?: LocaleOf<Cfg>, drafts?: boolean } = {}
) {
  return cms.query(pages, options.drafts ? { drafts: true } : undefined).findFirst({ where: eq(pages.path, normalizePath(pathname)), locale: options.locale });
}
