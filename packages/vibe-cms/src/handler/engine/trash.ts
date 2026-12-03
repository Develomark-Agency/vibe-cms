import { getSchema, HttpError } from "../../config.ts";
import type { DocumentMeta } from "../../query/index.ts";
import type { DocumentData } from "../../schema/types.ts";
import type { Session } from "../../server/index.ts";
import { can, require } from "../auth.ts";
import { and, count, desc, eq, inArray, isNotNull, like, ne, notExists, notInArray, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { assets, branches, documents, schedules, trash, versions, type AssetRow, type BranchRow, type DocumentRow, type TrashRow } from "../../db/schema.ts";
import { all, newId } from "../db.ts";
import { SITE_KEY } from "./site.ts";
import type { Asset } from "./media.ts";
import { iso, documentStatus, parseCopy } from "./rows.ts";
import { mentions } from "../link-index.ts";
import type { Engine } from "./index.ts";

/** How long deleted items stay in the trash unless the Trash page says otherwise. */
export const DEFAULT_TRASH_DAYS = 30;

/** Documents of one content type the config no longer defines. */
export interface UnknownTypeCount {
  type: string,
  /** Live documents, each counted once whatever its languages. */
  documents: number,
  /** Live rows: one per document and language. */
  translations: number,
  /** Trash entries: whole documents or single translations. */
  trashed: number
}

export interface TrashItem {
  id: string,
  kind: "document" | "asset",
  /** Content type, for documents. */
  type: string | null,
  /** The document or asset ID it restores to. */
  itemId: string,
  /** Set when only one translation was deleted. */
  locale: string | null,
  label: string,
  deletedAt: string,
  deletedBy: string,
  /** When it's purged for good. */
  expiresAt: string
}

/** A trashed document row: its branches travel with it. Older entries carry a `draft` instead. */
export type TrashedDocument = DocumentRow & { branches?: BranchRow[], draft?: string };

/** What the Trash page previews: the file, or each deleted language's draft. */
export type TrashDetail = TrashItem & {
  asset?: Asset,
  documents?: Array<{ locale: string, status: DocumentMeta["status"], data: DocumentData, updatedAt: string }>
};

/** A trashed document's newest copy: its newest branch, else live. Older entries kept a `draft`. */
function trashedCopy(row: TrashedDocument): string | null {
  return row.draft ?? row.branches?.[0]?.data ?? row.published;
}

/** The branches to restore with a trashed document. An older entry's unpublished draft becomes its last editor's. */
function trashedBranches(row: TrashedDocument): BranchRow[] {
  if(row.branches) return row.branches;
  if(row.draft === undefined || row.draft === row.published) return [];
  return [{
    id: row.id,
    locale: row.locale,
    owner: row.updated_by ?? "system",
    owner_name: null,
    base_ver: row.published_ver,
    base: row.published,
    data: row.draft,
    via: "ui",
    created_at: row.updated_at,
    updated_at: row.updated_at
  }];
}

/** Deleting documents and files into the trash, and bringing them back or purging them. */
export const trashMethods = {
  /** Documents whose live copy or any branch references or links to this one (up to `limit`, 100 by default), in any language. */
  async incomingReferences(this: Engine, id: string, limit = 100): Promise<Array<{ id: string, type: string, locale: string }>> {
    return this.pointingAt(id, "document", limit);
  },

  /**
   * Documents (each language apart) whose live copy or any branch points at a document or a file: from the link
   * index, or while it's being built, from reading every document that mentions the ID.
   */
  async pointingAt(this: Engine, id: string, target: "document" | "asset", limit: number): Promise<Array<{ id: string, type: string, locale: string }>> {
    if(await this.linkIndex.ready(this.scope.ctx)) {
      return all(this.db,
        `SELECT DISTINCT from_id AS id, from_type AS type, from_locale AS locale FROM vibe_links
          WHERE to_id = ? AND kind ${target === "asset" ? "=" : "!="} 'asset' AND from_id != ? ORDER BY from_type, from_id, from_locale LIMIT ?`,
        [id, id, limit]);
    }
    return this.orm.select({ id: documents.id, type: documents.type, locale: documents.locale }).from(documents)
      .where(and(ne(documents.id, id), mentions(id)))
      .limit(limit);
  },

  /** Moves the document (or one translation) to the trash. Its history stays until the trash is purged. */
  async delete(this: Engine, type: string, id: string, options: { force?: boolean, locale?: string, redirectTo?: string } = {}) {
    const session = this.writer({ action: "delete", type });
    if(options.redirectTo && !(options.locale && options.locale !== this.defaultLocale)) this.requireRedirects("write");
    const exists = (await this.orm.select({ id: documents.id }).from(documents).where(and(eq(documents.id, id), eq(documents.type, type))).limit(1))[0];
    if(!exists) throw new HttpError(404, "Document not found");
    if(options.locale && options.locale !== this.defaultLocale) {
      // Removing one translation only.
      const locale = this.locale(options.locale);
      const rows = await this.trashedRows(and(eq(documents.id, id), eq(documents.locale, locale))!);
      if(!rows.length) throw new HttpError(404, "Translation not found");
      const trash = this.trashStatement({ kind: "document", type, itemId: id, locale, label: this.noteLabel(this.documentLabel(type, rows)), payload: rows, session });
      await this.batch([
        trash.statement,
        this.orm.delete(documents).where(and(eq(documents.id, id), eq(documents.locale, locale))),
        this.orm.delete(branches).where(and(eq(branches.id, id), eq(branches.locale, locale))),
        this.orm.delete(schedules).where(and(eq(schedules.id, id), eq(schedules.locale, locale))),
        ...this.linkDrop(id, locale)
      ]);
      this.afterWrite({ type, id, locale, action: "delete", valid: false, doc: null });
      if(this.isPages(type)) await this.resumePausedRedirects(id);
      return { deleted: true, trash: trash.id };
    }
    if(!options.force) {
      const refs = await this.incomingReferences(id);
      if(refs.length) throw new HttpError(409, "Other documents reference this one", { references: refs });
    }
    const output: { cancel?: string } = {};
    await this.state.plugins.transform("content.beforeDelete", { type, id, session: session ?? undefined }, output);
    if(output.cancel) throw new HttpError(409, output.cancel);
    const rows = await this.trashedRows(eq(documents.id, id));
    const trash = this.trashStatement({ kind: "document", type, itemId: id, locale: null, label: this.noteLabel(this.documentLabel(type, rows)), payload: rows, session });
    // Pending schedules are dropped: a restored document shouldn't publish itself on an old timetable.
    await this.batch([
      trash.statement,
      this.orm.delete(documents).where(eq(documents.id, id)),
      this.orm.delete(branches).where(eq(branches.id, id)),
      this.orm.delete(schedules).where(eq(schedules.id, id)),
      ...this.linkDrop(id)
    ]);
    this.afterWrite({ type, id, locale: "*", action: "delete", valid: false, doc: null });
    if(this.isPages(type)) await this.resumePausedRedirects(id);
    const redirected = options.redirectTo ? await this.redirectAfterTrash(type, id, rows, options.redirectTo) : undefined;
    return { deleted: true, trash: trash.id, ...(redirected ? { redirects: redirected } : {}) };
  },

  /** Document rows with their branches, as the trash keeps them. */
  async trashedRows(this: Engine, where: SQL): Promise<TrashedDocument[]> {
    const rows = await this.orm.select().from(documents).where(where);
    if(!rows.length) return [];
    const open = await this.orm.select().from(branches).where(eq(branches.id, rows[0]!.id)).orderBy(desc(branches.updated_at));
    return rows.map(row => ({ ...row, branches: open.filter(b => b.locale === row.locale) }));
  },

  /** The title the editor would show, from the default locale's newest copy. */
  documentLabel(this: Engine, type: string, rows: TrashedDocument[]): string {
    const row = rows.find(r => r.locale === this.defaultLocale) ?? rows[0];
    if(!row) return "Untitled";
    return this.titleOf(type, JSON.parse(trashedCopy(row) ?? "{}") as DocumentData);
  },

  /**
   * Documents whose content type the config no longer defines: nothing else in the CMS can reach them,
   * yet they're exported, and an import into a site without the type refuses them. Lists them per
   * type, live documents and trashed ones; unless `dryRun`, deletes them for good with their versions,
   * branches and schedules (search rows follow by trigger). `type` limits it to one removed type.
   * Needs `manageTrash`, since no role can have rules for a type that doesn't exist.
   */
  async purgeUnknownTypes(this: Engine, options: { type?: string, dryRun?: boolean } = {}): Promise<{ types: UnknownTypeCount[], purged: boolean }> {
    if(!this.scope.trusted || this.scope.session) require(this.state, this.scope.session, { action: "write", scope: "trash" });
    const known = Object.keys(this.config.schemas);
    if(options.type !== undefined && known.includes(options.type)) throw new HttpError(400, `"${options.type}" is still a content type in this site's config; delete its documents in the editor instead`);
    const unknownDocs = known.length ? notInArray(documents.type, known) : sql`1`;
    const unknownTrash = and(eq(trash.kind, "document"), isNotNull(trash.type), known.length ? notInArray(trash.type, known) : sql`1`);
    const [live, trashed] = await Promise.all([
      this.orm.select({ type: documents.type, documents: count(), ids: sql<number>`count(distinct ${documents.id})` }).from(documents)
        .where(and(unknownDocs, options.type === undefined ? undefined : eq(documents.type, options.type))).groupBy(documents.type),
      this.orm.select({ type: trash.type, trashed: count() }).from(trash)
        .where(and(unknownTrash, options.type === undefined ? undefined : eq(trash.type, options.type))).groupBy(trash.type)
    ]);
    const byType = new Map<string, UnknownTypeCount>();
    for(const row of live) byType.set(row.type, { type: row.type, documents: Number(row.ids), translations: row.documents, trashed: 0 });
    for(const row of trashed) {
      const entry = byType.get(row.type!) ?? { type: row.type!, documents: 0, translations: 0, trashed: 0 };
      entry.trashed = row.trashed;
      byType.set(row.type!, entry);
    }
    const types = [...byType.values()].sort((a, b) => a.type.localeCompare(b.type));
    if(options.type !== undefined && !types.length) throw new HttpError(404, `There are no documents of type "${options.type}"`);
    if(options.dryRun || !types.length) return { types, purged: false };

    const names = types.map(t => t.type);
    const liveIds = this.orm.select({ id: documents.id }).from(documents).where(inArray(documents.type, names));
    const trashedIds = this.orm.select({ id: trash.item_id }).from(trash).where(and(eq(trash.kind, "document"), inArray(trash.type, names)));
    // Dependents first, while the subqueries can still find their documents; one batch, so it all goes or none does.
    await this.batch([
      ...[liveIds, trashedIds].flatMap(ids => [
        this.orm.delete(versions).where(inArray(versions.id, ids)),
        this.orm.delete(branches).where(inArray(branches.id, ids)),
        this.orm.delete(schedules).where(inArray(schedules.id, ids))
      ]),
      this.orm.delete(trash).where(and(eq(trash.kind, "document"), inArray(trash.type, names))),
      this.orm.run(sql`DELETE FROM vibe_links WHERE from_id IN (SELECT id FROM vibe_documents WHERE ${inArray(documents.type, names)})`) as unknown as BatchItem<"sqlite">,
      this.orm.delete(documents).where(inArray(documents.type, names)),
      // The deletes marked their copies for the link index; with their rows gone, there's nothing left to refresh.
      this.orm.run(sql`DELETE FROM vibe_link_stale WHERE NOT EXISTS (SELECT 1 FROM vibe_documents d WHERE d.id = vibe_link_stale.id AND d.locale = vibe_link_stale.locale)
        AND NOT EXISTS (SELECT 1 FROM vibe_links l WHERE l.from_id = vibe_link_stale.id AND l.from_locale = vibe_link_stale.locale AND l.copy = vibe_link_stale.copy)`) as unknown as BatchItem<"sqlite">
    ]);
    this.note({ types: names });
    return { types, purged: true };
  },

  async trashDays(this: Engine): Promise<number> {
    return (await this.storedSite()).trashDays ?? DEFAULT_TRASH_DAYS;
  },

  /** How long deleted items are kept, as set on the Trash page. */
  async trashRetention(this: Engine): Promise<{ days: number }> {
    if(!this.scope.trusted && !this.scope.session) throw new HttpError(401, "Sign in required");
    return { days: await this.trashDays() };
  },

  async setTrashRetention(this: Engine, days: number): Promise<{ days: number }> {
    if(!this.scope.trusted || this.scope.session) require(this.state, this.scope.session, { action: "write", scope: "trash" });
    const next = await this.storedSite();
    if(days === DEFAULT_TRASH_DAYS) delete next.trashDays;
    else next.trashDays = days;
    await this.putMeta(SITE_KEY, JSON.stringify(next));
    this.note({ days });
    return { days };
  },

  trashStatement(this: Engine, input: {
    kind: TrashRow["kind"],
    type: string | null,
    itemId: string,
    locale: string | null,
    label: string,
    payload: unknown,
    session: Session | null
  }) {
    const id = newId("trs");
    const statement = this.orm.insert(trash).values({
      id,
      kind: input.kind,
      type: input.type,
      item_id: input.itemId,
      locale: input.locale,
      label: input.label,
      payload: JSON.stringify(input.payload),
      deleted_at: Date.now(),
      deleted_by: input.session?.sub ?? "system"
    });
    return { id, statement };
  },

  /** Whether the session may see, restore and purge this item: the same permission that deleted it. */
  canTrash(this: Engine, row: Pick<TrashRow, "kind" | "type">): boolean {
    if(this.scope.trusted && !this.scope.session) return true;
    return can(this.state, this.scope.session, row.kind === "asset" ? { action: "delete", scope: "media" } : { action: "delete", type: row.type ?? undefined });
  },

  toTrashItem(this: Engine, row: TrashRow, days: number): TrashItem {
    return {
      id: row.id,
      kind: row.kind,
      type: row.type,
      itemId: row.item_id,
      locale: row.locale,
      label: row.label,
      deletedAt: iso(row.deleted_at)!,
      deletedBy: row.deleted_by,
      expiresAt: iso(row.deleted_at + days * 86_400_000)!
    };
  },

  /** Newest first, only what this session may restore. Types no longer in the config are skipped. */
  async listTrash(this: Engine): Promise<{ items: TrashItem[], days: number }> {
    if(!this.scope.trusted && !this.scope.session) throw new HttpError(401, "Sign in required");
    const rows = await this.orm.select().from(trash).orderBy(desc(trash.deleted_at)).limit(500);
    const known = (row: TrashRow) => row.kind === "asset" || (row.type !== null && row.type in this.config.schemas);
    const days = await this.trashDays();
    return { items: rows.filter(row => known(row) && this.canTrash(row)).map(row => this.toTrashItem(row, days)), days };
  },

  async trashRow(this: Engine, id: string): Promise<TrashRow> {
    if(!this.scope.trusted && !this.scope.session) throw new HttpError(401, "Sign in required");
    const row: TrashRow | undefined = (await this.orm.select().from(trash).where(eq(trash.id, id)).limit(1))[0];
    if(!row || !this.canTrash(row)) throw new HttpError(404, "Not in the trash");
    return row;
  },

  /** What the Trash page previews: each deleted language's draft, or the file's details. */
  async trashDetail(this: Engine, id: string): Promise<TrashDetail> {
    const row = await this.trashRow(id);
    const item = this.toTrashItem(row, await this.trashDays());
    if(row.kind === "asset") {
      const asset = this.toAsset(JSON.parse(row.payload) as AssetRow);
      // Its public URL 404s while trashed; the editor fetches the bytes from here instead.
      return { ...item, asset: { ...asset, url: `${this.scope.origin}${this.state.prefix}/api/trash/${row.id}/file` } };
    }
    const docs = JSON.parse(row.payload) as TrashedDocument[];
    return {
      ...item,
      documents: docs.map(d => ({
        locale: d.locale,
        status: documentStatus({ published: d.published, pending: d.draft !== undefined ? d.draft !== d.published : Boolean(d.branches?.length) }),
        data: JSON.parse(trashedCopy(d) ?? "{}") as DocumentData,
        updatedAt: iso(d.updated_at)!
      }))
    };
  },

  /** A trashed file's bytes, for signed-in editors who may restore it. */
  async trashFile(this: Engine, id: string): Promise<Response> {
    const row = await this.trashRow(id);
    if(row.kind !== "asset") throw new HttpError(404, "Not a file");
    const asset = JSON.parse(row.payload) as AssetRow;
    const object = await this.storage.get(asset.key);
    if(!object) throw new HttpError(404, "The file's content is gone");
    const headers = new Headers({
      "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff"
    });
    if(headers.get("content-type") === "image/svg+xml") headers.set("content-security-policy", "script-src 'none'");
    return new Response(object.body, { headers });
  },

  /** Puts the item back exactly as it was deleted, published state included. */
  async restoreTrash(this: Engine, id: string): Promise<TrashItem & { restored: true }> {
    const row = await this.trashRow(id);
    if(row.kind === "asset") {
      const asset = JSON.parse(row.payload) as AssetRow;
      if(await this.assetRow(asset.id)) throw new HttpError(409, "That file already exists");
      await this.batch([
        this.orm.insert(assets).values(asset),
        this.orm.delete(trash).where(eq(trash.id, id))
      ]);
      await this.touchFolder(asset.folder);
      return { ...this.toTrashItem(row, await this.trashDays()), restored: true };
    }
    const type = row.type!;
    getSchema(this.config, type);
    const docs = JSON.parse(row.payload) as TrashedDocument[];
    if(row.locale && !(await this.orm.select({ id: documents.id }).from(documents).where(eq(documents.id, row.item_id)).limit(1))[0]) {
      throw new HttpError(409, "Restore the document itself first; this is only one of its translations");
    }
    const taken = await this.orm.select({ locale: documents.locale }).from(documents).where(eq(documents.id, row.item_id));
    if(taken.some(t => docs.some(d => d.locale === t.locale))) throw new HttpError(409, "A document with this ID and language exists again");
    // Files it used that were deleted since come back with it, so its references still resolve.
    const files = await this.orm.select().from(trash).where(eq(trash.kind, "asset"));
    const used = files.filter(file => docs.some(d => JSON.stringify(d).includes(`\\"${file.item_id}\\"`)));
    // Back where it was in an ordered collection, unless another document took that place meanwhile; else last.
    const position = await this.restoredPosition(type, row.item_id, docs.find(d => d.position)?.position ?? null);
    // Its live copies come back live, so an `exclusive` item another document published meanwhile stops it.
    const schema = getSchema(this.config, type);
    const guards = docs.flatMap(d => (d.published ? this.exclusiveGuards(schema, d.id, d.locale) : []));
    await this.batch([
      ...docs.map(d => this.orm.insert(documents).values({
        id: d.id,
        type: d.type,
        locale: d.locale,
        published: d.published,
        published_ver: d.published_ver,
        schema_hash: d.schema_hash,
        created_at: d.created_at,
        updated_at: d.updated_at,
        published_at: d.published_at,
        updated_by: d.updated_by,
        position
      })),
      ...docs.flatMap(d => trashedBranches(d).map(b => this.orm.insert(branches).values(b).onConflictDoNothing())),
      ...docs.flatMap(d => [
        ...this.linkCopy(type, { id: d.id, locale: d.locale, owner: null }, d.published),
        ...trashedBranches(d).flatMap(b => this.linkCopy(type, { id: d.id, locale: d.locale, owner: b.owner }, b.data, { guarded: true }))
      ]),
      ...guards,
      this.orm.delete(trash).where(eq(trash.id, id))
    ]).catch(async (error: unknown) => {
      if(!guards.length) throw error;
      for(const d of docs) {
        if(!d.published) continue;
        const taken = await this.checkExclusive(schema, type, d.id, d.locale, parseCopy(schema, d.published));
        if(taken.length) {
          const owner = /“.*”/.exec(taken[0]!.message)?.[0] ?? "another document";
          throw new HttpError(409, `It can't come back live: an item of its list is already in ${owner}, and can only be in one. Remove it there first, then restore`, { issues: taken });
        }
      }
      throw error;
    });
    // The page is back: a redirect made when it was trashed would hide it.
    if(!row.locale) await this.state.redirects.removeAutomatic(row.item_id, { source: "trash" }).catch(() => {});
    // Coming back is arriving at its addresses again, so rules made there meanwhile are paused.
    if(this.isPages(type)) {
      for(const d of docs) {
        const url = d.published ? this.documentUrl(type, parseCopy(schema, d.published), row.item_id, d.locale) : null;
        if(url) await this.pauseRedirectAt(row.item_id, url).catch(() => {});
      }
    }
    for(const file of used) {
      if(this.canTrash(file)) await this.restoreTrash(file.id).catch(() => {});
    }
    for(const d of docs) this.afterWrite({ type, id: row.item_id, locale: d.locale, action: "restore", valid: false, doc: null });
    return { ...this.toTrashItem(row, await this.trashDays()), restored: true };
  },

  /** Deletes for good: the row, the document's history or the file's bytes. */
  async purgeTrash(this: Engine, id: string): Promise<{ purged: true }> {
    const row = await this.trashRow(id);
    this.noteLabel(row.label);
    await this.purge(row);
    return { purged: true };
  },

  /** Purges everything this session may see, or (from cron) everything past its retention. */
  async emptyTrash(this: Engine, options: { olderThan?: number } = {}): Promise<{ purged: number }> {
    const rows = options.olderThan === undefined
      ? await this.orm.select().from(trash)
      : await this.orm.select().from(trash).where(sql`${trash.deleted_at} < ${options.olderThan}`).limit(200);
    let purged = 0;
    for(const row of rows) {
      if(!this.canTrash(row)) continue;
      await this.purge(row);
      purged++;
    }
    return { purged };
  },

  /** Called from the `scheduled` handler. */
  async purgeExpiredTrash(this: Engine, now = Date.now()): Promise<number> {
    const days = await this.trashDays();
    const { purged } = await this.emptyTrash({ olderThan: now - days * 86_400_000 });
    if(purged) await this.recordActivity({ action: "trash.purgeExpired", ok: true, targetType: "trash", summary: { purged, days } }, { via: "cron", system: "cron" });
    return purged;
  },

  async purge(this: Engine, row: TrashRow) {
    if(row.kind === "asset") {
      const asset = JSON.parse(row.payload) as AssetRow;
      // Restored and deleted again leaves two trash rows for one object; only the last one out deletes it.
      const live = await this.assetRow(asset.id)
        ?? (await this.orm.select({ id: trash.id }).from(trash).where(and(eq(trash.item_id, asset.id), ne(trash.id, row.id))).limit(1))[0];
      if(!live && this.state.storage) await this.state.storage.delete(asset.key);
      await this.orm.delete(trash).where(eq(trash.id, row.id));
      return;
    }
    const docs = JSON.parse(row.payload) as DocumentRow[];
    const statements: Array<BatchItem<"sqlite">> = [this.orm.delete(trash).where(eq(trash.id, row.id))];
    for(const { locale } of docs) {
      // History goes only when nothing else still needs it: no live row and no other trash entry for that language.
      statements.push(this.orm.delete(versions).where(and(
        eq(versions.id, row.item_id),
        eq(versions.locale, locale),
        notExists(this.orm.select({ one: sql`1` }).from(documents).where(and(eq(documents.id, row.item_id), eq(documents.locale, locale)))),
        notExists(this.orm.select({ one: sql`1` }).from(trash).where(and(
          eq(trash.item_id, row.item_id),
          ne(trash.id, row.id),
          like(trash.payload, `%"locale":"${locale}"%`)
        )))
      )));
    }
    await this.batch(statements);
  }
};
