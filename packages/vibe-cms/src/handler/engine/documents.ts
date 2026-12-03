import { getSchema, HttpError } from "../../config.ts";
import type { Order, Condition } from "../../query/index.ts";
import type { DocumentData, ObjectSchema, TextSchema } from "../../schema/types.ts";
import { validate, type Issue } from "../../schema/validate/index.ts";
import { describeCondition, inactiveFields, stripInactive } from "../../schema/conditions.ts";
import { exclusiveFields, hasWhere } from "../../schema/lists.ts";
import { sectionIssues } from "../../sections.ts";
import type { Session, WriteAction } from "../../server/index.ts";
import { can, require } from "../auth.ts";
import { and, desc, eq } from "drizzle-orm";
import { branches, documents, schedules, versions, type BranchRow, type DocumentRow } from "../../db/schema.ts";
import { assignKeys, deepEqual } from "../../changes/index.ts";
import { all, first, newId } from "../db.ts";
import type { HookArgs } from "../plugins.ts";
import { ftsQuery, searchWords } from "../sql.ts";
import { isPositionKey, positionBetween, positionsAfter } from "../position.ts";
import { checkUses, findUses, readsVariables, VARIABLES_ID, VARIABLES_TYPE, VariableResolver } from "../../variables/index.ts";
import type { PendingBranch } from "./publish.ts";
import { iso, documentStatus, parseCopy, workingColumns, type WorkingRow } from "./rows.ts";
import { mightUseVariables } from "../../variables/index.ts";
import { unwrapOptional } from "../../schema/builders.ts";
import type { Engine } from "./index.ts";

/** Where a search hit the body, words between \u0001 and \u0002. */
const SNIPPET = "snippet(vibe_search, 4, char(1), char(2), '…', 12)";

/** A search hit's body excerpt, or null when its title already shows every word matched. */
function bodyExcerpt(row: { title: string | null, excerpt: string | null }, query: string): string | null {
  const titleWords = searchWords(row.title ?? "");
  const inTitle = searchWords(query).every(word => titleWords.some(t => t.startsWith(word)));
  return inTitle || !row.excerpt?.includes("\u0001") ? null : row.excerpt;
}

/** One document in one language, as the editor works on it. */
export interface DocumentState {
  id: string,
  type: string,
  locale: string,
  exists: boolean,
  locales: Array<{ locale: string, status: "draft" | "published" | "changed", updatedAt: string }>,
  /** Your working copy: your branch, else the live copy, else (before the first publish) the newest branch. */
  draft: DocumentData | null,
  published: DocumentData | null,
  status: "draft" | "published" | "changed" | null,
  publishedVer: number | null,
  /** The published version your copy started from. Pass it back as `baseVer` with your first save. */
  baseVer: number | null,
  /** Whether you have unpublished changes of your own. */
  mine: boolean,
  /** Everyone with unpublished changes, you included, newest first. */
  pending: PendingBranch[],
  createdAt: string | null,
  /** When you last saved your branch, 0 when you have none. Pass it back as `baseUpdatedAt`. */
  updatedAt: number | null,
  /** The last save to anyone's branch, or the last publish. */
  editedAt: string | null,
  updatedBy: string | null,
  publishedAt: string | null,
  schedules: Array<{ action: "publish" | "unpublish", runAt: string, ver: number | null, createdBy: string, redirect: boolean }>,
  fallback: DocumentData | null,
  issues?: Issue[]
}

/**
 * Notes for a write that set fields whose `when` doesn't hold (changed them from the copy it started from): they're
 * kept in the draft, but not checked or published. The editor hides them, so only agents and API writes get these.
 */
function ignoredWrites(schema: ObjectSchema, previous: DocumentData, doc: DocumentData): Issue[] {
  return inactiveFields(schema, doc)
    .filter(field => !deepEqual(valueAtPath(previous, field.path), valueAtPath(doc, field.path)))
    .map(field => ({
      path: field.path,
      message: `Ignored: this field only applies when ${describeCondition(field.condition, field.shape)}. The value is kept in the draft but not checked or published.`
    }));
}

function valueAtPath(value: unknown, path: Array<string | number>): unknown {
  let current = value;
  for(const key of path) {
    if(typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string | number, unknown>)[key];
  }
  return current;
}

/** Top-level fields whose value differs, for the activity log: which fields changed, never what to. */
function changedFields(before: DocumentData, after: DocumentData): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key])).slice(0, 50);
}

/** The editor's documents: reading one, listing and searching them, saving, and putting them in order. */
export const documentsMethods = {
  async getRow(this: Engine, id: string, locale: string): Promise<DocumentRow | null> {
    return (await this.orm.select().from(documents).where(and(eq(documents.id, id), eq(documents.locale, locale))).limit(1))[0] ?? null;
  },

  /** Every locale of a document, with this reader's working copy. */
  async workingRows(this: Engine, id: string): Promise<WorkingRow[]> {
    return all<WorkingRow>(this.db, `SELECT ${workingColumns()} FROM vibe_documents d WHERE d.id = ?`, [this.owner, id]);
  },

  /** A document's branches in one locale, most recently saved first. */
  async branchRows(this: Engine, id: string, locale: string): Promise<BranchRow[]> {
    return this.orm.select().from(branches).where(and(eq(branches.id, id), eq(branches.locale, locale))).orderBy(desc(branches.updated_at));
  },

  /** The full editing state of one document in one locale. */
  async getDocument(this: Engine, type: string, id: string, localeInput?: string): Promise<DocumentState> {
    const locale = this.locale(localeInput);
    require(this.state, this.scope.session, { action: "read", type });
    const rows = (await this.workingRows(id)).filter(r => r.type === type);
    if(rows.length === 0) throw new HttpError(404, "Document not found");
    const schema = getSchema(this.config, type);
    const row = rows.find(r => r.locale === locale);
    // The editor shows text a link field read (`fromText`) as the link saving it will store.
    const copies = await this.matchTextLinks(schema, [row?.draft ? parseCopy(schema, row.draft) : null, row?.published ? parseCopy(schema, row.published) : null], locale, true);
    const scheduled = await this.orm.select().from(schedules).where(and(eq(schedules.id, id), eq(schedules.locale, locale)));
    const open = row ? await this.branchRows(id, locale) : [];
    const own = open.find(b => b.owner === this.owner);
    const fallback = rows.find(r => r.locale === this.defaultLocale) ?? rows[0]!;
    return {
      id,
      type,
      locale,
      exists: Boolean(row),
      locales: rows.map(r => ({ locale: r.locale, status: documentStatus(r), updatedAt: iso(r.updated_at)! })),
      draft: copies[0] ?? null,
      published: copies[1] ?? null,
      status: row ? documentStatus(row) : null,
      publishedVer: row?.published_ver ?? null,
      baseVer: own ? own.base_ver : row?.published_ver ?? null,
      mine: Boolean(own),
      pending: open.map(b => ({ owner: b.owner, name: b.owner_name, via: b.via, updatedAt: iso(b.updated_at)! })),
      createdAt: iso(row?.created_at ?? null),
      updatedAt: row ? own?.updated_at ?? 0 : null,
      editedAt: iso(row?.updated_at ?? null),
      updatedBy: row?.updated_by ?? null,
      publishedAt: iso(row?.published_at ?? null),
      schedules: scheduled.map(s => ({ action: s.action, runAt: iso(s.run_at)!, ver: s.ver, createdBy: s.created_by, redirect: s.redirect === 1 })),
      // Lets a translator start from the default locale's copy.
      fallback: row ? null : JSON.parse(fallback.draft ?? "{}"),
      // Problems other documents caused since this one was saved: a `where` target that changed, an `exclusive` item taken.
      ...(row?.draft && (hasWhere(schema) || exclusiveFields(schema).length)
        ? { issues: await this.relationIssues(schema, type, id, locale, parseCopy(schema, row.draft)) }
        : {})
    };
  },

  /**
   * Lists documents for the editor: drafts, with status. With `search`, only full-text matches, plus
   * `all` (the unfiltered count) and an excerpt for each match the title doesn't explain.
   */
  async listDocuments(this: Engine, type: string, args: { locale?: string, search?: string, limit?: number, offset?: number, orderBy?: Order[], status?: string }) {
    require(this.state, this.scope.session, { action: "read", type });
    const searching = searchWords(args.search ?? "").length > 0;
    const where: Condition = { op: "and", conditions: searching ? [{ op: "fulltext", value: args.search! }] : [] };
    const limit = args.limit ?? 50;
    let docs;
    if(searching && !args.orderBy?.length) {
      // Best matches first: rank in the index, then load that page. A document counts in the locale
      // shown or, untranslated, the default one, as `find` falls back.
      const offset = Math.max(args.offset ?? 0, 0);
      const ranked = await all<{ id: string }>(this.db,
        `SELECT id FROM vibe_search WHERE vibe_search MATCH ? AND type = ? AND locale IN (?, ?)
          ORDER BY bm25(vibe_search, 0, 0, 0, 10, 1), id LIMIT ?`,
        // At most two rows per document, so twice the page covers it.
        [ftsQuery(args.search!), type, this.locale(args.locale), this.defaultLocale, (offset + limit) * 2]);
      const ids = [...new Set(ranked.map(row => row.id))].slice(offset, offset + limit);
      const found = ids.length ? await this.find(type, { where: { op: "in", path: ["id"], values: ids }, locale: args.locale, limit }, true) : [];
      docs = ids.flatMap(id => found.filter(doc => doc.id === id));
    } else {
      docs = await this.find(type, { where, locale: args.locale, limit, offset: args.offset, orderBy: args.orderBy }, true);
    }
    const total = await this.count(type, { where, locale: args.locale }, true);
    if(!searching) return { docs, total, all: total, excerpts: {} };
    const unfiltered = await this.count(type, { locale: args.locale }, true);
    const excerpts: Record<string, string> = {};
    if(docs.length) {
      const rows = await all<{ id: string, title: string | null, excerpt: string | null }>(this.db,
        `SELECT id, title, ${SNIPPET} AS excerpt FROM vibe_search
          WHERE vibe_search MATCH ? AND id IN (${docs.map(() => "?").join(", ")}) AND locale IN (?, ?)
          ORDER BY locale = ? DESC`,
        [ftsQuery(args.search!), ...docs.map(doc => doc.id), this.locale(args.locale), this.defaultLocale, this.locale(args.locale)]);
      for(const row of rows) {
        const excerpt = bodyExcerpt(row, args.search!);
        if(excerpt && !(row.id in excerpts)) excerpts[row.id] = excerpt;
      }
    }
    return { docs, total, all: unfiltered, excerpts };
  },

  /**
   * Full-text search over every content type the session can read, in one locale, best matches first.
   * Each word matches as a prefix, so results follow typing. Titles weigh more than body text; the
   * excerpt shows where the body matched, between \u0001 and \u0002, when the title didn't.
   */
  async searchDocuments(this: Engine, args: { query: string, locale?: string, limit?: number }) {
    const locale = this.locale(args.locale);
    if(!this.scope.trusted && !this.scope.session) throw new HttpError(401, "Sign in required");
    const types = Object.keys(this.config.schemas).filter(type => type !== VARIABLES_TYPE && ((this.scope.trusted && !this.scope.session) || can(this.state, this.scope.session, { action: "read", type })));
    if(!types.length || !searchWords(args.query).length) return { results: [] };
    const rows = await all<{ id: string, type: string, title: string | null, excerpt: string | null }>(this.db,
      `SELECT id, type, title, ${SNIPPET} AS excerpt FROM vibe_search
        WHERE vibe_search MATCH ? AND locale = ? AND type IN (${types.map(() => "?").join(", ")})
        ORDER BY bm25(vibe_search, 0, 0, 0, 10, 1) LIMIT ?`,
      [ftsQuery(args.query), locale, ...types, Math.min(Math.max(args.limit ?? 20, 1), 50)]);
    return {
      results: rows.map(row => ({ id: row.id, type: row.type, title: row.title, excerpt: bodyExcerpt(row, args.query) }))
    };
  },

  /**
   * Saves to the caller's branch: their candidate for publishing. A branch that ends up the same as live
   * is removed, since it has nothing to publish. `baseVer` is the published version the data started
   * from, when the caller has no branch yet; the current one when omitted.
   */
  async save(this: Engine, input: {
    type: string,
    id?: string,
    locale?: string,
    data: unknown,
    baseUpdatedAt?: number,
    baseVer?: number | null,
    publish?: boolean
  }) {
    const schema = getSchema(this.config, input.type);
    const locale = this.locale(input.locale);
    const session = this.writer({ action: "write", type: input.type, locale });
    if(input.publish) this.writer({ action: "publish", type: input.type, locale });
    // The variables document is one per site, always under the same ID.
    if(input.type === VARIABLES_TYPE && input.id !== undefined && input.id !== VARIABLES_ID) throw new HttpError(400, `The variables document's ID is always "${VARIABLES_ID}"`);
    const id = input.id ?? (input.type === VARIABLES_TYPE ? VARIABLES_ID : newId("doc"));
    if(input.id && !/^[\w-]{1,64}$/.test(input.id)) throw new HttpError(400, "Invalid document ID");
    const existing = input.id ? await this.getRow(id, locale) : null;
    if(existing && existing.type !== input.type) throw new HttpError(409, "Document ID belongs to another type");
    if(input.id && !existing) {
      const other = (await this.orm.select({ type: documents.type }).from(documents).where(eq(documents.id, id)).limit(1))[0];
      if(other && other.type !== input.type) throw new HttpError(409, "Document ID belongs to another type");
    }
    const open = existing ? await this.branchRows(id, locale) : [];
    const own = open.find(b => b.owner === this.owner);
    // Only you write your branch, so this catches your own other tab, or an agent working as you.
    if(existing && input.baseUpdatedAt !== undefined && (own?.updated_at ?? 0) !== input.baseUpdatedAt) {
      throw new HttpError(409, "You saved this document somewhere else since you opened it. Reload to see that version.", {
        updatedAt: own?.updated_at ?? 0,
        updatedBy: this.owner
      });
    }
    const action: WriteAction = existing ? "update" : "create";
    // A new document goes to the end of an ordered collection; a new translation takes its document's place.
    const position = existing ? undefined : await this.newPosition(input.type, id);
    const { doc, issues } = await this.prepare(schema, input.type, id, locale, action, input.data, session);
    if(input.publish && issues.length) throw new HttpError(422, "Validation failed", { issues });
    assignKeys(schema, doc, () => newId("blk"));
    // Strictly increasing, so `baseUpdatedAt` always detects a concurrent edit.
    const now = Math.max(Date.now(), (existing?.updated_at ?? 0) + 1, (own?.updated_at ?? 0) + 1);
    const data = JSON.stringify(doc);
    const updatedBy = session?.sub ?? null;
    const base = own ? { ver: own.base_ver, data: own.base } : await this.branchBase(existing, open, input.baseVer);
    const previous = own?.data ?? base.data;
    this.note({ id, locale, fields: changedFields(previous ? JSON.parse(previous) as DocumentData : {}, doc) });
    const ownBranch = and(eq(branches.id, id), eq(branches.locale, locale), eq(branches.owner, this.owner));
    const unchanged = Boolean(existing?.published && deepEqual(doc, parseCopy(schema, existing.published)));
    await this.batch([
      existing
        ? this.orm.update(documents).set({ schema_hash: this.state.schemaHash, updated_at: now, updated_by: updatedBy })
          .where(and(eq(documents.id, id), eq(documents.locale, locale)))
        : this.orm.insert(documents).values({ id, type: input.type, locale, schema_hash: this.state.schemaHash, created_at: now, updated_at: now, updated_by: updatedBy, position }),
      unchanged
        ? this.orm.delete(branches).where(ownBranch)
        : this.orm.insert(branches)
          .values({ id, locale, owner: this.owner, owner_name: this.ownerName, base_ver: base.ver, base: base.data, data, via: this.activityScope.via, created_at: now, updated_at: now })
          .onConflictDoUpdate({
            target: [branches.id, branches.locale, branches.owner],
            set: { data, owner_name: this.ownerName, via: this.activityScope.via, updated_at: now }
          }),
      ...existing ? [] : this.linkCopy(input.type, { id, locale, owner: null }, null),
      ...this.linkCopy(input.type, { id, locale, owner: this.owner }, unchanged ? null : data)
    ]);
    this.afterWrite({ type: input.type, id, locale, action, valid: issues.length === 0, doc });
    const ignored = ignoredWrites(schema, previous ? JSON.parse(previous) as DocumentData : {}, doc);
    if(input.publish) {
      const published = await this.publish(input.type, id, locale, { branches: [this.owner] });
      return ignored.length ? { ...published, issues: [...published.issues, ...ignored] } : published;
    }
    return { ...(await this.getDocument(input.type, id, locale)), issues: [...issues, ...ignored] };
  },

  /**
   * Where a new branch starts: the published version the caller read (`baseVer`), else the live copy.
   * Before the first publish, the newest branch, so people build on what's there.
   */
  async branchBase(this: Engine, existing: DocumentRow | null, open: BranchRow[], baseVer: number | null | undefined): Promise<{ ver: number | null, data: string | null }> {
    if(!existing) return { ver: null, data: null };
    if(existing.published === null) return { ver: null, data: open[0]?.data ?? null };
    if(typeof baseVer === "number" && baseVer !== existing.published_ver) {
      const read = (await this.orm.select({ data: versions.data }).from(versions)
        .where(and(eq(versions.id, existing.id), eq(versions.locale, existing.locale), eq(versions.ver, baseVer))).limit(1))[0];
      if(read) return { ver: baseVer, data: read.data };
    }
    return { ver: existing.published_ver, data: existing.published };
  },

  /** Runs the write pipeline: beforeValidate → validate + integrity → beforeWrite. */
  async prepare(
    this: Engine,
    schema: ObjectSchema,
    type: string,
    id: string,
    locale: string,
    action: WriteAction,
    data: unknown,
    session: Session | null,
    dryRun = false
  ) {
    const hookInput = { type, id, locale, action, session: session ?? undefined, ...(dryRun ? { dryRun } : {}) };
    const input = { doc: structuredClone((data ?? {}) as DocumentData) };
    await this.state.plugins.transform("content.beforeValidate", hookInput, input);
    // Text is checked as it will read, with the writer's draft variable values filled in. Only documents
    // that could use a variable load them.
    let resolver: VariableResolver | undefined;
    const variablesFor = async (doc: unknown) => {
      if(!resolver && type !== VARIABLES_TYPE && mightUseVariables(JSON.stringify(doc) ?? "")) resolver = await this.variableResolver(locale, true);
      const current = resolver;
      return {
        options: current ? { text: (value: string, field: TextSchema) => (readsVariables(field) ? current.text(value) : value) } : {},
        check: (value: DocumentData) => (current ? checkUses(this.config, findUses(schema, value, current.registry)) : [])
      };
    };
    const before = await variablesFor(input.doc);
    const first = validate<DocumentData>(schema, input.doc, before.options);
    const valid = first.issues.length === 0
      && before.check(first.value).length === 0
      && (await this.checkReferences(schema, first.value, id)).length === 0
      && sectionIssues(schema, first.value).length === 0;
    const output = { type, valid, doc: first.value } as HookArgs<"content.beforeWrite">[1];
    try {
      await this.state.plugins.transform("content.beforeWrite", { ...hookInput, valid }, output);
    } catch (error) {
      if(error instanceof HttpError) throw error;
      throw new HttpError(422, (error as Error).message || "Rejected by a plugin");
    }
    // Plugins may only set fields the schema declares; validate their output too.
    const after = await variablesFor(output.doc);
    const result = validate<DocumentData>(schema, output.doc, after.options);
    const issues = [
      ...result.issues,
      ...after.check(result.value),
      ...await this.checkReferences(schema, result.value, id),
      ...await this.checkWhere(schema, result.value, locale),
      ...await this.checkExclusive(schema, type, id, locale, result.value),
      ...await this.checkUnique(schema, type, id, locale, result.value),
      ...this.checkPagePath(type, result.value),
      ...sectionIssues(schema, result.value)
    ];
    // Fields whose `when` doesn't hold stay in drafts but never reach the live copy.
    return { doc: action === "publish" ? stripInactive(schema, result.value) : result.value, issues };
  },

  /** Whether the collection is `ordered: true`: dragged into order, which is its default sort. */
  isOrdered(this: Engine, type: string): boolean {
    return Boolean(this.config.collections[type]?.ordered);
  },

  /** The position a new document (or translation) of `type` takes: its other rows', else after the last. Null when not ordered. */
  async newPosition(this: Engine, type: string, id: string): Promise<string | null> {
    if(!this.isOrdered(type)) return null;
    const own = await first<{ position: string | null }>(this.db, "SELECT position FROM vibe_documents WHERE id = ? AND position IS NOT NULL LIMIT 1", [id]);
    if(own?.position) return own.position;
    return positionBetween(await this.lastPosition(type), null);
  },

  async lastPosition(this: Engine, type: string): Promise<string | null> {
    const row = await first<{ position: string | null }>(this.db, "SELECT MAX(position) AS position FROM vibe_documents WHERE type = ?", [type]);
    return row?.position ?? null;
  },

  /** Where a document coming back from the trash goes: where it was if no other document holds that place now, else last. */
  async restoredPosition(this: Engine, type: string, id: string, was: string | null): Promise<string | null> {
    if(!this.isOrdered(type)) return was;
    const own = await first<{ position: string | null }>(this.db, "SELECT position FROM vibe_documents WHERE id = ? AND position IS NOT NULL LIMIT 1", [id]);
    if(own?.position) return own.position;
    if(isPositionKey(was) && !(await first(this.db, "SELECT 1 FROM vibe_documents WHERE type = ? AND position = ? LIMIT 1", [type, was]))) return was;
    return positionBetween(await this.lastPosition(type), null);
  },

  /**
   * Moves a document of an ordered collection to just before or after another. Writes only the moved
   * document's position, on all its locale rows, unless the collection has documents without a valid,
   * distinct position (made before it was ordered), which are numbered once in their current order first.
   * The order is live at once: it isn't content, so it leaves nothing to publish and clashes with no edit.
   */
  async reorder(this: Engine, type: string, id: string, target: { before?: string, after?: string }) {
    getSchema(this.config, type);
    this.writer({ action: "publish", type });
    if(!this.isOrdered(type)) throw new HttpError(400, `"${type}" isn't ordered. Set \`ordered: true\` on the collection to order its documents.`);
    const otherId = target.before ?? target.after;
    if(!otherId || (target.before && target.after)) throw new HttpError(400, "Give exactly one of `before` and `after`: the document this one goes next to");
    if(otherId === id) throw new HttpError(400, "A document can't move next to itself");
    // One row per document: they share a position across locales. The unpositioned order matches the list's (sql.ts).
    let rows = await all<{ id: string, position: string | null }>(this.db,
      `SELECT id, MAX(position) AS position, MIN(created_at) AS created_at, MIN(rowid) AS seq FROM vibe_documents WHERE type = ? GROUP BY id
        ORDER BY position IS NULL, position, created_at, seq`, [type]);
    if(!rows.some(row => row.id === id)) throw new HttpError(404, "Document not found");
    if(!rows.some(row => row.id === otherId)) throw new HttpError(404, `No ${type} document "${otherId}" to move next to`);
    const statements = [];
    const valid = rows.every((row, i) => isPositionKey(row.position) && (i === 0 || rows[i - 1]!.position! < row.position));
    if(!valid) {
      // Number every document in its current order, once.
      const keys = positionsAfter(null, rows.length);
      rows = rows.map((row, i) => ({ ...row, position: keys[i]! }));
      statements.push(...rows.filter(row => row.id !== id).map(row => this.orm.update(documents).set({ position: row.position }).where(eq(documents.id, row.id))));
    }
    const rest = rows.filter(row => row.id !== id);
    const at = rest.findIndex(row => row.id === otherId) + (target.after ? 1 : 0);
    const position = positionBetween(rest[at - 1]?.position ?? null, rest[at]?.position ?? null);
    statements.push(this.orm.update(documents).set({ position }).where(eq(documents.id, id)));
    await this.batch(statements);
    this.note({ id, ...(target.before ? { before: target.before } : { after: target.after }) });
    return { id, position, before: rest[at]?.id ?? null, after: rest[at - 1]?.id ?? null };
  },

  /** A document's title, as the editor shows it: the configured title field, else the first likely text field. */
  titleOf(this: Engine, type: string, doc: DocumentData | null): string {
    if(type === VARIABLES_TYPE) return "Variables";
    if(!doc || !this.config.schemas[type]) return "Untitled";
    const shape = getSchema(this.config, type).shape;
    const configured = this.config.collections?.[type]?.title;
    const field = configured ?? ["title", "name", "label", "heading"].find(key => shape[key] && unwrapOptional(shape[key]).type === "text")
      ?? Object.entries(shape).find(([, schema]) => unwrapOptional(schema).type === "text")?.[0];
    const value = field ? doc[field] : undefined;
    if(typeof value === "string" && value.trim()) return value.slice(0, 200);
    // A singleton without a title is known by its collection: "Settings".
    const settings = this.config.collections?.[type];
    if(settings?.singleton) return settings.label ?? type.charAt(0).toUpperCase() + type.slice(1);
    return "Untitled";
  }
};
