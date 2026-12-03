import { getSchema, HttpError } from "../../config.ts";
import type { DocumentData } from "../../schema/types.ts";
import type { Session } from "../../server/index.ts";
import { can, require } from "../auth.ts";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { branches, documents, schedules, versions, type BranchRow, type DocumentRow, type VersionRow } from "../../db/schema.ts";
import { assignKeys, check, merge, rebase, type CheckedChange, type Resolution } from "../../changes/index.ts";
import { all, first, newId, run } from "../db.ts";
import { iso, parseCopy, toBranch } from "./rows.ts";
import { unwrapOptional } from "../../schema/builders.ts";
import type { Engine } from "./index.ts";

/** Someone's unpublished changes to a document. */
export interface PendingBranch {
  owner: string,
  name: string | null,
  /** Where their last save came from: `editor`, `mcp`, `cli`, `rest`… */
  via: string,
  updatedAt: string
}

/** One person's branch with its changes, as the publish screen shows it. */
export interface BranchChanges extends PendingBranch {
  mine: boolean,
  createdAt: string,
  baseVer: number | null,
  /** What the branch started from and what it holds, for working out conflicts as the selection changes. */
  base: DocumentData | null,
  data: DocumentData,
  /** Its changes against live, all selected. Ones live already has are left out. */
  changes: CheckedChange[]
}

/** A document with unpublished changes, for review lists across a site (and the hub's across sites). */
export interface PendingDocument {
  type: string,
  id: string,
  locale: string,
  /** As the newest copy titles it. */
  title: string,
  /** Whether it's on the site at all yet. */
  live: boolean,
  /** When the newest change was saved. */
  updatedAt: string,
  pending: PendingBranch[],
  /** Whether the reader may publish it. */
  canPublish: boolean
}

/** What to publish: whose branches (all when omitted), which of their changes to leave pending, and how to settle conflicts. */
export interface PublishSelection {
  /** Also redirect the document's old URL to its new one, when publishing changes it. */
  redirect?: boolean,
  branches?: string[],
  skip?: Array<{ owner: string, path: string }>,
  resolve?: Array<{ group: string, use?: string, value?: unknown }>
}

/** Publishing, unpublishing and reviewing a document's branches, and its version history. */
export const publishMethods = {
  /**
   * Merges branches into a new live version: every branch's changes unless `selection` narrows it. Fails
   * with 409 and the `conflicts` while two of them change the same thing, or one changes something
   * live has moved on from, until `resolve` settles it. Published branches keep only what was left out.
   */
  async publish(this: Engine, type: string, id: string, localeInput?: string, selection: PublishSelection = {}) {
    const locale = this.locale(localeInput);
    const checked = await this.checkPublish(type, id, locale, selection, false);
    if(checked.nothing) return { ...(await this.getDocument(type, id, locale)), issues: [] };
    const { session, schema, row, chosen, live, result, doc } = checked;
    assignKeys(schema, doc, () => newId("blk"));
    const data = JSON.stringify(doc);
    const ver = await this.appendVersion(id, locale, data, session);
    this.note({ ver, locale, branches: chosen.map(b => b.owner) });
    const now = Math.max(Date.now(), row.updated_at + 1);
    const guards = this.exclusiveGuards(schema, id, locale);
    await this.batch([
      this.orm.update(documents)
        .set({ published: data, published_ver: ver, published_at: now, updated_at: now, updated_by: session?.sub ?? null })
        .where(and(eq(documents.id, id), eq(documents.locale, locale))),
      ...guards,
      // Guarded: a document deleted since it was read gets no rows back.
      ...this.linkCopy(type, { id, locale, owner: null }, data, { guarded: true }),
      // Each published branch keeps what was left out, now on top of the new version. One saved since
      // it was read is left as it is; its changes show against the new version, and its links stay as they are.
      ...chosen.flatMap(b => {
        const next = rebase(doc, result.pending.get(b.owner)!, parseCopy(schema, b.data));
        const json = next === null ? null : JSON.stringify(next);
        const where = and(eq(branches.id, id), eq(branches.locale, locale), eq(branches.owner, b.owner), eq(branches.updated_at, b.updated_at));
        return [
          json === null
            ? this.orm.delete(branches).where(where)
            : this.orm.update(branches).set({ data: json, base: data, base_ver: ver }).where(where),
          ...this.linkCopy(type, { id, locale, owner: b.owner }, json, { guarded: true })
        ];
      }),
      this.orm.delete(schedules).where(and(eq(schedules.id, id), eq(schedules.locale, locale), eq(schedules.action, "publish")))
    ]).catch(async (error: unknown) => {
      if(!guards.length) throw error;
      // Another document took an `exclusive` item since the checks ran: nothing was published, so drop the version.
      await run(this.db, "DELETE FROM vibe_versions WHERE id = ? AND locale = ? AND ver = ?", [id, locale, ver]);
      const taken = await this.checkExclusive(schema, type, id, locale, doc);
      if(taken.length) throw new HttpError(422, "Fix the highlighted fields before publishing", { issues: taken });
      throw error;
    });
    this.afterWrite({ type, id, locale, action: "publish", valid: true, doc });
    const redirect = await this.redirectAfterPublish(type, id, locale, live, doc, selection.redirect === true);
    // Publishing goes ahead when it breaks links to a section; whoever published hears which.
    const warnings = await this.brokenSectionLinks(type, id, locale, schema, live, doc);
    return { ...(await this.getDocument(type, id, locale)), issues: [], ...(redirect ? { redirect } : {}), ...(warnings.length ? { warnings } : {}) };
  },

  /**
   * Publishing without storing anything: the merge, `content.beforeValidate` and `content.beforeWrite` (with
   * `dryRun: true`), validation, `unique` and references, refusing exactly as `publish` would. Writes nothing:
   * no version, no `content.afterWrite`, no redirect. Answers with publishing's `warnings` too.
   */
  async publishDryRun(this: Engine, type: string, id: string, localeInput?: string, selection: PublishSelection = {}): Promise<{ ok: true, warnings?: string[] }> {
    const locale = this.locale(localeInput);
    const checked = await this.checkPublish(type, id, locale, selection, true);
    const warnings = checked.nothing ? [] : await this.brokenSectionLinks(type, id, locale, checked.schema, checked.live, checked.doc);
    return { ok: true, ...(warnings.length ? { warnings } : {}) };
  },

  /** Everything `publish` does before storing: permission, the merge, the write pipeline. Only reads. */
  async checkPublish(this: Engine, type: string, id: string, locale: string, selection: PublishSelection, dryRun: boolean) {
    const session = this.writer({ action: "publish", type, locale });
    const row = await this.getRow(id, locale);
    if(!row || row.type !== type) throw new HttpError(404, "Document not found");
    const schema = getSchema(this.config, type);
    const open = await this.branchRows(id, locale);
    const chosen = selection.branches ? open.filter(b => selection.branches!.includes(b.owner)) : open;
    const live = parseCopy(schema, row.published);
    if(!chosen.length) {
      if(!live) throw new HttpError(409, "There's nothing to publish");
      return { nothing: true as const };
    }
    const result = merge(schema, live, { branches: chosen.map(b => toBranch(schema, b)), ...this.selectionMaps(selection) });
    if(result.unresolved.length) {
      throw new HttpError(409, `${this.describeUnresolved(result.unresolved, chosen)} Choose which to publish.`, {
        conflicts: result.unresolved.map(u => ({ group: u.group, status: u.status, owners: u.changes.map(c => c.owner), paths: u.changes.map(c => c.change.path) }))
      });
    }
    // Hidden and read-only fields aren't anyone's changes; they come from the newest copy, and plugins derive them again.
    const merged = result.data as DocumentData;
    const newest = parseCopy(schema, chosen[0]!.data);
    for(const [key, field] of Object.entries(schema.shape)) {
      if((field.hidden || field.readOnly || unwrapOptional(field).hidden || unwrapOptional(field).readOnly) && key in newest) merged[key] = newest[key];
    }
    const { doc, issues } = await this.prepare(schema, type, id, locale, "publish", merged, session, dryRun);
    if(issues.length) throw new HttpError(422, "Fix the highlighted fields before publishing", { issues });
    return { nothing: false as const, session, schema, row, chosen, live, result, doc };
  },

  /**
   * The changes that need a choice, in words: which field, and who changed it differently (or that live
   * moved on since). "Title was changed differently by Sam and you."
   */
  describeUnresolved(this: Engine, unresolved: Array<{ group: string, status: "stale" | "conflict", changes: Array<{ owner: string, change: { label: string[] } }> }>, rows: BranchRow[]): string {
    const names = new Map(rows.map(row => [row.owner, row.owner === this.scope.session?.sub ? "you" : row.owner_name ?? "someone else"]));
    function list(items: string[]) {
      return items.length <= 1 ? items[0] ?? "" : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
    }
    const sentences = unresolved.slice(0, 3).map(u => {
      const label = u.changes[0]?.change.label.at(-1) ?? "A field";
      if(u.status === "stale") return `${label} was changed on the live page since these edits started.`;
      const people = [...new Set(u.changes.map(c => names.get(c.owner) ?? "someone else"))].sort((a, b) => Number(a === "you") - Number(b === "you"));
      return `${label} was changed differently by ${list(people)}.`;
    });
    const more = unresolved.length > 3 ? ` And ${unresolved.length - 3} more.` : "";
    return `${sentences.join(" ")}${more}`;
  },

  /** Documents with unpublished changes, of the types the reader can read, most recently changed first. */
  async pendingDocuments(this: Engine, args: { limit?: number } = {}): Promise<{ documents: PendingDocument[] }> {
    if(!this.scope.trusted && !this.scope.session) throw new HttpError(401, "Sign in required");
    const types = Object.keys(this.config.schemas).filter(type => (this.scope.trusted && !this.scope.session) || can(this.state, this.scope.session, { action: "read", type }));
    if(!types.length) return { documents: [] };
    const rows = await all<{ id: string, type: string, locale: string, live: number, branches: string }>(this.db,
      `SELECT d.id, d.type, d.locale, d.published IS NOT NULL AS live,
        (SELECT json_group_array(json_object('owner', owner, 'name', owner_name, 'via', via, 'updatedAt', updated_at, 'data', json(data)))
          FROM (SELECT * FROM vibe_branches b WHERE b.id = d.id AND b.locale = d.locale ORDER BY b.updated_at DESC)) AS branches,
        (SELECT MAX(b.updated_at) FROM vibe_branches b WHERE b.id = d.id AND b.locale = d.locale) AS newest
      FROM vibe_documents d
      WHERE d.type IN (${types.map(() => "?").join(", ")}) AND EXISTS (SELECT 1 FROM vibe_branches b WHERE b.id = d.id AND b.locale = d.locale)
      ORDER BY newest DESC, d.id DESC LIMIT ?`,
      [...types, Math.min(Math.max(args.limit ?? 100, 1), 200)]);
    return {
      documents: rows.map(row => {
        const open = JSON.parse(row.branches) as Array<{ owner: string, name: string | null, via: string, updatedAt: number, data: DocumentData }>;
        return {
          type: row.type,
          id: row.id,
          locale: row.locale,
          title: this.titleOf(row.type, open[0]?.data ?? null),
          live: Boolean(row.live),
          updatedAt: iso(open[0]?.updatedAt ?? null)!,
          pending: open.map(b => ({ owner: b.owner, name: b.name, via: b.via, updatedAt: iso(b.updatedAt)! })),
          canPublish: (this.scope.trusted && !this.scope.session) || can(this.state, this.scope.session, { action: "publish", type: row.type, locale: row.locale })
        };
      })
    };
  },

  /** A selection's `skip` and `resolve`, as the merge takes them. */
  selectionMaps(this: Engine, selection: PublishSelection): { skip: Map<string, Set<string>>, resolve: Map<string, Resolution> } {
    const skip = new Map<string, Set<string>>();
    for(const item of selection.skip ?? []) skip.set(item.owner, (skip.get(item.owner) ?? new Set()).add(item.path));
    const resolve = new Map<string, Resolution>((selection.resolve ?? []).map(r => [r.group, "value" in r ? { value: r.value } : { use: r.use ?? "live" }]));
    return { skip, resolve };
  },

  /** Every branch with pending changes, each change checked against live and the other branches. */
  async changes(this: Engine, type: string, id: string, localeInput?: string): Promise<{ live: DocumentData | null, publishedVer: number | null, branches: BranchChanges[] }> {
    const locale = this.locale(localeInput);
    require(this.state, this.scope.session, { action: "read", type });
    const row = await this.getRow(id, locale);
    if(!row || row.type !== type) throw new HttpError(404, "Document not found");
    const schema = getSchema(this.config, type);
    const open = await this.branchRows(id, locale);
    const live = parseCopy(schema, row.published);
    const checked = check(schema, live, open.map(b => toBranch(schema, b)));
    return {
      live,
      publishedVer: row.published_ver,
      branches: open.map(b => ({
        owner: b.owner,
        name: b.owner_name,
        via: b.via,
        mine: b.owner === this.owner,
        createdAt: iso(b.created_at)!,
        updatedAt: iso(b.updated_at)!,
        baseVer: b.base_ver,
        base: parseCopy(schema, b.base),
        data: parseCopy(schema, b.data),
        changes: checked.get(b.owner)!.filter(c => c.status !== "live")
      })).filter(b => b.changes.length)
    };
  },

  /**
   * Throws away someone's unpublished changes: yours by default, or another person's with the publish
   * permission. Saved versions stay in the history.
   */
  async discardBranch(this: Engine, type: string, id: string, localeInput?: string, ownerInput?: string) {
    const locale = this.locale(localeInput);
    const owner = ownerInput ?? this.owner;
    this.writer({ action: owner === this.owner ? "write" : "publish", type, locale });
    const row = await this.getRow(id, locale);
    if(!row || row.type !== type) throw new HttpError(404, "Document not found");
    const open = await this.branchRows(id, locale);
    if(!open.some(b => b.owner === owner)) return this.getDocument(type, id, locale);
    if(row.published === null && open.length === 1) {
      throw new HttpError(409, "This document has never been published, so discarding these changes would leave nothing. Delete the document instead.");
    }
    await this.batch([
      this.orm.delete(branches).where(and(eq(branches.id, id), eq(branches.locale, locale), eq(branches.owner, owner))),
      ...this.linkCopy(type, { id, locale, owner }, null)
    ]);
    this.note({ locale, owner });
    return this.getDocument(type, id, locale);
  },

  /** Branches whose every change live already has: nothing left to publish. */
  async pruneBranches(this: Engine, type: string, id: string, locale: string) {
    const row = await this.getRow(id, locale);
    if(!row?.published) return;
    const open = await this.branchRows(id, locale);
    const schema = getSchema(this.config, type);
    const checked = check(schema, parseCopy(schema, row.published), open.map(b => toBranch(schema, b)));
    const done = open.filter(b => checked.get(b.owner)!.every(c => c.status === "live"));
    if(done.length) {
      await this.batch([
        this.orm.delete(branches).where(and(eq(branches.id, id), eq(branches.locale, locale), inArray(branches.owner, done.map(b => b.owner)))),
        ...done.flatMap(b => this.linkCopy(type, { id, locale, owner: b.owner }, null))
      ]);
    }
  },

  /**
   * Unpublishing leaves nothing to edit when no one has a branch, so the live copy becomes `owner`'s,
   * started from nothing: publishing it again brings it all back. Branches already open are started from
   * nothing too, keeping their data: with no live copy for them to differ from, their whole contents are
   * their changes, so publishing brings back the fields they didn't touch as well.
   */
  keepCopyStatements(this: Engine, id: string, locale: string, row: DocumentRow, open: BranchRow[], owner: string, name: string | null): Array<BatchItem<"sqlite">> {
    if(row.published === null) return [];
    if(open.length) {
      return [this.orm.update(branches).set({ base_ver: null, base: null }).where(and(eq(branches.id, id), eq(branches.locale, locale)))];
    }
    const now = Date.now();
    return [
      this.orm.insert(branches).values({ id, locale, owner, owner_name: name, base_ver: null, base: null, data: row.published, via: this.activityScope.via, created_at: now, updated_at: now })
        .onConflictDoNothing(),
      // Someone may have started a branch since: its links are its own.
      ...this.linkCopy(row.type, { id, locale, owner }, row.published, { guarded: true })
    ];
  },

  async appendVersion(this: Engine, id: string, locale: string, data: string, session: Session | null): Promise<number> {
    const row = await first<{ ver: number }>(
      this.db,
      `INSERT INTO vibe_versions (id, locale, ver, data, author, created_at)
       SELECT ?, ?, COALESCE(MAX(ver), 0) + 1, ?, ?, ? FROM vibe_versions WHERE id = ? AND locale = ?
       RETURNING ver`,
      [id, locale, data, session?.sub ?? "system", Date.now(), id, locale]
    );
    return row!.ver;
  },

  async unpublish(this: Engine, type: string, id: string, localeInput?: string) {
    const locale = this.locale(localeInput);
    this.writer({ action: "publish", type, locale });
    const row = await this.getRow(id, locale);
    if(!row || row.type !== type) throw new HttpError(404, "Document not found");
    const keep = this.keepCopyStatements(id, locale, row, await this.branchRows(id, locale), this.owner, this.ownerName);
    await this.batch([
      ...keep,
      this.orm.update(documents).set({ published: null, published_ver: null, published_at: null })
        .where(and(eq(documents.id, id), eq(documents.locale, locale))),
      ...this.linkCopy(type, { id, locale, owner: null }, null),
      this.orm.delete(schedules).where(and(eq(schedules.id, id), eq(schedules.locale, locale), eq(schedules.action, "unpublish")))
    ]);
    this.afterWrite({ type, id, locale, action: "unpublish", valid: false, doc: null });
    if(this.isPages(type)) await this.resumePausedRedirects(id);
    return this.getDocument(type, id, locale);
  },

  async versions(this: Engine, type: string, id: string, localeInput?: string) {
    const locale = this.locale(localeInput);
    require(this.state, this.scope.session, { action: "read", type });
    const rows = await this.orm
      .select({ ver: versions.ver, author: versions.author, created_at: versions.created_at })
      .from(versions)
      .where(and(eq(versions.id, id), eq(versions.locale, locale)))
      .orderBy(desc(versions.ver))
      .limit(200);
    return rows.map(r => ({ ver: r.ver, author: r.author, createdAt: iso(r.created_at) }));
  },

  async version(this: Engine, type: string, id: string, localeInput: string | undefined, ver: number) {
    const locale = this.locale(localeInput);
    require(this.state, this.scope.session, { action: "read", type });
    const row: VersionRow | undefined = (await this.orm.select().from(versions).where(and(eq(versions.id, id), eq(versions.locale, locale), eq(versions.ver, ver))).limit(1))[0];
    if(!row) throw new HttpError(404, "Version not found");
    return { ver: row.ver, author: row.author, createdAt: iso(row.created_at), data: JSON.parse(row.data) };
  },

  /** Restoring copies a snapshot into the working copy; it is not published until you publish. */
  async restore(this: Engine, type: string, id: string, localeInput: string | undefined, ver: number) {
    const { data } = await this.version(type, id, localeInput, ver);
    return this.save({ type, id, locale: localeInput, data });
  }
};
