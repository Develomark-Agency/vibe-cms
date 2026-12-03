import { getSchema, HttpError, linkableTypes, pagesType } from "../../config.ts";
import type { Condition } from "../../query/index.ts";
import type { DocumentData, LinkTarget } from "../../schema/types.ts";
import type { Issue } from "../../schema/validate/index.ts";
import { documentLink, normalizeAnchor } from "../../links.ts";
import { can, require } from "../auth.ts";
import { and, eq } from "drizzle-orm";
import { branches, documents } from "../../db/schema.ts";
import { all } from "../db.ts";
import { SqlBuilder } from "../sql.ts";
import { documentUrl, isDynamic, normalizePath } from "../../redirects.ts";
import { titleField } from "../../title.ts";
import { ownedByTemplate, ownerOf, type OwnedPath, type PagePath, type PagePaths } from "../../page-paths.ts";
import type { LinkDocument } from "./links.ts";
import { parseCopy } from "./rows.ts";
import type { Engine } from "./index.ts";

/** A path with its escapes decoded, for comparing addresses written either way. */
function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * The placeholders a `url` template fills to make `path`, or null when it can't make it: `/posts/{slug}` and
 * `/posts/hello` → `slug` is `hello`.
 */
export function matchTemplate(template: string, path: string): Array<[string, string]> | null {
  const keys: string[] = [];
  const source = template.split(/(\{\w+\})/).map(part => {
    const key = /^\{(\w+)\}$/.exec(part)?.[1];
    if(!key) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    keys.push(key);
    return "(.+?)";
  }).join("");
  const match = new RegExp(`^${source}$`).exec(path) ?? new RegExp(`^${source}$`).exec(`${path}/`);
  if(!match) return null;
  try {
    return keys.map((key, i) => [key, decodeURIComponent(match[i + 1]!)]);
  } catch {
    return null;
  }
}

/** Where documents live: page paths, the URLs they get, and finding the document at an address. */
export const pagesMethods = {
  /**
   * Where the site's pages live in one language, for suggesting and checking page paths: each page's
   * live path and the paths anyone's unpublished changes would move it to (as `checkUnique` counts them),
   * the addresses other collections' pages use, and the paths exact redirects start at.
   */
  async pagePaths(this: Engine, localeInput?: string): Promise<PagePaths> {
    const type = pagesType(this.config);
    if(!type) return { pages: [], owned: [], redirects: [], patterns: [] };
    require(this.state, this.scope.session, { action: "read", type });
    const locale = this.locale(localeInput);
    const title = titleField(this.config, type);
    // One entry per page and path; where it lives now wins over a draft that keeps it there.
    const pages = new Map<string, PagePath>();
    function add(id: string, raw: string | null, live: boolean) {
      let doc: Record<string, unknown> | null = null;
      try {
        doc = raw ? JSON.parse(raw) : null;
      } catch {}
      const path = doc?.path;
      if(typeof path !== "string" || !path.startsWith("/")) return;
      const key = `${id} ${path}`;
      if(pages.get(key)?.live) return;
      const name = title && typeof doc![title] === "string" && doc![title] ? doc![title] as string : null;
      pages.set(key, { id, path, title: name, live });
    }
    const rows = await this.orm.select({ id: documents.id, published: documents.published }).from(documents)
      .where(and(eq(documents.type, type), eq(documents.locale, locale))).limit(5000);
    for(const row of rows) add(row.id, row.published, true);
    const drafts = await this.orm.select({ id: branches.id, data: branches.data }).from(branches)
      .innerJoin(documents, and(eq(documents.id, branches.id), eq(documents.locale, branches.locale)))
      .where(and(eq(documents.type, type), eq(branches.locale, locale))).limit(5000);
    for(const draft of drafts) add(draft.id, draft.data, false);
    const owned = this.ownedPaths(type);
    const rules = (await this.state.redirects.all()).filter(rule => !rule.paused_by);
    const redirects = rules.filter(rule => !isDynamic(rule.from)).map(rule => rule.from);
    // Rules that also ask for query parameters only catch some visits, so they don't hide a page.
    const patterns = rules.filter(rule => isDynamic(rule.from) && !rule.from.includes("?")).map(rule => ({ from: rule.from, to: rule.to }));
    return { pages: [...pages.values()], owned, redirects, patterns };
  },

  /** The addresses other collections' `url` or `preview` templates claim, which the pages collection's pages can't take. */
  ownedPaths(this: Engine, pages: string): OwnedPath[] {
    const owned: OwnedPath[] = [];
    for(const [other, settings] of Object.entries(this.config.collections ?? {})) {
      if(other === pages) continue;
      const template = typeof settings?.url === "string" ? settings.url : settings?.preview?.startsWith("/") ? settings.preview : null;
      const claim = template ? ownedByTemplate(template) : null;
      if(claim) owned.push({ ...claim, type: other });
    }
    return owned;
  },

  /** A page can't live at an address another collection's pages use. */
  checkPagePath(this: Engine, type: string, doc: DocumentData): Issue[] {
    if(!this.isPages(type) || typeof doc.path !== "string") return [];
    const owner = ownerOf(doc.path, this.ownedPaths(type));
    if(!owner) return [];
    return [{ path: ["path"], message: owner.exact ? `${owner.prefix} is taken by ${owner.type} documents` : `Addresses under ${owner.prefix} are taken by ${owner.type} documents` }];
  },

  /**
   * The document at an address on the site, as a link field's value: `/services/packing#pricing` →
   * `{ to: { type: "service", id }, anchor: "pricing" }`. Takes a path, or a full URL on this site. Live
   * documents, or with `drafts` the reader's working copies. Null when no document lives there.
   */
  async linkFor(this: Engine, input: string, options: { locale?: string, drafts?: boolean } = {}): Promise<{ to: LinkTarget, anchor?: string } | null> {
    const address = await this.sitePath(input);
    if(!address) return null;
    const locale = this.locale(options.locale);
    for(const type of linkableTypes(this.config)) {
      const readable = this.scope.trusted || can(this.state, this.scope.session, { action: "read", type });
      const id = await this.documentAt(type, address.path, locale, Boolean(options.drafts) && readable);
      if(id) return documentLink(type, id, address.anchor);
    }
    return null;
  },

  /** A path (and anchor) on this site from what someone pasted: a path, or a URL on the site's own host. */
  async sitePath(this: Engine, input: string): Promise<{ path: string, anchor?: string } | null> {
    let text = input.trim();
    if(/^https?:\/\//i.test(text)) {
      let url: URL;
      try {
        url = new URL(text);
      } catch {
        return null;
      }
      const hosts = [this.scope.origin ? new URL(this.scope.origin).host : null, (await this.detectedSite())?.host ?? null];
      if(!hosts.includes(url.host) && !hosts.includes(url.hostname)) return null;
      text = `${url.pathname}${url.search}${url.hash}`;
    }
    if(!text.startsWith("/") || text.startsWith("//")) return null;
    const hash = text.indexOf("#");
    const path = hash < 0 ? text : text.slice(0, hash);
    // A query string asks for something the document's page alone isn't.
    if(path.includes("?")) return null;
    const anchor = hash < 0 ? undefined : normalizeAnchor(decodeURIComponent(text.slice(hash + 1)));
    return { path: normalizePath(path), ...(anchor ? { anchor } : {}) };
  },

  /** The ID of the document of `type` that lives at `path`, if any. */
  async documentAt(this: Engine, type: string, path: string, locale: string, drafts: boolean): Promise<string | null> {
    const settings = this.config.collections?.[type];
    const template = typeof settings?.url === "string" ? settings.url : typeof settings?.url === "function" ? null
      : settings?.preview?.startsWith("/") ? settings.preview : null;
    let where: Condition | undefined;
    if(template) {
      const match = matchTemplate(template, path);
      if(!match) return null;
      const conditions: Condition[] = [];
      for(const [key, value] of match) {
        if(key === "locale") {
          if(value !== locale) return null;
        } else if(key === "id") {
          conditions.push({ op: "eq", path: ["id"], value });
        } else {
          // Numbers fill templates too: `/items/{number}`.
          const number = /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : null;
          conditions.push(number === null ? { op: "eq", path: [key], value } : { op: "in", path: [key], values: [value, number] });
        }
      }
      where = { op: "and", conditions };
    } else if(this.isPages(type) && !settings?.url) {
      where = { op: "eq", path: ["path"], value: path };
    }
    // Without a template to read (a `url` function), every document is a candidate.
    const source = this.source(type, locale, drafts);
    const sql = new SqlBuilder(drafts ? "c.draft" : "c.published");
    const condition = sql.where(where);
    const rows = await all<{ id: string, data: string | null }>(this.db,
      `SELECT c.id, ${drafts ? "c.draft" : "c.published"} AS data FROM ${source.sql} c WHERE ${condition} LIMIT ${where ? 20 : 5000}`,
      [...source.params, ...sql.params]);
    const schema = getSchema(this.config, type);
    // Addresses are compared decoded: `/posts/café` as typed is `/posts/caf%C3%A9` as worked out.
    const wanted = decodePath(path);
    for(const row of rows) {
      if(!row.data) continue;
      const url = this.documentUrl(type, parseCopy(schema, row.data), row.id, locale);
      if(url !== null && decodePath(url) === wanted) return row.id;
    }
    return null;
  },

  /** The document at an address on this site, for the link picker: the link to store, and the document as it shows it. */
  async matchLink(this: Engine, input: { url: string, locale?: string }): Promise<{ link: { to: LinkTarget, anchor?: string } | null, document: LinkDocument | null }> {
    if(!this.scope.trusted && !this.scope.session) throw new HttpError(401, "Sign in required");
    const link = await this.linkFor(input.url, { locale: input.locale, drafts: true });
    if(!link) return { link: null, document: null };
    const [document] = await this.describeLinks([link.to], input.locale);
    return { link, document: document ?? null };
  },

  /** Whether documents of a type have a page whose address the CMS can work out. */
  hasUrl(this: Engine, type: string): boolean {
    const settings = this.config.collections?.[type];
    return Boolean(settings?.url || settings?.preview?.startsWith("/") || this.isPages(type));
  },

  /** Whether a type is the site's pages collection, the one using `pageSchema()`, whose `path` is where each page lives. */
  isPages(this: Engine, type: string): boolean {
    return type === pagesType(this.config);
  },

  /** Where a document of this type lives on the site, or null when it has no page. */
  documentUrl(this: Engine, type: string, doc: DocumentData | null, id: string, locale: string): string | null {
    try {
      return documentUrl(this.config.collections?.[type], this.isPages(type), doc, id, locale);
    } catch (error) {
      console.error(`vibe-cms: the url of a ${type} couldn't be worked out`, error);
      return null;
    }
  }
};
