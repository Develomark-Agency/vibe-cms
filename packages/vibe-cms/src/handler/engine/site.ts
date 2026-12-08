import { HttpError } from "../../config.ts";
import { isRecord } from "../../schema/validate/index.ts";
import { BACKUP_ACCESS_KEY, backupAccess, require } from "../auth.ts";
import { detectFavicon, inlineIcon } from "../favicon.ts";
import { eq } from "drizzle-orm";
import { meta } from "../../db/schema.ts";
import { getMeta } from "../db.ts";
import type { D1 } from "../platform.ts";
import type { Engine } from "./index.ts";

/** How the site presents itself in the editor and the panel, as editors set it on the Site page. */
export interface SiteSettings {
  id: string,
  /** The saved name, else the host name. */
  name: string,
  /** `#rrggbb`, or null for the neutral default. */
  accent: string | null,
  /** The icon chosen on the Site page. */
  icon: { id: string, url: string } | null,
  /** The site's own favicon, found on its home page. Shown when no icon is chosen. */
  favicon: string | null,
  /**
   * Whether uploads lose their location and camera details, keeping orientation. The editor asks
   * when a photo has them, suggesting this; uploads from the CLI and agents follow it. Default true.
   */
  stripMetadata: boolean,
  /** Whether the site's hub may back it up on a schedule. Off until turned on from the Site page. */
  backups: boolean
}

export interface SiteSettingsPatch {
  name?: string,
  accent?: string | null,
  /** Asset ID; null removes the icon. */
  icon?: string | null,
  stripMetadata?: boolean
}

interface StoredSite {
  name?: string,
  accent?: string,
  icon?: string,
  /** Only stored when it differs from the default. */
  stripMetadata?: false,
  /** How long deleted items stay in the trash. Only stored when it differs from the default. */
  trashDays?: number,
  /** How long activity is kept. Only stored when it differs from the default. */
  activityDays?: number
}

/** What the CMS has seen of the site from its requests, refreshed daily. */
interface DetectedSite {
  host: string,
  /** Root-relative when it's on the site itself. */
  favicon: string | null,
  /** The favicon's bytes as a `data:` URI, for panels on other origins. Only when it's on the site and small. */
  inline?: string,
  checked: number
}

export const SITE_KEY = "site";
const DETECTED_KEY = "site_detected";
const DETECT_EVERY = 24 * 60 * 60 * 1000;
// Sooner when there was none, so a favicon added in development shows up.
const DETECT_NONE_EVERY = 5 * 60 * 1000;
/**
 * When a look started, so a stored site isn't looked at twice at once. A time, not the look's promise: another
 * request can't await it on Workers. A look that never reports back (its request ended) stops counting after a minute.
 */
const detecting = new WeakMap<D1, number>();
const DETECT_RUNNING = 60_000;

const HEX = /^#[0-9a-f]{6}$/i;

/** The site's own settings, and what the CMS has seen of the site. */
export const siteMethods = {
  async storedSite(this: Engine): Promise<StoredSite> {
    const raw = await getMeta(this.db, SITE_KEY);
    if(!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed as StoredSite : {};
  },

  async detectedSite(this: Engine): Promise<DetectedSite | null> {
    const raw = await getMeta(this.db, DETECTED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return isRecord(parsed) ? parsed as unknown as DetectedSite : null;
  },

  /**
   * Looks at the site from a request's origin: its host and favicon. The first look waits; later
   * ones refresh in the background once a day. In-process callers (no origin) only read what's stored,
   * which also keeps the site's own pages from triggering a look while they render.
   */
  async detect(this: Engine): Promise<DetectedSite | null> {
    const stored = await this.detectedSite();
    const { origin } = this.scope;
    const { siteFetch } = this.state;
    if(!origin || !siteFetch) return stored;
    const host = new URL(origin).hostname;
    if(stored && stored.host === host && Date.now() - stored.checked < (stored.favicon ? DETECT_EVERY : DETECT_NONE_EVERY)) return stored;
    const running = detecting.get(this.db);
    if(stored && running !== undefined && Date.now() - running < DETECT_RUNNING) return stored;
    // With nothing stored, this request looks for itself even if another is looking: it waits for the answer.
    const started = Date.now();
    detecting.set(this.db, started);
    const pending = detectFavicon(origin, siteFetch).then(async favicon => {
      const inline = favicon?.startsWith("/") ? await inlineIcon(origin, favicon, siteFetch) : null;
      const next: DetectedSite = { host, favicon, ...inline && { inline }, checked: Date.now() };
      await this.putMeta(DETECTED_KEY, JSON.stringify(next));
      return next;
    }).catch(() => stored).finally(() => {
      if(detecting.get(this.db) === started) detecting.delete(this.db);
    });
    if(!stored) return pending;
    this.scope.ctx?.waitUntil(pending);
    return stored;
  },

  /** The detected favicon as a `data:` URI, when it could be read; what a panel on another origin shows. */
  async faviconData(this: Engine): Promise<string | null> {
    return (await this.detect())?.inline ?? null;
  },

  /** Public: the panel shows sites by these before anyone signs in. */
  async site(this: Engine): Promise<SiteSettings> {
    const [stored, detected, backups] = await Promise.all([this.storedSite(), this.detect(), backupAccess(this.db)]);
    const row = stored.icon ? await this.assetRow(stored.icon) : null;
    const favicon = detected?.favicon ?? null;
    return {
      id: this.state.siteId,
      name: stored.name ?? detected?.host ?? (this.scope.origin ? new URL(this.scope.origin).hostname : "Untitled site"),
      accent: stored.accent ?? null,
      icon: row ? { id: row.id, url: this.assetUrl(row) } : null,
      favicon: favicon?.startsWith("/") ? `${this.scope.origin}${favicon}` : favicon,
      stripMetadata: stored.stripMetadata ?? true,
      backups
    };
  },

  /**
   * Lets the site's hub take snapshots and restore them as itself, or stops it. Kept apart from the `site`
   * settings so restoring a snapshot can't turn it on or off.
   */
  async setBackupAccess(this: Engine, enabled: boolean): Promise<{ enabled: boolean }> {
    if(!this.scope.trusted || this.scope.session) require(this.state, this.scope.session, { action: "write", scope: "scheduledBackups" });
    if(enabled) await this.putMeta(BACKUP_ACCESS_KEY, "1");
    else await this.orm.delete(meta).where(eq(meta.key, BACKUP_ACCESS_KEY));
    this.note({ enabled });
    return { enabled };
  },

  async updateSite(this: Engine, patch: SiteSettingsPatch): Promise<SiteSettings> {
    if(!this.scope.trusted || this.scope.session) require(this.state, this.scope.session, { action: "write", scope: "site" });
    const next = await this.storedSite();
    if(patch.name !== undefined) {
      const name = patch.name.trim();
      if(!name || name.length > 80) throw new HttpError(400, "The name needs 1-80 characters");
      next.name = name;
    }
    if(patch.accent !== undefined) {
      if(patch.accent === null) delete next.accent;
      else if(HEX.test(patch.accent)) next.accent = patch.accent.toLowerCase();
      else throw new HttpError(400, "accent must be a #rrggbb color");
    }
    if(patch.icon !== undefined) {
      if(patch.icon === null) {
        delete next.icon;
      } else {
        const row = await this.assetRow(patch.icon);
        if(!row) throw new HttpError(400, "Icon asset not found");
        if(!row.mime.startsWith("image/")) throw new HttpError(400, "The icon has to be an image");
        next.icon = row.id;
      }
    }
    if(patch.stripMetadata !== undefined) {
      if(patch.stripMetadata) delete next.stripMetadata;
      else next.stripMetadata = false;
    }
    await this.putMeta(SITE_KEY, JSON.stringify(next));
    return this.site();
  }
};
