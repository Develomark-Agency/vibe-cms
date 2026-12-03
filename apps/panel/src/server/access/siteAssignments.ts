import { and, eq, sql } from "drizzle-orm";
import { PanelError, type PanelSite } from "vibe-cms/panel";
import * as t from "../schema.ts";
import { db, type Env } from "../shared.ts";
import type { HubAccess } from "./hubAccess.ts";
import { normalizeEmail } from "./normalizeEmail.ts";
import { now } from "./now.ts";
import { requireAssignable } from "./siteRoles.ts";

/** Gives someone roles on a site, by email (resolved to their `sub` at sign-in) or by `sub`. */
export async function assign(env: Env, access: HubAccess, site: Pick<PanelSite, "id" | "admin">, input: { email?: unknown, sub?: unknown, roles?: unknown }) {
  const siteId = site.id;
  if(!Array.isArray(input.roles) || input.roles.some(r => typeof r !== "string" || r === "owner")) throw new PanelError(400, "Expected roles as a list of the site's role names");
  const roles = [...new Set(input.roles as string[])];
  const orm = db(env);
  let principal: string;
  let email: string | null = null;
  let name: string | null = null;
  if(typeof input.sub === "string" && input.sub) {
    principal = input.sub;
    const [member] = await orm.select().from(t.members).where(eq(t.members.sub, principal));
    email = member?.email ?? null;
    name = member?.name ?? null;
  } else {
    email = normalizeEmail(input.email);
    const [member] = await orm.select().from(t.members).where(and(eq(t.members.email, email), sql`${t.members.sub} IS NOT NULL`)).limit(1);
    const [seen] = member ? [] : await orm.select({ sub: t.sessions.sub, name: t.sessions.name }).from(t.sessions).where(eq(t.sessions.email, email)).limit(1);
    principal = member?.sub ?? seen?.sub ?? `email:${email}`;
    name = member?.name ?? seen?.name ?? null;
  }
  // Up to your own: the roles given, and the roles they had.
  const [before] = await orm.select({ roles: t.siteAssignments.roles }).from(t.siteAssignments).where(and(eq(t.siteAssignments.site_id, siteId), eq(t.siteAssignments.principal, principal)));
  await requireAssignable(env, access, site, [...roles, ...before ? JSON.parse(before.roles) as string[] : []]);
  if(roles.length === 0) {
    await orm.delete(t.siteAssignments).where(and(eq(t.siteAssignments.site_id, siteId), eq(t.siteAssignments.principal, principal)));
    return { principal, roles };
  }
  const value = JSON.stringify(roles);
  await orm.insert(t.siteAssignments)
    .values({ site_id: siteId, principal, email, name, roles: value, assigned_by: access.sub, assigned_at: now() })
    .onConflictDoUpdate({ target: [t.siteAssignments.site_id, t.siteAssignments.principal], set: { roles: value, assigned_by: access.sub, assigned_at: now() } });
  return { principal, roles };
}

export async function unassign(env: Env, access: HubAccess, site: Pick<PanelSite, "id" | "admin">, principal: string) {
  const siteId = site.id;
  const [before] = await db(env).select({ roles: t.siteAssignments.roles }).from(t.siteAssignments).where(and(eq(t.siteAssignments.site_id, siteId), eq(t.siteAssignments.principal, principal)));
  await requireAssignable(env, access, site, before ? JSON.parse(before.roles) as string[] : []);
  await db(env).delete(t.siteAssignments).where(and(eq(t.siteAssignments.site_id, siteId), eq(t.siteAssignments.principal, principal)));
}
