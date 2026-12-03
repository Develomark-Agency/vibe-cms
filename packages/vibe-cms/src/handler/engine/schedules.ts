import { getSchema, HttpError } from "../../config.ts";
import type { DocumentData } from "../../schema/types.ts";
import { and, eq, lte, sql } from "drizzle-orm";
import { documents, schedules, versions, type ScheduleRow } from "../../db/schema.ts";
import { merge } from "../../changes/index.ts";
import { first } from "../db.ts";
import type { PublishSelection } from "./publish.ts";
import { parseCopy, toBranch } from "./rows.ts";
import type { Engine } from "./index.ts";

/** Publishing and unpublishing later, and the sweep that makes them happen. */
export const schedulesMethods = {
  async schedule(this: Engine, type: string, id: string, localeInput: string | undefined, action: "publish" | "unpublish", runAt: string, selection: PublishSelection = {}) {
    const locale = this.locale(localeInput);
    const session = this.writer({ action: "publish", type, locale });
    const at = Date.parse(runAt);
    if(Number.isNaN(at)) throw new HttpError(400, "Invalid date");
    if(at < Date.now() - 60_000) throw new HttpError(400, "That time is in the past");
    const row = await this.getRow(id, locale);
    if(!row || row.type !== type) throw new HttpError(404, "Document not found");
    let ver: number | null = null;
    let redirect: { from: string, to: string } | undefined;
    const wantRedirect = action === "publish" && selection.redirect === true;
    if(wantRedirect) this.requireRedirects("write");
    if(action === "publish") {
      // Snapshot the merge of everyone's changes now, so later edits aren't published by surprise.
      const schema = getSchema(this.config, type);
      const open = await this.branchRows(id, locale);
      const chosen = selection.branches ? open.filter(b => selection.branches!.includes(b.owner)) : open;
      const live = parseCopy(schema, row.published);
      if(!chosen.length && !live) throw new HttpError(409, "There's nothing to publish");
      const result = merge(schema, live, { branches: chosen.map(b => toBranch(schema, b)), ...this.selectionMaps(selection) });
      if(result.unresolved.length) {
        throw new HttpError(409, `${this.describeUnresolved(result.unresolved, chosen)} Settle them on the review screen, then schedule.`, {
          conflicts: result.unresolved.map(u => ({ group: u.group, status: u.status, owners: u.changes.map(c => c.owner), paths: u.changes.map(c => c.change.path) }))
        });
      }
      const { doc, issues } = await this.prepare(schema, type, id, locale, "publish", result.data, session);
      if(issues.length) throw new HttpError(422, "Fix the highlighted fields before scheduling", { issues });
      ver = await this.appendVersion(id, locale, JSON.stringify(doc), session);
      // The addresses are worked out again when it runs; this is what it will do now, for the answer.
      if(wantRedirect && this.hasUrl(type)) {
        const from = this.documentUrl(type, live, id, locale);
        const to = this.documentUrl(type, doc, id, locale);
        if(from && to && from !== to) redirect = { from, to };
      }
    }
    const createdBy = session?.sub ?? "system";
    const flag = wantRedirect ? 1 : 0;
    await this.orm.insert(schedules)
      .values({ id, locale, ver, action, run_at: at, created_by: createdBy, redirect: flag })
      .onConflictDoUpdate({ target: [schedules.id, schedules.locale, schedules.action], set: { ver, run_at: at, created_by: createdBy, redirect: flag } });
    if(redirect) this.note({ redirect: `${redirect.from} → ${redirect.to}` });
    return { ...(await this.getDocument(type, id, locale)), ...(redirect ? { redirect } : {}) };
  },

  async cancelSchedule(this: Engine, type: string, id: string, localeInput: string | undefined, action: "publish" | "unpublish") {
    const locale = this.locale(localeInput);
    this.writer({ action: "publish", type, locale });
    await this.orm.delete(schedules).where(and(eq(schedules.id, id), eq(schedules.locale, locale), eq(schedules.action, action)));
    return this.getDocument(type, id, locale);
  },

  /** Called from the `scheduled` handler. */
  async runSchedules(this: Engine, now = Date.now()): Promise<number> {
    const due: Array<ScheduleRow & { type: string }> = await this.orm
      .select({
        id: schedules.id,
        locale: schedules.locale,
        ver: schedules.ver,
        action: schedules.action,
        run_at: schedules.run_at,
        created_by: schedules.created_by,
        redirect: schedules.redirect,
        type: documents.type
      })
      .from(schedules)
      .innerJoin(documents, and(eq(documents.id, schedules.id), eq(documents.locale, schedules.locale)))
      .where(lte(schedules.run_at, now))
      .orderBy(schedules.run_at)
      .limit(50);
    for(const item of due) {
      if(item.action === "publish" && item.ver !== null) {
        // What was live, for working out whether the page's address changes.
        const wasLive = (await this.getRow(item.id, item.locale))?.published ?? null;
        const schema = this.config.schemas[item.type] ? getSchema(this.config, item.type) : null;
        const guards = schema ? this.exclusiveGuards(schema, item.id, item.locale) : [];
        const version = (await this.orm.select({ data: versions.data }).from(versions)
          .where(and(eq(versions.id, item.id), eq(versions.locale, item.locale), eq(versions.ver, item.ver))).limit(1))[0];
        const published = await this.batch([
          this.orm.update(documents).set({
            published: sql`(SELECT ${versions.data} FROM ${versions} WHERE ${versions.id} = ${item.id} AND ${versions.locale} = ${item.locale} AND ${versions.ver} = ${item.ver})`,
            published_ver: item.ver,
            published_at: now
          }).where(and(eq(documents.id, item.id), eq(documents.locale, item.locale))),
          ...guards,
          ...this.linkCopy(item.type, { id: item.id, locale: item.locale, owner: null }, version?.data ?? null, { guarded: true }),
          this.orm.delete(schedules).where(and(eq(schedules.id, item.id), eq(schedules.locale, item.locale), eq(schedules.action, "publish")))
        ]).then(() => true, async (error: unknown) => {
          if(!guards.length || !schema) throw error;
          // Only a taken item drops the schedule; anything else fails this run and is retried on the next.
          const version = await first<{ data: string }>(this.db, "SELECT data FROM vibe_versions WHERE id = ? AND locale = ? AND ver = ?", [item.id, item.locale, item.ver]);
          const taken = version ? await this.checkExclusive(schema, item.type, item.id, item.locale, parseCopy(schema, version.data)) : [];
          if(!taken.length) throw error;
          return false;
        });
        if(!published) {
          // Another document published an `exclusive` item this version lists since it was scheduled. The
          // schedule is dropped rather than retried every minute; the document shows why when opened.
          await this.batch([this.orm.delete(schedules).where(and(eq(schedules.id, item.id), eq(schedules.locale, item.locale), eq(schedules.action, "publish")))]);
          await this.recordActivity({ action: "documents.publish", ok: false, error: "An item in an exclusive list is already in another document", targetType: item.type, targetId: item.id, locale: item.locale, summary: { ver: item.ver, scheduled: item.run_at } }, { via: "cron", system: "cron", onBehalfOf: item.created_by });
          continue;
        }
        await this.pruneBranches(item.type, item.id, item.locale);
        const row = await this.getRow(item.id, item.locale);
        const redirected = await this.redirectAfterSchedule(item, wasLive, row?.published ?? null);
        this.afterWrite({ type: item.type, id: item.id, locale: item.locale, action: "publish", valid: Boolean(row?.published), doc: row?.published ? JSON.parse(row.published) as DocumentData : null });
        await this.recordActivity({ action: "documents.publish", ok: true, targetType: item.type, targetId: item.id, locale: item.locale, targetLabel: this.titleOf(item.type, row?.published ? JSON.parse(row.published) as DocumentData : null), summary: { ver: item.ver, scheduled: item.run_at, ...(redirected ? { redirect: redirected } : {}) } }, { via: "cron", system: "cron", onBehalfOf: item.created_by });
      } else if(item.action === "unpublish") {
        const row = await this.getRow(item.id, item.locale);
        const keep = row ? this.keepCopyStatements(item.id, item.locale, row, await this.branchRows(item.id, item.locale), item.created_by, null) : [];
        await this.batch([
          ...keep,
          this.orm.update(documents).set({ published: null, published_ver: null, published_at: null })
            .where(and(eq(documents.id, item.id), eq(documents.locale, item.locale))),
          ...this.linkCopy(item.type, { id: item.id, locale: item.locale, owner: null }, null),
          this.orm.delete(schedules).where(and(eq(schedules.id, item.id), eq(schedules.locale, item.locale), eq(schedules.action, "unpublish")))
        ]);
        this.afterWrite({ type: item.type, id: item.id, locale: item.locale, action: "unpublish", valid: false, doc: null });
        if(this.isPages(item.type)) await this.resumePausedRedirects(item.id);
        await this.recordActivity({ action: "documents.unpublish", ok: true, targetType: item.type, targetId: item.id, locale: item.locale, summary: { scheduled: item.run_at } }, { via: "cron", system: "cron", onBehalfOf: item.created_by });
      }
    }
    return due.length;
  }
};
