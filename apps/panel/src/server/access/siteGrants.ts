import { and, eq } from "drizzle-orm";
import { PanelError } from "vibe-cms/panel";
import * as t from "../schema.ts";
import { db, type Env } from "../shared.ts";
import type { HubAccess } from "./hubAccess.ts";
import { now } from "./now.ts";

/** Lets another member manage the site. Hub admins only: a site's adder can't hand it on. */
export async function grantSite(env: Env, access: HubAccess, siteId: string, sub: unknown) {
  if(!access.admin) throw new PanelError(403, "Only the panel's owner and admins can make someone a site owner");
  if(typeof sub !== "string" || !sub) throw new PanelError(400, "Expected sub");
  const [member] = await db(env).select({ id: t.members.id }).from(t.members).where(eq(t.members.sub, sub));
  if(!member) throw new PanelError(400, "Only members of the panel can own sites");
  await db(env).insert(t.siteGrants).values({ site_id: siteId, sub, kind: "owner", granted_by: access.sub, granted_at: now() }).onConflictDoNothing();
}

export async function revokeSite(env: Env, access: HubAccess, siteId: string, sub: string) {
  if(!access.admin) throw new PanelError(403, "Only the panel's owner and admins can change site owners");
  await db(env).delete(t.siteGrants).where(and(eq(t.siteGrants.site_id, siteId), eq(t.siteGrants.sub, sub)));
}

/** Records the adder as the site's owner on the hub. */
export async function grantAdder(env: Env, siteId: string, sub: string) {
  await db(env).insert(t.siteGrants).values({ site_id: siteId, sub, kind: "owner", granted_by: "added", granted_at: now() }).onConflictDoNothing();
}
