import { and, eq } from "drizzle-orm";
import { PanelError } from "vibe-cms/panel";
import * as t from "../schema.ts";
import { db, type Env } from "../shared.ts";
import { ADMIN, OWNER, type HubAccess } from "./hubAccess.ts";

/** The sites someone sees: all of them for owners and admins, else those they manage or have a role on. */
export async function visibleSiteIds(env: Env, access: HubAccess): Promise<Set<string> | "all"> {
  if(access.admin) return "all";
  const orm = db(env);
  const [grants, assignments] = await Promise.all([
    orm.select({ id: t.siteGrants.site_id }).from(t.siteGrants).where(eq(t.siteGrants.sub, access.sub)),
    orm.select({ id: t.siteAssignments.site_id }).from(t.siteAssignments).where(eq(t.siteAssignments.principal, access.sub))
  ]);
  return new Set([...grants, ...assignments].map(row => row.id));
}

export async function canSeeSite(env: Env, access: HubAccess, siteId: string): Promise<boolean> {
  const visible = await visibleSiteIds(env, access);
  return visible === "all" || visible.has(siteId);
}

/** Owners and admins, and whoever holds a grant for the site (its adder). */
export async function canManageSite(env: Env, access: HubAccess, siteId: string): Promise<boolean> {
  if(access.admin) return true;
  const [grant] = await db(env).select({ sub: t.siteGrants.sub }).from(t.siteGrants).where(and(eq(t.siteGrants.site_id, siteId), eq(t.siteGrants.sub, access.sub)));
  return Boolean(grant);
}

export async function requireSiteManager(env: Env, access: HubAccess, siteId: string) {
  if(!await canManageSite(env, access, siteId)) throw new PanelError(403, "Only this site's owners can do that");
}

export async function requireVisibleSite(env: Env, access: HubAccess, siteId: string) {
  if(!await canSeeSite(env, access, siteId)) throw new PanelError(404, "Unknown site");
}

/**
 * What the hub tells a site about someone, besides who they are: the roles it assigned them there, and
 * whether they manage the site (`siteAdmin`).
 */
export async function siteClaims(env: Env, sub: string, siteId: string): Promise<{ roles: string[], siteAdmin: boolean }> {
  const orm = db(env);
  const [member] = await orm.select({ role: t.members.role }).from(t.members).where(eq(t.members.sub, sub));
  const [grant] = await orm.select({ sub: t.siteGrants.sub }).from(t.siteGrants).where(and(eq(t.siteGrants.site_id, siteId), eq(t.siteGrants.sub, sub)));
  const [assignment] = await orm.select({ roles: t.siteAssignments.roles }).from(t.siteAssignments).where(and(eq(t.siteAssignments.site_id, siteId), eq(t.siteAssignments.principal, sub)));
  return {
    roles: assignment ? JSON.parse(assignment.roles) as string[] : [],
    siteAdmin: member?.role === OWNER || member?.role === ADMIN || Boolean(grant)
  };
}
