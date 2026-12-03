import { eq, inArray } from "drizzle-orm";
import type { PanelSite } from "vibe-cms/panel";
import * as t from "../schema.ts";
import { db, type Env } from "../shared.ts";
import { ADMIN, OWNER, type HubAccess } from "./hubAccess.ts";
import { assignReach, type SiteRole } from "./siteRoles.ts";
import { canManageSite } from "./sitePermissions.ts";

export async function siteAccess(env: Env, access: HubAccess, site: PanelSite) {
  const orm = db(env);
  const [row] = await orm.select().from(t.sites).where(eq(t.sites.id, site.id));
  const [grants, admins, assignments, template] = await Promise.all([
    orm.select({ sub: t.siteGrants.sub, grantedAt: t.siteGrants.granted_at, grantedBy: t.siteGrants.granted_by, email: t.members.email, name: t.members.name })
      .from(t.siteGrants).leftJoin(t.members, eq(t.members.sub, t.siteGrants.sub)).where(eq(t.siteGrants.site_id, site.id)),
    orm.select().from(t.members).where(inArray(t.members.role, [OWNER, ADMIN])),
    orm.select().from(t.siteAssignments).where(eq(t.siteAssignments.site_id, site.id)),
    row?.template_id ? orm.select({ id: t.templates.id, name: t.templates.name }).from(t.templates).where(eq(t.templates.id, row.template_id)) : Promise.resolve([])
  ]);
  const manage = await canManageSite(env, access, site.id);
  let roles: SiteRole[] | null = null;
  let rolesError: string | null = null;
  let reach: Awaited<ReturnType<typeof assignReach>> = null;
  try {
    reach = await assignReach(env, access, site);
    roles = reach?.roles ?? null;
  } catch (error) {
    rolesError = (error as Error).message;
  }
  return {
    site: { ...site, addedBy: row?.added_by ?? null, addedAt: row?.added_at ?? null },
    canManage: manage,
    /** Whether this person may give people roles here, and which. */
    canAssign: Boolean(reach),
    assignable: reach?.assignable ?? [],
    owners: [
      ...admins.filter(m => m.sub).map(m => ({ sub: m.sub!, email: m.email, name: m.name, kind: m.role as "owner" | "admin", grantedAt: null as number | null, adder: false })),
      ...grants.filter(g => !admins.some(m => m.sub === g.sub)).map(g => ({ sub: g.sub, email: g.email, name: g.name, kind: "grant" as const, grantedAt: g.grantedAt, adder: g.sub === row?.added_by }))
    ],
    people: assignments.map(a => ({
      principal: a.principal,
      email: a.email,
      name: a.name,
      invited: a.principal.startsWith("email:"),
      roles: JSON.parse(a.roles) as string[]
    })),
    roles,
    rolesError,
    template: row?.template_state ? {
      id: row.template_id,
      name: template[0]?.name ?? null,
      state: row.template_state,
      skipped: JSON.parse(row.template_skipped ?? "[]") as string[],
      error: row.template_error,
      attempts: row.template_attempts
    } : null
  };
}
