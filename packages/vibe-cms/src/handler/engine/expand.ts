import { getSchema, HttpError } from "../../config.ts";
import type { WithOptions, Condition } from "../../query/index.ts";
import type { AnySchema, ArraySchema, AssetMeta, LinkSchema, LinkTarget, ObjectSchema, RefSchema } from "../../schema/types.ts";
import { findReferences, mapLinks } from "../../schema/validate/index.ts";
import { isExternalHref, linkTarget, normalizeAnchor, outputHref, withAnchor } from "../../links.ts";
import { extensionFor } from "../analyze.ts";
import { can } from "../auth.ts";
import { type AssetRow } from "../../db/schema.ts";
import { all } from "../db.ts";
import type { Doc, Engine } from "./index.ts";
import { iso, parseCopy, workingColumns, type WorkingRow } from "./rows.ts";
import type { Asset } from "./media.ts";
import { mapAssets } from "./asset-fields.ts";
import { targetKey } from "../../links.ts";
import { chunks, MAX_PARAMS } from "../db.ts";
import { unwrapOptional } from "../../schema/builders.ts";

/** Filling in what a stored document only points at: references, assets and links. */
export const expandMethods = {
  async fetchByIds(this: Engine, type: string, ids: string[], locale: string, drafts: boolean, nested?: WithOptions["with"]) {
    const out = new Map<string, Doc>();
    for(const chunk of chunks([...new Set(ids)])) {
      const docs = await this.find(type, { where: { op: "in", path: ["id"], values: chunk }, locale, limit: 1000, with: nested }, drafts);
      for(const doc of docs) out.set(doc.id, doc);
    }
    return out;
  },

  async expand(this: Engine, type: string, docs: Doc[], spec: Record<string, true | WithOptions>, locale: string, drafts: boolean) {
    if(docs.length === 0) return;
    const schema = getSchema(this.config, type);
    for(const [key, options] of Object.entries(spec)) {
      const opts: WithOptions = options === true ? {} : options;
      const field = schema.shape[key];
      if(field) {
        await this.expandForward(docs, key, unwrapOptional(field), opts, locale, drafts);
        continue;
      }
      await this.expandReverse(type, docs, key, opts, locale, drafts);
    }
  },

  async expandForward(this: Engine, docs: Doc[], key: string, field: AnySchema, opts: WithOptions, locale: string, drafts: boolean) {
    const isArray = field.type === "array";
    const ref = (isArray ? unwrapOptional((field as ArraySchema).item) : field) as RefSchema;
    if(ref.type !== "ref") throw new HttpError(400, `"${key}" is not a reference field`);
    const byType = new Map<string, string[]>();
    function target(value: unknown): { type: string, id: string } | undefined {
      if(typeof value === "string" && ref.to) return { type: ref.to, id: value };
      if(value && typeof value === "object" && "id" in value && "type" in value) return value as { type: string, id: string };
      return undefined;
    }
    for(const doc of docs) {
      const values = isArray ? (doc[key] as unknown[] | undefined) ?? [] : [doc[key]];
      for(const value of values) {
        const t = target(value);
        if(t) byType.set(t.type, [...byType.get(t.type) ?? [], t.id]);
      }
    }
    const found = new Map<string, Doc>();
    for(const [type, ids] of byType) {
      if(!(type in this.config.schemas)) continue;
      for(const [id, doc] of await this.fetchByIds(type, ids, locale, drafts, opts.with)) found.set(id, doc);
    }
    for(const doc of docs) {
      if(isArray) {
        const values = (doc[key] as unknown[] | undefined) ?? [];
        doc[key] = values.map(v => found.get(target(v)?.id ?? "")).filter((d): d is Doc => d !== undefined);
      } else if(doc[key] !== undefined) {
        doc[key] = found.get(target(doc[key])?.id ?? "") ?? null;
      }
    }
  },

  async expandReverse(this: Engine, type: string, docs: Doc[], key: string, opts: WithOptions, locale: string, drafts: boolean) {
    const source = key in this.config.schemas ? key : key.replace(/s$/, "");
    if(!(source in this.config.schemas)) throw new HttpError(400, `Can't expand "${key}": no field or content type by that name`);
    const sourceSchema = getSchema(this.config, source);
    const fields: Array<{ key: string, array: boolean, exclusive: boolean }> = [];
    for(const [fieldKey, field] of Object.entries(sourceSchema.shape)) {
      const inner = unwrapOptional(field);
      if(inner.type === "ref" && (inner as RefSchema).to === type) fields.push({ key: fieldKey, array: false, exclusive: false });
      if(inner.type === "array") {
        const item = unwrapOptional((inner as ArraySchema).item);
        if(item.type === "ref" && (item as RefSchema).to === type) fields.push({ key: fieldKey, array: true, exclusive: Boolean((inner as ArraySchema).exclusive) });
      }
    }
    // Named by its type (`serviceCategory`, not `serviceCategories`) and pointing here only through `exclusive`
    // lists, it's the one document whose list has this one: a document, or null.
    const single = key === source && fields.every(f => f.exclusive);
    if(fields.length === 0) throw new HttpError(400, `"${source}" has no reference to "${type}"`);
    const grouped = new Map<string, Doc[]>(docs.map(doc => [doc.id, []]));
    for(const chunk of chunks(docs.map(d => d.id), Math.floor(MAX_PARAMS / fields.length))) {
      const match: Condition = {
        op: "or",
        conditions: fields.flatMap((f): Condition[] => f.array
          ? chunk.map(id => ({ op: "has", path: [f.key], value: id }))
          : [{ op: "in", path: [f.key], values: chunk }])
      };
      const where: Condition = opts.where ? { op: "and", conditions: [match, opts.where] } : match;
      const related = await this.find(source, { where, orderBy: opts.orderBy, locale, limit: 1000, with: opts.with }, drafts);
      for(const doc of related) {
        for(const f of fields) {
          const value = doc[f.key];
          const ids = f.array ? (value as string[] | undefined) ?? [] : [value as string];
          for(const id of ids) {
            const list = grouped.get(id);
            if(list && !list.includes(doc)) list.push(doc);
          }
        }
      }
    }
    for(const doc of docs) {
      const list = grouped.get(doc.id) ?? [];
      doc[key] = single ? list[0] ?? null : opts.limit === undefined ? list : list.slice(0, opts.limit);
    }
  },

  assetUrl(this: Engine, row: Pick<AssetRow, "id" | "filename" | "mime" | "meta">): string {
    // Media is cached as immutable, so edited content gets a new URL: `?v=` counts edits.
    const version = (JSON.parse(row.meta) as AssetMeta).version;
    const query = typeof version === "number" && version > 0 ? `?v=${version}` : "";
    return `${this.scope.origin}${this.state.prefix}/media/${row.id}.${extensionFor(row.mime, row.filename)}${query}`;
  },

  toAsset(this: Engine, row: AssetRow): Asset {
    const meta = JSON.parse(row.meta) as AssetMeta;
    return {
      id: row.id,
      url: this.assetUrl(row),
      filename: row.filename,
      folder: row.folder,
      mime: row.mime,
      size: row.size,
      meta,
      createdAt: iso(row.created_at)!,
      createdBy: row.created_by
    };
  },

  /** Merges asset records into `{ asset, ...fields }` values and adds a URL. */
  async resolveAssets(this: Engine, schema: ObjectSchema, docs: Doc[]): Promise<Doc[]> {
    const ids = new Set<string>();
    for(const doc of docs) {
      for(const ref of findReferences(schema, doc)) {
        if(ref.kind === "asset") ids.add((ref.value as { asset: string }).asset);
      }
    }
    if(ids.size === 0) return docs;
    const rows = new Map<string, AssetRow>();
    for(const chunk of chunks([...ids])) {
      const found = await this.assetsByIds(chunk);
      for(const row of found) rows.set(row.id, row);
    }
    const resolve = (value: unknown): unknown => {
      const usage = value as { asset: string };
      const row = rows.get(usage.asset);
      if(!row) return { ...usage, url: null };
      const meta = JSON.parse(row.meta) as AssetMeta;
      // Usage fields come last, so a use's own `focal` overrides the image's default one from `meta`.
      // Unset ones (undefined, from `mapAssets` visiting every declared field) mustn't hide the default.
      const own = Object.fromEntries(Object.entries(usage).filter(([, v]) => v !== undefined));
      return { url: this.assetUrl(row), mime: row.mime, size: row.size, filename: row.filename, ...meta, meta, ...own };
    };
    return docs.map(doc => mapAssets(schema, doc, resolve) as Doc);
  },

  /**
   * Adds `href` to links: link fields become `{ to, anchor, href }` (or `{ href }` for a URL), and rich text link
   * nodes to a document get the document's address as `href`. Links to documents that aren't published (live
   * reads), no longer exist or have no address get `href: null` (nodes: no `href`).
   */
  async resolveLinks(this: Engine, schema: ObjectSchema, docs: Doc[], locale: string, drafts: boolean): Promise<Doc[]> {
    const targets: LinkTarget[] = [];
    for(const doc of docs) {
      mapLinks(schema, doc, value => {
        const target = linkTarget(value);
        if(target) targets.push(target);
        return value;
      });
    }
    const urls = targets.length ? await this.linkUrls(targets, locale, drafts) : new Map<string, string | null>();
    return docs.map(doc => mapLinks(schema, doc, (value, kind) => {
      const target = linkTarget(value);
      const anchor = normalizeAnchor(value.anchor);
      const url = target ? urls.get(targetKey(target)) ?? null : null;
      if(kind === "node") {
        if(!target) return value;
        const { href: _, ...node } = value;
        return url ? { ...node, href: withAnchor(url, anchor) } : node;
      }
      if(target) return { to: target, ...(anchor ? { anchor } : {}), href: url ? withAnchor(url, anchor) : null };
      // Checked again as it reads now: a draft needn't be valid, and a variable it uses may have changed since.
      const href = typeof value.href === "string" ? outputHref(value.href) : null;
      return { href: href !== null && isExternalHref(href) ? href : null };
    }) as Doc);
  },

  /**
   * In link fields that read text (`fromText`), a URL that's a path a document lives at becomes a link to that
   * document, as the link picker would have stored it: text saved before the field was a link then follows the page
   * when it moves once it's saved again. Other URLs stay as they are.
   */
  async matchTextLinks<T>(this: Engine, schema: ObjectSchema, values: T[], locale: string, drafts: boolean): Promise<T[]> {
    const paths = new Set<string>();
    function candidate(value: { readonly [key: string]: unknown }, field: AnySchema): string | undefined {
      if(field.type !== "link" || !(field as LinkSchema).fromText || linkTarget(value)) return undefined;
      return typeof value.href === "string" && /^(\/|https?:\/\/)/i.test(value.href.trim()) ? value.href.trim() : undefined;
    }
    for(const value of values) {
      mapLinks(schema, value, (link, kind, field) => {
        const href = kind === "field" ? candidate(link, field) : undefined;
        if(href) paths.add(href);
        return link;
      });
    }
    if(paths.size === 0) return values;
    const found = new Map<string, { to: LinkTarget, anchor?: string } | null>();
    for(const href of paths) found.set(href, await this.linkFor(href, { locale, drafts }));
    return values.map(value => mapLinks(schema, value, (link, kind, field) => {
      const href = kind === "field" ? candidate(link, field) : undefined;
      return (href && found.get(href)) || link;
    }) as T);
  },

  /**
   * Where each document lives on the site, keyed `type/id`: from its live copy, or with `drafts` the reader's
   * working copy (for types the reader can read), in `locale` or else the default locale. Null for a document
   * that isn't there (unpublished, deleted, another type) or whose collection gives no address.
   */
  async linkUrls(this: Engine, targets: readonly LinkTarget[], locale: string, drafts: boolean): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>();
    function cacheKey(target: LinkTarget) {
      return `${locale}\u0000${drafts}\u0000${targetKey(target)}`;
    }
    const missing = targets.filter(target => {
      const key = cacheKey(target);
      if(!this.linkCache.has(key)) return true;
      out.set(targetKey(target), this.linkCache.get(key)!);
      return false;
    });
    const ids = [...new Set(missing.filter(t => t.type in this.config.schemas && this.hasUrl(t.type)).map(t => t.id))];
    const rows: WorkingRow[] = [];
    for(const chunk of chunks(ids, MAX_PARAMS - 3)) {
      rows.push(...await all<WorkingRow>(this.db,
        `SELECT ${workingColumns()} FROM vibe_documents d WHERE d.id IN (${chunk.map(() => "?").join(", ")}) AND d.locale IN (?, ?)`,
        [this.reader, ...chunk, locale, this.defaultLocale]));
    }
    for(const target of missing) {
      let url: string | null = null;
      if(target.type in this.config.schemas && this.hasUrl(target.type)) {
        const ownDrafts = drafts && (this.scope.trusted || can(this.state, this.scope.session, { action: "read", type: target.type }));
        const copies = rows.filter(row => row.id === target.id && row.type === target.type && (ownDrafts ? row.draft : row.published));
        const row = copies.find(r => r.locale === locale) ?? copies.find(r => r.locale === this.defaultLocale);
        const json = row ? (ownDrafts ? row.draft : row.published) : null;
        if(json) url = this.documentUrl(target.type, parseCopy(getSchema(this.config, target.type), json), target.id, locale);
      }
      this.linkCache.set(cacheKey(target), url);
      out.set(targetKey(target), url);
    }
    return out;
  }
};
