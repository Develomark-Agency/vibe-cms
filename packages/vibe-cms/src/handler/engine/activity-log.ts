import { HttpError } from "../../config.ts";
import { can, require } from "../auth.ts";
import { DEFAULT_ACTIVITY_DAYS, listActivity, pruneActivity, type ActivityFilter } from "../activity.ts";
import { SITE_KEY } from "./site.ts";
import type { Engine } from "./index.ts";

/** The activity log: listing it and how long it is kept. */
export const activityLogMethods = {
  /**
   * The activity log, newest first. People with `viewActivity` (and owners) see everyone's; everyone else
   * only their own, so `actor` defaults to them and naming someone else is refused.
   */
  async listActivity(this: Engine, filter: ActivityFilter) {
    const session = this.scope.session;
    if(!session) throw new HttpError(401, "Sign in required");
    if(!can(this.state, session, { action: "read", scope: "activity" })) {
      if(filter.actor && filter.actor !== session.sub) throw new HttpError(403, "Not allowed to see other people's activity");
      filter = { ...filter, actor: session.sub };
    }
    return listActivity(this.db, filter);
  },

  /** How long activity is kept, as set on the Activity page. */
  async activityRetention(this: Engine): Promise<{ days: number }> {
    if(!this.scope.trusted && !this.scope.session) throw new HttpError(401, "Sign in required");
    return { days: (await this.storedSite()).activityDays ?? DEFAULT_ACTIVITY_DAYS };
  },

  async setActivityRetention(this: Engine, days: number): Promise<{ days: number }> {
    if(!this.scope.trusted || this.scope.session) require(this.state, this.scope.session, { action: "write", scope: "activityRetention" });
    const next = await this.storedSite();
    if(days === DEFAULT_ACTIVITY_DAYS) delete next.activityDays;
    else next.activityDays = days;
    await this.putMeta(SITE_KEY, JSON.stringify(next));
    this.note({ days });
    return { days };
  },

  /** Deletes activity entries older than the retention (90 days by default). Called from the `scheduled` handler. */
  async pruneActivity(this: Engine, now = Date.now()): Promise<void> {
    await pruneActivity(this.db, (await this.storedSite()).activityDays ?? DEFAULT_ACTIVITY_DAYS, now);
  }
};
