import { getSchema, pagesType, type AnyConfig } from "../config.ts";
import { documentUrl, normalizePath } from "../redirects.ts";
import type { EnumSchema, OptionalSchema } from "../schema/types.ts";
import { all } from "./db.ts";
import type { D1 } from "./platform.ts";

/** How long a Worker keeps its list of hidden pages before asking again. */
const CHECK_EVERY = 5_000;

/** The value of a page's `visibility` field that keeps it out of search results. */
export const NOINDEX_VISIBILITY = "noindex";

function unwrapField(field: unknown) {
  const schema = field as OptionalSchema | undefined;
  return schema?.type === "optional" ? schema.inner : schema;
}

/** Whether the pages collection can hide pages: its schema has a `visibility` field that can be `noindex`. */
function hidesPages(config: AnyConfig, type: string): boolean {
  const field = unwrapField(getSchema(config, type).shape.visibility) as EnumSchema | undefined;
  return field?.type === "enum" && field.values.includes(NOINDEX_VISIBILITY);
}

/**
 * The pages editors have marked "hide from search results": a set of addresses kept in memory and
 * reloaded every few seconds, so a request costs no query. Only published copies count.
 */
export class NoindexPages {
  private paths: Set<string> | null = null;
  private checkedAt = 0;
  /** When the read behind `paths` started: a slower, older read finishing later doesn't replace it. */
  private loadedFrom = 0;
  /** The site's pages collection, when it can hide pages. Hiding is a pages feature: no other collection takes part. */
  private readonly type: string | undefined;

  constructor(private readonly db: D1, private readonly config: AnyConfig) {
    const type = pagesType(config);
    this.type = type && hidesPages(config, type) ? type : undefined;
  }

  /** Whether the site's pages can be hidden. Without that, no request needs a lookup. */
  get enabled(): boolean {
    return this.type !== undefined;
  }

  async has(pathname: string, now = Date.now()): Promise<boolean> {
    if(!this.enabled) return false;
    return (await this.current(now)).has(normalizePath(pathname));
  }

  private async current(now: number): Promise<Set<string>> {
    if(this.paths && now - this.checkedAt < CHECK_EVERY) return this.paths;
    // Requests due a reload each make it: on Workers one request's read can't be awaited from another.
    return this.load(now);
  }

  private async load(now: number): Promise<Set<string>> {
    const paths = new Set<string>();
    const type = this.type;
    if(type) {
      const rows = await all<{ id: string, locale: string, published: string }>(
        this.db,
        "SELECT id, locale, published FROM vibe_documents WHERE type = ? AND published IS NOT NULL AND json_extract(published, '$.visibility') = ?",
        [type, NOINDEX_VISIBILITY]
      );
      for(const row of rows) {
        const url = documentUrl(this.config.collections?.[type], true, JSON.parse(row.published), row.id, row.locale);
        if(url) paths.add(url);
      }
    }
    if(now < this.loadedFrom) return paths;
    this.paths = paths;
    this.checkedAt = now;
    this.loadedFrom = now;
    return paths;
  }

  /** Makes the next request reload the list, for writes made in this isolate. */
  invalidate() {
    this.checkedAt = 0;
  }
}
