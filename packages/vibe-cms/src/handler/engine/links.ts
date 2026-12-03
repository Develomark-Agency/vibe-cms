import { getSchema, HttpError, linkableTypes } from "../../config.ts";
import type { DocumentMeta } from "../../query/index.ts";
import type { DocumentData, LinkTarget, ObjectSchema } from "../../schema/types.ts";
import { findSections, hasSections, labelAt, sectionIds } from "../../sections.ts";
import { can, require } from "../auth.ts";
import { all } from "../db.ts";
import { ftsQuery, searchWords } from "../sql.ts";
import { branchCopy, linksIn, LIVE_COPY } from "../link-index.ts";
import { VARIABLES_TYPE } from "../../variables/index.ts";
import { documentStatus, parseCopy, workingColumns, type WorkingRow } from "./rows.ts";
import { targetKey } from "../../links.ts";
import { chunks, MAX_PARAMS } from "../db.ts";
import type { Engine } from "./index.ts";

/** The sections of a working copy as the link picker lists them, each marked with whether the live copy has it. */
function linkSections(schema: ObjectSchema, working: DocumentData | null, live: DocumentData | null): LinkSection[] {
  const published = live ? sectionIds(schema, live) : new Set<string>();
  return findSections(schema, working).map(section => ({
    id: section.id,
    block: section.block,
    label: section.label,
    ...(section.title ? { title: section.title } : {}),
    default: !section.typed,
    live: published.has(section.id)
  }));
}

/** A document as the link picker shows it: its title, where it lives, and whether it's live. */
export interface LinkDocument {
  type: string,
  id: string,
  title: string,
  /** Where it lives on the site: its live address, or before it's published, the one it will have. */
  url: string | null,
  status: DocumentMeta["status"],
  /** With `sections: true`: the blocks with IDs a link can jump to, in page order. */
  sections?: LinkSection[]
}

/** A section a link can jump to: a block with an ID, as the link picker lists it. */
export interface LinkSection {
  /** The ID links store as `anchor`. */
  id: string,
  /** The block's type and label: `faq`, `FAQ`. */
  block: string,
  label: string,
  /** The block's heading or first text, to tell sections of one kind apart. */
  title?: string,
  /** Whether the ID is the block's default rather than typed. */
  default: boolean,
  /** Whether the live page has it; false for a section only in unpublished changes. */
  live: boolean
}

/** A link from another document to this one, as `links.incoming` lists them. */
/** A link to a document as the index (or a read of the documents) finds it: `path` is JSON, `copy` is the one that has it. */
interface IncomingHit {
  id: string,
  type: string,
  locale: string,
  copy: string,
  path: string,
  anchor: string | null
}

export interface IncomingLink {
  /** The document holding the link. */
  from: LinkDocument,
  /** Where in it: keys and indexes to the link field (or rich text link), and the field's label. */
  path: Array<string | number>,
  field: string,
  /** The section it jumps to, if any. */
  anchor?: string,
  /** Whether the live copy has the link; false when it's only in someone's unpublished changes. */
  live: boolean
}

/** Links between documents: the link picker's search, what a document points at and what points at it. */
export const linksMethods = {
  /** Documents a link picker can offer, by title, for the types given or every type whose documents have an address. */
  async searchLinks(this: Engine, input: { query?: string, types?: string[], locale?: string, limit?: number }): Promise<{ results: LinkDocument[] }> {
    if(!this.scope.trusted && !this.scope.session) throw new HttpError(401, "Sign in required");
    const locale = this.locale(input.locale);
    const types = (input.types?.length ? input.types.filter(type => type in this.config.schemas && type !== VARIABLES_TYPE) : linkableTypes(this.config))
      .filter(type => this.scope.trusted || can(this.state, this.scope.session, { action: "read", type }));
    if(!types.length) return { results: [] };
    const limit = Math.min(Math.max(input.limit ?? 30, 1), 50);
    let found: Array<{ id: string, type: string }>;
    if(searchWords(input.query ?? "").length) {
      found = await all<{ id: string, type: string }>(this.db,
        `SELECT id, type FROM vibe_search WHERE vibe_search MATCH ? AND locale IN (?, ?) AND type IN (${types.map(() => "?").join(", ")})
          ORDER BY bm25(vibe_search, 0, 0, 0, 10, 1) LIMIT ?`,
        [ftsQuery(input.query!), locale, this.defaultLocale, ...types, limit * 2]);
    } else {
      // Nothing typed yet: the most recently edited of each type.
      const each = Math.max(Math.floor(limit / types.length), 3);
      found = (await Promise.all(types.map(type => all<{ id: string, type: string }>(this.db,
        "SELECT id, type FROM vibe_documents WHERE type = ? AND locale IN (?, ?) ORDER BY updated_at DESC LIMIT ?",
        [type, locale, this.defaultLocale, each * 2])))).flat();
    }
    const unique = [...new Map(found.map(row => [targetKey(row), row])).values()];
    const described = await this.describeLinks(unique, locale);
    const order = new Map(types.map((type, i) => [type, i]));
    const results = described.filter((doc): doc is LinkDocument => doc !== null)
      // Grouped by collection, in the order given; best matches first within each.
      .map((doc, i) => ({ doc, i }))
      .sort((a, b) => (order.get(a.doc.type)! - order.get(b.doc.type)!) || a.i - b.i)
      .map(({ doc }) => doc);
    const perType = new Map<string, number>();
    return {
      results: results.filter(doc => {
        const n = perType.get(doc.type) ?? 0;
        perType.set(doc.type, n + 1);
        return input.query?.trim() ? true : n < Math.max(Math.floor(limit / types.length), 3);
      }).slice(0, limit)
    };
  },

  /**
   * What a link picker shows for each document: title, address, status, and with `sections` the sections a
   * link can jump to (from your working copy). Null for one that doesn't exist or can't be read.
   */
  async describeLinks(this: Engine, targets: readonly LinkTarget[], localeInput?: string, options: { sections?: boolean } = {}): Promise<Array<LinkDocument | null>> {
    const locale = this.locale(localeInput);
    const ids = [...new Set(targets.map(t => t.id))];
    const rows: WorkingRow[] = [];
    for(const chunk of chunks(ids, MAX_PARAMS - 3)) {
      rows.push(...await all<WorkingRow>(this.db,
        `SELECT ${workingColumns()} FROM vibe_documents d WHERE d.id IN (${chunk.map(() => "?").join(", ")}) AND d.locale IN (?, ?)`,
        [this.owner, ...chunk, locale, this.defaultLocale]));
    }
    return targets.map(target => {
      if(!(target.type in this.config.schemas)) return null;
      if(!this.scope.trusted && !can(this.state, this.scope.session, { action: "read", type: target.type })) return null;
      const copies = rows.filter(row => row.id === target.id && row.type === target.type);
      const row = copies.find(r => r.locale === locale) ?? copies.find(r => r.locale === this.defaultLocale);
      if(!row) return null;
      const schema = getSchema(this.config, target.type);
      const live = parseCopy(schema, row.published);
      const draft = parseCopy(schema, row.draft);
      return {
        type: target.type,
        id: target.id,
        title: this.titleOf(target.type, draft ?? live),
        url: this.hasUrl(target.type) ? this.documentUrl(target.type, live ?? draft, target.id, locale) : null,
        status: documentStatus(row),
        ...(options.sections ? { sections: linkSections(schema, draft ?? live, live) } : {})
      };
    });
  },

  /**
   * Links from other documents to this one, in their live copies and anyone's unpublished changes: what
   * breaks when it's deleted, and with `anchor`, when the section it names is renamed or removed. Only links
   * read in this language: from documents in `locale`, and from default-language documents that have no
   * translation into it (which is what visitors to `locale` see). `anchored` lists only links to a section;
   * `limit` (500 by default, at most 1000) caps the list, and `more` says whether it did.
   */
  async incomingLinks(this: Engine, input: { type: string, id: string, locale?: string, anchored?: boolean, limit?: number }): Promise<{ links: IncomingLink[], more: boolean }> {
    require(this.state, this.scope.session, { action: "read", type: input.type });
    const locale = this.locale(input.locale);
    const limit = Math.min(Math.max(input.limit ?? 500, 1), 1000);
    const hits = await this.incomingHits({ type: input.type, id: input.id }, locale, { anchored: input.anchored, limit: limit + 1 });
    return { links: await this.describeHits(hits.slice(0, limit), locale), more: hits.length > limit };
  },

  /**
   * The links (link fields and rich text links) to `target` read in `locale`, once per document, field and
   * section, with the copy that has it (live when the live copy does). From the link index, or while it's
   * being built, from reading every document that mentions the ID.
   */
  async incomingHits(this: Engine, target: LinkTarget, locale: string, options: { anchored?: boolean, anchors?: string[], limit: number }): Promise<IncomingHit[]> {
    // Default-language documents count where they have no translation: that's the copy visitors here read. And
    // the default-language copy of the target is what a link in any language reads where it has no translation there.
    const fallback = locale === this.defaultLocale;
    function inLocale(id: string, column: string) {
      return `(${column} = ? OR (${column} = ? AND NOT EXISTS (SELECT 1 FROM vibe_documents x WHERE x.id = ${id} AND x.locale = ?))
        OR (? AND NOT EXISTS (SELECT 1 FROM vibe_documents t WHERE t.id = ? AND t.locale = ${column})))`;
    }
    const localeParams = [locale, this.defaultLocale, locale, fallback ? 1 : 0, target.id];
    if(await this.linkIndex.ready(this.scope.ctx)) {
      const anchors = options.anchors ? ` AND l.anchor IN (${options.anchors.map(() => "?").join(", ") || "NULL"})` : options.anchored ? " AND l.anchor IS NOT NULL" : "";
      return all<IncomingHit>(this.db,
        `SELECT l.from_id AS id, l.from_type AS type, l.from_locale AS locale, max(l.copy) AS copy, l.path, l.anchor FROM vibe_links l
          WHERE l.to_id = ? AND l.to_type = ? AND l.kind IN ('link', 'richtext') AND l.from_id != ?
            AND ${inLocale("l.from_id", "l.from_locale")}${anchors}
          GROUP BY l.from_id, l.from_type, l.from_locale, l.path, l.anchor
          ORDER BY l.from_type, l.from_id, l.path, l.anchor LIMIT ?`,
        [target.id, target.type, target.id, ...localeParams, ...options.anchors ?? [], options.limit]);
    }
    // The index is being built: read the documents that mention the ID, as before it existed.
    const needle = `"${target.id}"`;
    const rows = await all<{ id: string, type: string, locale: string, published: string | null }>(this.db,
      `SELECT d.id, d.type, d.locale, d.published FROM vibe_documents d WHERE d.id != ? AND ${inLocale("d.id", "d.locale")}
        AND (instr(d.published, ?) > 0 OR EXISTS (SELECT 1 FROM vibe_branches b WHERE b.id = d.id AND b.locale = d.locale AND instr(b.data, ?) > 0))`,
      [target.id, ...localeParams, needle, needle]);
    const copies = rows.map(row => ({ ...row, copy: LIVE_COPY, json: row.published }));
    for(const chunk of chunks(rows, Math.floor(MAX_PARAMS / 2))) {
      const branchRows = await all<{ id: string, locale: string, owner: string, data: string }>(this.db,
        `SELECT id, locale, owner, data FROM vibe_branches WHERE ${chunk.map(() => "(id = ? AND locale = ?)").join(" OR ")}`,
        chunk.flatMap(row => [row.id, row.locale]));
      for(const branch of branchRows) {
        const row = chunk.find(r => r.id === branch.id && r.locale === branch.locale)!;
        copies.push({ ...row, copy: branchCopy(branch.owner), json: branch.data });
      }
    }
    const found = new Map<string, IncomingHit>();
    for(const copy of copies) {
      for(const link of linksIn(this.config, copy.type, copy.json)) {
        if((link.kind !== "link" && link.kind !== "richtext") || link.to_id !== target.id || link.to_type !== target.type) continue;
        if(options.anchors ? !link.anchor || !options.anchors.includes(link.anchor) : options.anchored && !link.anchor) continue;
        const key = JSON.stringify([copy.type, copy.id, copy.locale, link.path, link.anchor]);
        const known = found.get(key);
        if(!known || copy.copy > known.copy) found.set(key, { id: copy.id, type: copy.type, locale: copy.locale, copy: copy.copy, path: link.path, anchor: link.anchor });
      }
    }
    function order(hit: IncomingHit) {
      return JSON.stringify([hit.type, hit.id, hit.path, hit.anchor ?? ""]);
    }
    return [...found.values()].sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0)).slice(0, options.limit);
  },

  /** Hits as `incomingLinks` lists them: the document each is in, as the link picker shows it, and the field's label. */
  async describeHits(this: Engine, hits: IncomingHit[], locale: string): Promise<IncomingLink[]> {
    const list = await this.labelHits(hits);
    // Each document as visitors to `locale` read it; one only in another language (linking to this page's
    // default-language copy), in its own.
    const readIn = (link: { locale: string }) => (link.locale === this.defaultLocale ? locale : link.locale);
    const described = new Map<string, LinkDocument>();
    for(const language of new Set(list.map(readIn))) {
      const sources = [...new Map(list.filter(link => readIn(link) === language).map(link => [targetKey(link), { type: link.type, id: link.id }])).values()];
      for(const doc of await this.describeLinks(sources, language)) {
        if(doc) described.set(`${language}\u0000${targetKey(doc)}`, doc);
      }
    }
    return list.flatMap(link => {
      const from = described.get(`${readIn(link)}\u0000${targetKey(link)}`);
      return from ? [{ from, path: link.path, field: link.field, ...(link.anchor ? { anchor: link.anchor } : {}), live: link.live }] : [];
    });
  },

  /** Each hit with its field's label, read from the copy that has it. */
  async labelHits(this: Engine, hits: IncomingHit[]): Promise<Array<{ type: string, id: string, locale: string, path: Array<string | number>, field: string, anchor?: string, live: boolean }>> {
    const pairs = [...new Map(hits.map(hit => [`${hit.id}\u0000${hit.locale}`, hit])).values()];
    const copies = new Map<string, string | null>();
    for(const chunk of chunks(pairs, Math.floor(MAX_PARAMS / 2))) {
      const where = chunk.map(() => "(id = ? AND locale = ?)").join(" OR ");
      const params = chunk.flatMap(hit => [hit.id, hit.locale]);
      const rows = await all<{ id: string, locale: string, copy: string, data: string | null }>(this.db,
        `SELECT id, locale, '${LIVE_COPY}' AS copy, published AS data FROM vibe_documents WHERE ${where}
          UNION ALL SELECT id, locale, 'branch:' || owner, data FROM vibe_branches WHERE ${where}`,
        [...params, ...params]);
      for(const row of rows) copies.set(`${row.id}\u0000${row.locale}\u0000${row.copy}`, row.data);
    }
    const parsed = new Map<string, DocumentData | null>();
    return hits.map(hit => {
      const path = JSON.parse(hit.path) as Array<string | number>;
      const key = `${hit.id}\u0000${hit.locale}\u0000${hit.copy}`;
      let field = path.join(".");
      if(hit.type in this.config.schemas) {
        const schema = getSchema(this.config, hit.type);
        if(!parsed.has(key)) parsed.set(key, parseCopy(schema, copies.get(key) ?? null));
        const data = parsed.get(key);
        if(data) field = labelAt(schema, data, path);
      }
      return { type: hit.type, id: hit.id, locale: hit.locale, path, field, ...(hit.anchor ? { anchor: hit.anchor } : {}), live: hit.copy === LIVE_COPY };
    });
  },

  /**
   * Links that point at sections a new live copy no longer has, as warnings for whoever publishes it. Only
   * sections the old live copy had count: links already pointing nowhere were broken before.
   */
  async brokenSectionLinks(this: Engine, type: string, id: string, locale: string, schema: ObjectSchema, live: DocumentData | null, next: DocumentData): Promise<string[]> {
    if(!live || !hasSections(schema)) return [];
    const remaining = sectionIds(schema, next);
    const gone = [...sectionIds(schema, live)].filter(section => !remaining.has(section));
    if(!gone.length) return [];
    const broken = await this.describeHits(await this.incomingHits({ type, id }, locale, { anchors: gone, limit: 1000 }), locale);
    const byAnchor = new Map<string, IncomingLink[]>();
    for(const link of broken) byAnchor.set(link.anchor!, [...byAnchor.get(link.anchor!) ?? [], link]);
    return [...byAnchor].map(([anchor, list]) => {
      const names = [...new Set(list.map(link => `${link.from.title} (${link.field})`))];
      const shown = names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "");
      return `This page no longer has a section #${anchor}, so ${list.length === 1 ? "a link to it goes" : `${list.length} links to it go`} to the top of the page instead: ${shown}. Give a section the ID ${anchor} again, or change ${list.length === 1 ? "the link" : "the links"}.`;
    });
  }
};
