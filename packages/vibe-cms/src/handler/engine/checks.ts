import { getSchema, HttpError } from "../../config.ts";
import type { Condition } from "../../query/index.ts";
import type { AnySchema, ArraySchema, AssetSchema, DocumentData, LinkSchema, LinkTarget, ObjectSchema, RefSchema, TextSchema } from "../../schema/types.ts";
import { findReferences, schemaAt, type FoundReference, type Issue } from "../../schema/validate/index.ts";
import { applies, describeCondition, matches, stripInactive, type Condition as FieldCondition } from "../../schema/conditions.ts";
import { exclusiveFields, hasWhere } from "../../schema/lists.ts";
import { hasSections, sectionIds } from "../../sections.ts";
import { require } from "../auth.ts";
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { documents, type AssetRow } from "../../db/schema.ts";
import { all } from "../db.ts";
import { jsonPath, searchWords, SqlBuilder } from "../sql.ts";
import { LIVE_COPY } from "../link-index.ts";
import { parseCopy } from "./rows.ts";
import { checkAsset } from "./asset-fields.ts";
import { targetKey } from "../../links.ts";
import { chunks, MAX_PARAMS } from "../db.ts";
import { unwrapOptional } from "../../schema/builders.ts";
import type { Engine } from "./index.ts";

/** The document a link field or a rich text link node points at, whose sections its `anchor` names; null for other references. */
function sectionTarget(found: FoundReference): LinkTarget | null {
  if(found.kind === "link") return found.value as LinkTarget;
  if(found.kind !== "ref" || !found.node) return null;
  const to = (found.schema as RefSchema).to;
  return to ? { type: to, id: found.value as string } : found.value as LinkTarget;
}

/**
 * A `where` (field values, as `when` has them) as a query condition. A field without a value matches `false`
 * too, as `matches` has it.
 */
function whereQuery(condition: FieldCondition): Condition {
  return {
    op: "and",
    conditions: Object.entries(condition).map(([key, expected]): Condition => {
      const values: readonly unknown[] = Array.isArray(expected) ? expected : [expected ?? null];
      const options: Condition[] = [];
      const plain = values.filter((value): value is string | number | true => value !== null && value !== false);
      if(plain.length) options.push({ op: "in", path: [key], values: plain });
      if(values.includes(false)) options.push({ op: "eq", path: [key], value: false });
      if(values.includes(false) || values.includes(null)) options.push({ op: "null", path: [key] });
      return { op: "or", conditions: options };
    })
  };
}

/** What a document must satisfy before it is saved: unique, exclusive and existing references, and where-clauses. */
export const checksMethods = {
  /** `unique: true` text fields: no other document of the type has the value in this locale, live or on anyone's branch. */
  async checkUnique(this: Engine, schema: ObjectSchema, type: string, id: string, locale: string, doc: DocumentData): Promise<Issue[]> {
    const issues: Issue[] = [];
    for(const [key, field] of Object.entries(schema.shape)) {
      const inner = unwrapOptional(field);
      if(inner.type !== "text" || !(inner as TextSchema).unique) continue;
      const value = doc[key];
      if(typeof value !== "string" || value === "") continue;
      const path = jsonPath([key]);
      // The path is a literal, so it matches the field's expression index.
      const taken = (await this.orm.select({ id: documents.id }).from(documents).where(and(
        eq(documents.type, type),
        eq(documents.locale, locale),
        ne(documents.id, id),
        or(
          sql`json_extract(${documents.published}, ${sql.raw(path)}) = ${value}`,
          sql`EXISTS (SELECT 1 FROM vibe_branches b WHERE b.id = ${documents.id} AND b.locale = ${documents.locale} AND json_extract(b.data, ${sql.raw(path)}) = ${value})`
        )
      )).limit(1))[0];
      if(taken) issues.push({ path: [key], message: `Another document already uses “${value}”` });
    }
    return issues;
  },

  /**
   * Every ref must point at an existing document of the right type; every asset must exist and fit its field;
   * a link's section must be one of its document's sections, when that document's blocks have IDs. `self` is
   * the document being written: section IDs its links already had (in any copy of it) stay accepted, so a
   * section renamed since doesn't stop it saving.
   */
  async checkReferences(this: Engine, schema: AnySchema, value: unknown, self?: string): Promise<Issue[]> {
    const found = findReferences(schema, value);
    if(found.length === 0) return [];
    const issues: Issue[] = [];
    const refIds = found.filter(f => f.kind === "ref" || f.kind === "link").map(f => {
      if(f.kind === "link") return { ...f, ...(f.value as LinkTarget) };
      const s = f.schema as RefSchema;
      return { ...f, id: s.to ? f.value as string : (f.value as { id: string }).id, type: undefined };
    });
    const types = new Map<string, string>();
    for(const chunk of chunks([...new Set(refIds.map(r => r.id))])) {
      const rows = await this.orm.selectDistinct({ id: documents.id, type: documents.type }).from(documents).where(inArray(documents.id, chunk));
      for(const row of rows) types.set(row.id, row.type);
    }
    for(const ref of refIds) {
      const actual = types.get(ref.id);
      if(ref.kind === "link") {
        // A link names the document's type too; it must still be that type.
        if(!actual || actual !== ref.type) issues.push({ path: ref.path, message: "The linked document does not exist" });
        else if(!(ref.schema as LinkSchema).to && !this.hasUrl(actual)) {
          issues.push({ path: ref.path, message: `${this.config.collections?.[actual]?.label ?? actual} documents have no address on the site, so they can't be linked to` });
        }
        continue;
      }
      const expected = (ref.schema as RefSchema).to;
      if(!actual) issues.push({ path: ref.path, message: "Referenced document does not exist" });
      else if(expected && actual !== expected) issues.push({ path: ref.path, message: `Must reference a ${expected}` });
    }
    const sectionLinks = found.filter(f => f.anchor && sectionTarget(f) && types.get(sectionTarget(f)!.id) === sectionTarget(f)!.type);
    issues.push(...await this.checkLinkSections(sectionLinks, self, self ? sectionIds(schema, value) : undefined));
    const assets = found.filter(f => f.kind === "asset");
    const rows = new Map<string, AssetRow>();
    for(const chunk of chunks([...new Set(assets.map(a => (a.value as { asset: string }).asset))])) {
      const found = await this.assetsByIds(chunk);
      for(const row of found) rows.set(row.id, row);
    }
    for(const asset of assets) {
      const row = rows.get((asset.value as { asset: string }).asset);
      if(!row) {
        issues.push({ path: asset.path, message: "Asset does not exist" });
        continue;
      }
      const message = checkAsset(asset.schema as AssetSchema, row.mime, row.size, JSON.parse(row.meta));
      if(message) issues.push({ path: asset.path, message });
    }
    return issues;
  },

  /**
   * References with `where` must point at a document that matches it, as that document is now: worked out on
   * every check rather than stored, so a reference is flagged as soon as its target stops matching (a town's
   * state changes) and stops being flagged when it matches again. Missing targets are `checkReferences`' issue.
   */
  async checkWhere(this: Engine, schema: AnySchema, value: unknown, locale: string): Promise<Issue[]> {
    if(!hasWhere(schema)) return [];
    // Fields whose `when` doesn't hold aren't checked or published, so neither are their references.
    const refs = findReferences(schema, stripInactive(schema, value)).filter(f => f.kind === "ref" && (f.schema as RefSchema).where && (f.schema as RefSchema).to);
    if(refs.length === 0) return [];
    const copies = await this.whereCopies(refs.map(ref => ref.value as string), locale);
    const issues: Issue[] = [];
    for(const ref of refs) {
      const s = ref.schema as RefSchema;
      const copy = copies.get(ref.value as string);
      if(!copy || copy.type !== s.to || matches(s.where!, copy.data)) continue;
      const shape = this.config.schemas[s.to!] ? getSchema(this.config, s.to!).shape : undefined;
      issues.push({ path: ref.path, message: `“${this.titleOf(s.to!, copy.data)}” can't go here: only ${s.to} documents where ${describeCondition(s.where!, shape)}` });
    }
    return issues;
  },

  /**
   * Links to a section of a document whose blocks have IDs must name one of its sections: in its live copy or
   * anyone's unpublished changes, in any language. Documents of a type that can't have sections (pages from
   * templates) take any section ID; one whose type can have sections but has none yet refuses every ID. A section ID the writing document's links already had is kept, so a section renamed since
   * doesn't stop unrelated edits saving; the editor warns about those links instead.
   */
  async checkLinkSections(this: Engine, links: FoundReference[], self?: string, own?: Set<string>): Promise<Issue[]> {
    const checked = links.filter(link => hasSections(getSchema(this.config, sectionTarget(link)!.type)));
    if(!checked.length) return [];
    const sections = await this.sectionsAnywhere(checked.map(link => sectionTarget(link)!));
    let kept: Set<string> | undefined;
    const issues: Issue[] = [];
    for(const link of checked) {
      const target = sectionTarget(link)!;
      const ids = sections.get(targetKey(target)) ?? new Set<string>();
      // A link to a section of the page it's on can name a section added in this same edit.
      if(target.id === self) for(const id of own ?? []) ids.add(id);
      if(ids.has(link.anchor!)) continue;
      kept ??= self ? await this.storedAnchors(self) : new Set();
      if(kept.has(`${targetKey(target)}#${link.anchor}`)) continue;
      const known = [...ids].slice(0, 8).map(id => `#${id}`).join(", ");
      issues.push({
        path: [...link.path.slice(0, -1), "anchor"],
        message: ids.size ? `That page has no section #${link.anchor}. Its sections: ${known}${ids.size > 8 ? ", …" : ""}` : `That page has no section #${link.anchor}: none of its blocks has a Section ID yet`
      });
    }
    return issues;
  },

  /**
   * The copy of each document `where` is checked against: its live copy in `locale`, else in the default
   * locale; for a document never published, its unpublished changes (yours first, else the newest).
   */
  async whereCopies(this: Engine, ids: string[], locale: string): Promise<Map<string, { type: string, data: DocumentData }>> {
    const out = new Map<string, { type: string, data: DocumentData }>();
    for(const chunk of chunks([...new Set(ids)], MAX_PARAMS - 3)) {
      const rows = await all<{ id: string, type: string, locale: string, data: string | null }>(this.db,
        `SELECT d.id, d.type, d.locale, COALESCE(d.published,
            (SELECT b.data FROM vibe_branches b WHERE b.id = d.id AND b.locale = d.locale ORDER BY b.owner = ? DESC, b.updated_at DESC LIMIT 1)) AS data
          FROM vibe_documents d WHERE d.id IN (${chunk.map(() => "?").join(", ")}) AND d.locale IN (?, ?)`,
        [this.owner, ...chunk, locale, this.defaultLocale]);
      for(const row of rows) {
        if(!row.data || (out.has(row.id) && row.locale !== locale)) continue;
        out.set(row.id, { type: row.type, data: JSON.parse(row.data) as DocumentData });
      }
    }
    return out;
  },

  /** The section IDs of documents in every copy of them: live and anyone's unpublished changes, in any language. */
  async sectionsAnywhere(this: Engine, targets: readonly LinkTarget[]): Promise<Map<string, Set<string>>> {
    const out = new Map<string, Set<string>>();
    const ids = [...new Set(targets.map(t => t.id))];
    for(const chunk of chunks(ids, Math.floor(MAX_PARAMS / 2))) {
      const marks = chunk.map(() => "?").join(", ");
      const rows = await all<{ id: string, type: string, data: string | null }>(this.db,
        `SELECT id, type, published AS data FROM vibe_documents WHERE id IN (${marks})
          UNION ALL SELECT b.id, d.type, b.data FROM vibe_branches b JOIN vibe_documents d ON d.id = b.id AND d.locale = b.locale WHERE b.id IN (${marks})`,
        [...chunk, ...chunk]);
      for(const row of rows) {
        if(!row.data || !(row.type in this.config.schemas)) continue;
        const key = targetKey(row);
        const set = out.get(key) ?? new Set<string>();
        for(const id of sectionIds(getSchema(this.config, row.type), parseCopy(getSchema(this.config, row.type), row.data))) set.add(id);
        out.set(key, set);
      }
    }
    return out;
  },

  /** `type/id#anchor` for every link with a section in any stored copy of a document. */
  async storedAnchors(this: Engine, id: string): Promise<Set<string>> {
    const rows = await all<{ type: string, data: string | null }>(this.db,
      `SELECT type, published AS data FROM vibe_documents WHERE id = ?
        UNION ALL SELECT d.type, b.data FROM vibe_branches b JOIN vibe_documents d ON d.id = b.id AND d.locale = b.locale WHERE b.id = ?`,
      [id, id]);
    const out = new Set<string>();
    for(const row of rows) {
      if(!row.data || !(row.type in this.config.schemas)) continue;
      const schema = getSchema(this.config, row.type);
      for(const found of findReferences(schema, parseCopy(schema, row.data))) {
        const target = sectionTarget(found);
        if(target && found.anchor) out.add(`${targetKey(target)}#${found.anchor}`);
      }
    }
    return out;
  },

  /**
   * Who already has items of an `exclusive` field: for each item, the other document of `type` whose live copy
   * lists it in `key`, in this locale. Unpublished changes don't count: an item is taken once it's published.
   */
  async exclusiveOwners(this: Engine, type: string, key: string, locale: string, except: string | null, items: string[]): Promise<Map<string, { id: string, title: string }>> {
    const owners = new Map<string, { id: string, title: string }>();
    const indexed = await this.linkIndex.ready(this.scope.ctx);
    // The list's items are refs at `[key, index]`.
    const prefix = `${JSON.stringify([key]).slice(0, -1)},`;
    for(const chunk of chunks([...new Set(items)], MAX_PARAMS - 6)) {
      const marks = chunk.map(() => "?").join(", ");
      const rows = indexed
        ? await all<{ item: string, id: string, published: string }>(this.db,
          `SELECT l.to_id AS item, o.id, o.published FROM vibe_links l JOIN vibe_documents o ON o.id = l.from_id AND o.locale = l.from_locale
            WHERE l.to_id IN (${marks}) AND l.kind = 'ref' AND l.copy = '${LIVE_COPY}' AND l.from_type = ? AND l.from_locale = ? AND l.from_id != ?
              AND substr(l.path, 1, ?) = ? AND o.published IS NOT NULL
            ORDER BY o.published_at`,
          [...chunk, type, locale, except ?? "", prefix.length, prefix])
        : await all<{ item: string, id: string, published: string }>(this.db,
          `SELECT j.value AS item, o.id, o.published FROM vibe_documents o, json_each(o.published, ${jsonPath([key])}) j
            WHERE o.type = ? AND o.locale = ? AND o.id != ? AND o.published IS NOT NULL AND j.value IN (${marks})
            ORDER BY o.published_at`,
          [type, locale, except ?? "", ...chunk]);
      for(const row of rows) {
        if(!owners.has(row.item)) owners.set(row.item, { id: row.id, title: this.titleOf(type, JSON.parse(row.published) as DocumentData) });
      }
    }
    return owners;
  },

  /** `exclusive` lists: an item can't be in this document's list while it's in another document's live one. */
  async checkExclusive(this: Engine, schema: ObjectSchema, type: string, id: string, locale: string, doc: DocumentData): Promise<Issue[]> {
    const issues: Issue[] = [];
    for(const { key } of exclusiveFields(schema)) {
      const items = doc[key];
      if(!Array.isArray(items) || !applies(schema.shape[key]!, doc)) continue;
      const ids = items.filter((item): item is string => typeof item === "string" && item !== "");
      if(ids.length === 0) continue;
      const owners = await this.exclusiveOwners(type, key, locale, id, ids);
      items.forEach((item, i) => {
        const owner = typeof item === "string" ? owners.get(item) : undefined;
        if(owner) issues.push({ path: [key, i], message: `Already in “${owner.title}”: it can only be in one. Remove it there first` });
      });
    }
    return issues;
  },

  /**
   * Fails the batch it's in if, by then, another document's live copy has an item of this document's live
   * `exclusive` lists. It runs after the live copy is written, in the same batch, which D1 runs as one
   * transaction: of two documents published at once with the same item, the second batch sees the first's copy
   * and rolls back. SQLite only raises errors in triggers, so it fails by inserting NULL into a NOT NULL column.
   */
  exclusiveGuards(this: Engine, schema: ObjectSchema, id: string, locale: string): Array<BatchItem<"sqlite">> {
    return exclusiveFields(schema).map(({ key }) => {
      const path = sql.raw(jsonPath([key]));
      return this.orm.run(sql`INSERT INTO vibe_meta (key, value) SELECT 'exclusive_conflict', NULL WHERE EXISTS (
        SELECT 1 FROM vibe_documents me, json_each(me.published, ${path}) mine, vibe_documents o, json_each(o.published, ${path}) theirs
        WHERE me.id = ${id} AND me.locale = ${locale} AND o.type = me.type AND o.locale = me.locale AND o.id != me.id
          AND o.published IS NOT NULL AND theirs.value = mine.value)`) as unknown as BatchItem<"sqlite">;
    });
  },

  /**
   * Issues that come from other documents and can appear without this one changing: references whose target
   * no longer matches their `where`, and `exclusive` items another document has since published. Returned with
   * the document, so editors and agents see them when they open it.
   */
  async relationIssues(this: Engine, schema: ObjectSchema, type: string, id: string, locale: string, doc: DocumentData): Promise<Issue[]> {
    if(!hasWhere(schema) && exclusiveFields(schema).length === 0) return [];
    return [...await this.checkWhere(schema, doc, locale), ...await this.checkExclusive(schema, type, id, locale, doc)];
  },

  /**
   * What a reference field's picker offers: documents of its target type matching its `where` (as `where` is
   * checked), newest first or best matches for `search`, each with its title and status, and for an `exclusive`
   * list the document that already has it (`owner`). `field` is the field's path, like `services` or
   * `regions.fl.towns`; `id` the document being edited, which never owns its own items.
   */
  async referenceChoices(this: Engine, input: { type: string, field: string, id?: string, target?: string, locale?: string, search?: string, limit?: number }) {
    const schema = getSchema(this.config, input.type);
    const locale = this.locale(input.locale);
    const path = input.field.split(".").filter(Boolean);
    let field = path.length ? schemaAt(schema, path) : undefined;
    if(field) field = unwrapOptional(field);
    if(field?.type === "array") field = unwrapOptional((field as ArraySchema).item);
    if(!field || field.type !== "ref") throw new HttpError(400, `"${input.field}" is not a reference field of "${input.type}"`);
    const ref = field as RefSchema;
    const target = ref.to ?? input.target;
    if(!target) throw new HttpError(400, "Name the content type to choose from: `target`");
    if(ref.to && input.target && input.target !== ref.to) throw new HttpError(400, `"${input.field}" references ${ref.to} documents`);
    // Owners are documents of `type`, named by title, so reading them needs that type too.
    require(this.state, this.scope.session, { action: "read", type: input.type });
    require(this.state, this.scope.session, { action: "read", type: target });
    getSchema(this.config, target);
    const source = this.source(target, locale, true);
    // `where` reads each document as `checkWhere` does: live, else unpublished changes.
    const filter = new SqlBuilder("COALESCE(c.published, c.draft)");
    const where = filter.where(ref.where ? whereQuery(ref.where) : undefined);
    const search = new SqlBuilder("c.draft");
    const matching = searchWords(input.search ?? "").length ? search.where({ op: "fulltext", value: input.search! }) : "1";
    const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
    const rows = await all<{ id: string }>(this.db,
      `SELECT c.id FROM ${source.sql} c WHERE ${where} AND ${matching} ORDER BY c.updated_at DESC, c.id LIMIT ?`,
      [...source.params, ...filter.params, ...search.params, limit]);
    const ids = rows.map(row => row.id);
    const docs = ids.length ? await this.find(target, { where: { op: "in", path: ["id"], values: ids }, locale, limit }, true) : [];
    const key = path[0]!;
    const exclusive = ref.to !== undefined && path.length <= 2 && exclusiveFields(schema).some(f => f.key === key);
    const owners = exclusive && ids.length ? await this.exclusiveOwners(input.type, key, locale, input.id ?? null, ids) : new Map<string, { id: string, title: string }>();
    return {
      results: ids.flatMap(id => docs.filter(doc => doc.id === id)).map(doc => ({
        id: doc.id,
        type: target,
        title: this.titleOf(target, doc),
        status: doc.$meta.status,
        owner: owners.get(doc.id) ?? null
      }))
    };
  }
};
