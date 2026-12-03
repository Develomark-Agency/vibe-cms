import { getSchema, HttpError, pagesType } from "../../config.ts";
import type { DocumentData } from "../../schema/types.ts";
import type { Session } from "../../server/index.ts";
import { can, require } from "../auth.ts";
import { and, eq, isNotNull } from "drizzle-orm";
import { documents } from "../../db/schema.ts";
import { covers, type RedirectSource, type RuleInput } from "../../redirects.ts";
import { toRedirect, type RedirectFilter } from "../redirects.ts";
import type { TrashedDocument } from "./trash.ts";
import { parseCopy } from "./rows.ts";
import type { Engine } from "./index.ts";

/** Redirect rules, and the ones publishing, scheduling and deleting make on their own. */
export const redirectsMethods = {
  requireRedirects(this: Engine, action: "read" | "write"): Session | null {
    if(this.scope.trusted && !this.scope.session) return null;
    return require(this.state, this.scope.session, { action, scope: "redirects" });
  },

  async listRedirects(this: Engine, filter: RedirectFilter = {}) {
    this.requireRedirects("read");
    return { ...(await this.state.redirects.list(filter)), hasUrls: Object.keys(this.config.schemas).some(type => this.hasUrl(type)) };
  },

  /** Live pages a rule from `from` would hide, as readable warnings. */
  async shadowedPages(this: Engine, from: string): Promise<string[]> {
    const warnings: string[] = [];
    for(const type of Object.keys(this.config.schemas)) {
      if(!this.hasUrl(type)) continue;
      const rows = await this.orm.select({ id: documents.id, locale: documents.locale, published: documents.published })
        .from(documents).where(and(eq(documents.type, type), isNotNull(documents.published))).limit(5000);
      for(const row of rows) {
        const doc = parseCopy(getSchema(this.config, type), row.published);
        const url = this.documentUrl(type, doc, row.id, row.locale);
        if(url && covers(from, url)) warnings.push(`${url} is a live page (${this.titleOf(type, doc)}); the redirect would hide it`);
        if(warnings.length >= 3) return warnings;
      }
    }
    return warnings;
  },

  async createRedirect(this: Engine, input: RuleInput & { locale?: string | null, deletedDocument?: { id: string, type: string } }, options: { source?: RedirectSource, documentId?: string | null, warn?: boolean } = {}) {
    const session = this.requireRedirects("write");
    // A redirect for a page that was just deleted is tied to it: restoring the page takes the redirect away.
    const deleted = input.deletedDocument;
    if(deleted) getSchema(this.config, deleted.type);
    const { row, repointed } = await this.state.redirects.save(input, {
      source: deleted ? "trash" : options.source ?? "manual",
      documentId: deleted?.id ?? options.documentId,
      documentType: deleted?.type,
      locale: input.locale,
      by: session?.sub ?? null
    });
    this.note({ label: `${row.from} → ${row.to}`, ...(repointed.length ? { repointed: repointed.length } : {}) });
    const warnings = options.warn === false ? [] : await this.shadowedPages(row.from);
    return { redirect: toRedirect(row), repointed: repointed.length, warnings };
  },

  async updateRedirect(this: Engine, id: string, patch: Partial<RuleInput> & { locale?: string | null }) {
    const session = this.requireRedirects("write");
    const current = await this.state.redirects.get(id);
    if(!current) throw new HttpError(404, "Redirect not found");
    const input: RuleInput = {
      from: patch.from ?? current.from,
      to: patch.to ?? current.to,
      status: patch.status ?? current.status,
      keepQuery: patch.keepQuery ?? current.keep_query === 1
    };
    const { row, repointed } = await this.state.redirects.save(input, {
      source: current.source,
      documentId: current.document_id,
      documentType: current.document_type,
      locale: patch.locale === undefined ? current.locale : patch.locale,
      by: session?.sub ?? null
    }, id);
    this.note({ id, label: `${row.from} → ${row.to}`, ...(repointed.length ? { repointed: repointed.length } : {}) });
    return { redirect: toRedirect(row), repointed: repointed.length, warnings: row.from === current.from ? [] : await this.shadowedPages(row.from) };
  },

  /** Turns a paused redirect back on: it sends visitors away again, ahead of the page published where it starts. */
  async resumeRedirect(this: Engine, id: string) {
    this.requireRedirects("write");
    const row = await this.state.redirects.get(id);
    if(!row) throw new HttpError(404, "Redirect not found");
    if(row.paused_by) await this.state.redirects.resume([id]);
    this.note({ id, label: `${row.from} → ${row.to}` });
    return { redirect: toRedirect({ ...row, paused_by: null }) };
  },

  async deleteRedirect(this: Engine, id: string) {
    this.requireRedirects("write");
    const row = await this.state.redirects.remove(id);
    this.note({ id, label: `${row.from} → ${row.to}` });
    return { deleted: true as const };
  },

  /** Adds many rules, e.g. from a CSV: each that can't be added is skipped with the reason. */
  async importRedirects(this: Engine, rows: Array<RuleInput & { locale?: string | null }>) {
    const session = this.requireRedirects("write");
    if(rows.length > 5000) throw new HttpError(400, "Import up to 5000 redirects at a time");
    const skipped: Array<{ row: number, from: string, reason: string }> = [];
    let created = 0;
    for(const [index, input] of rows.entries()) {
      try {
        await this.state.redirects.save(input, { source: "manual", locale: input.locale, by: session?.sub ?? null });
        created++;
      } catch (error) {
        if(!(error instanceof HttpError)) throw error;
        skipped.push({ row: index + 1, from: input.from, reason: error.message });
      }
    }
    this.note({ created, skipped: skipped.length });
    return { created, skipped };
  },

  /**
   * The redirect publishing would offer: where this document lived when last published and where its
   * working copy puts it now. Null when it has no URL or the URL isn't changing.
   */
  /** Where the live copy of a document lives on the site, or null when it isn't published or has no address. */
  async currentUrl(this: Engine, type: string, id: string, localeInput?: string): Promise<string | null> {
    const locale = this.locale(localeInput);
    require(this.state, this.scope.session, { action: "read", type });
    if(!this.hasUrl(type)) return null;
    const row = (await this.workingRows(id)).find(r => r.type === type && r.locale === locale);
    if(!row?.published) return null;
    return this.documentUrl(type, parseCopy(getSchema(this.config, type), row.published), id, locale);
  },

  async suggestRedirect(this: Engine, type: string, id: string, localeInput?: string): Promise<{ from: string, to: string, exists: boolean } | null> {
    const locale = this.locale(localeInput);
    require(this.state, this.scope.session, { action: "read", type });
    if(!this.hasUrl(type)) return null;
    const row = (await this.workingRows(id)).find(r => r.type === type && r.locale === locale);
    if(!row?.published || !row.draft) return null;
    const schema = getSchema(this.config, type);
    const from = this.documentUrl(type, parseCopy(schema, row.published), id, locale);
    const to = this.documentUrl(type, parseCopy(schema, row.draft), id, locale);
    if(!from || !to || from === to) return null;
    return { from, to, exists: Boolean(await this.state.redirects.byFrom(from)) };
  },

  /** After a publish: drops the redirect from where the page now lives, and adds one from where it was if asked. */
  /** When a scheduled publish has run: the redirect it was asked for, as `from → to`, if one was made. */
  async redirectAfterSchedule(this: Engine, item: { type: string, id: string, locale: string, created_by: string, redirect: number }, wasLive: string | null, nowLive: string | null): Promise<string | undefined> {
    if(!nowLive) return undefined;
    try {
      const schema = getSchema(this.config, item.type);
      const result = await this.redirectAfterPublish(item.type, item.id, item.locale, parseCopy(schema, wasLive), parseCopy(schema, nowLive), item.redirect === 1, item.created_by);
      return result?.created ? `${result.from} → ${result.to}` : undefined;
    } catch (error) {
      // The publish happened; a redirect that couldn't be made shouldn't stop the rest of the queue.
      console.error(`vibe-cms: the redirect for a scheduled publish of ${item.id} couldn't be made`, error);
      return undefined;
    }
  },

  async redirectAfterPublish(this: Engine, type: string, id: string, locale: string, before: DocumentData | null, after: DocumentData, want: boolean, by: string | null = this.scope.session?.sub ?? null) {
    if(!this.hasUrl(type)) return undefined;
    const from = this.documentUrl(type, before, id, locale);
    const to = this.documentUrl(type, after, id, locale);
    if(to !== from && this.isPages(type)) {
      // Arriving at an address a redirect starts at pauses it; leaving one gives back the rules it paused.
      if(to) await this.pauseRedirectAt(id, to);
      if(from) await this.resumePausedRedirects(id);
    }
    if(!from || !to || from === to) return undefined;
    try {
      // A page that moved back to an address it had no longer needs the redirect that left it.
      await this.state.redirects.removeAutomatic(id, { from: to });
      if(!want) return undefined;
      const session = this.scope.session;
      if(session && !can(this.state, session, { action: "write", scope: "redirects" })) {
        return { from, to, created: false, reason: "You can't manage redirects" };
      }
      const taken = await this.state.redirects.byFrom(from);
      // A rule that was there before the page (just back in effect, as the page left) keeps the address.
      if(taken && (taken.source === "manual" || taken.document_id !== id)) return { from, to, created: false, reason: `There's already a redirect from ${from}` };
      await this.state.redirects.save({ from, to }, { source: "slug-change", documentId: id, documentType: type, locale, by, replace: true });
      this.note({ redirect: `${from} → ${to}` });
      return { from, to, created: true };
    } catch (error) {
      if(!(error instanceof HttpError)) throw error;
      return { from, to, created: false, reason: error.message };
    }
  },

  /**
   * A page arriving at `url` pauses the exact rule starting there, which would otherwise send its visitors
   * away before the page is looked up. Nothing is deleted: the rule works again once the page leaves, and
   * a rule made after the page was published there stays in effect (whatever was set last wins).
   */
  async pauseRedirectAt(this: Engine, id: string, url: string) {
    const rule = await this.state.redirects.byFrom(url);
    if(!rule || rule.paused_by || rule.document_id === id) return;
    await this.state.redirects.pause(rule.id, id);
    this.note({ redirectPaused: `${rule.from} → ${rule.to}` });
  },

  /** Puts back in effect the rules a page paused at addresses where it no longer lives, in any language. */
  async resumePausedRedirects(this: Engine, id: string) {
    const paused = await this.state.redirects.pausedBy(id);
    if(!paused.length) return;
    const type = pagesType(this.config);
    const live = new Set<string>();
    if(type) {
      const schema = getSchema(this.config, type);
      const rows = await this.orm.select({ locale: documents.locale, published: documents.published }).from(documents)
        .where(and(eq(documents.id, id), eq(documents.type, type), isNotNull(documents.published)));
      for(const row of rows) {
        const url = this.documentUrl(type, parseCopy(schema, row.published), id, row.locale);
        if(url) live.add(url);
      }
    }
    const resumed = paused.filter(rule => !live.has(rule.from));
    if(!resumed.length) return;
    await this.state.redirects.resume(resumed.map(rule => rule.id));
    this.note({ redirectResumed: resumed.map(rule => `${rule.from} → ${rule.to}`).join(", ") });
  },

  /** After trashing a page: sends each language's live URL to `target`. */
  async redirectAfterTrash(this: Engine, type: string, id: string, rows: TrashedDocument[], target: string) {
    const results: Array<{ from: string, to: string, created: boolean, reason?: string }> = [];
    const schema = getSchema(this.config, type);
    for(const row of rows) {
      const from = row.published ? this.documentUrl(type, parseCopy(schema, row.published), id, row.locale) : null;
      if(!from) continue;
      try {
        const taken = await this.state.redirects.byFrom(from);
        if(taken && taken.source === "manual") throw new HttpError(409, `There's already a redirect from ${from}`);
        await this.state.redirects.save({ from, to: target }, { source: "trash", documentId: id, documentType: type, locale: row.locale, by: this.scope.session?.sub ?? null, replace: true });
        results.push({ from, to: target, created: true });
      } catch (error) {
        if(!(error instanceof HttpError)) throw error;
        results.push({ from, to: target, created: false, reason: error.message });
      }
    }
    if(results.some(r => r.created)) this.note({ redirect: results.filter(r => r.created).map(r => `${r.from} → ${r.to}`).join(", ") });
    return results;
  }
};
