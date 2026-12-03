import { eq, sql } from "drizzle-orm";
import { PanelError } from "vibe-cms/panel";
import * as t from "../schema.ts";
import { db, type Env } from "../shared.ts";
import { ADMIN, MEMBER, OWNER, requirePermission, type HubAccess } from "./hubAccess.ts";
import { checkRole, requireHubRoleWithin } from "./hubRoles.ts";
import { newId } from "./newId.ts";
import { normalizeEmail } from "./normalizeEmail.ts";
import { now } from "./now.ts";

export async function listMembers(env: Env) {
  const orm = db(env);
  const [rows, grants, assignments, siteCount] = await Promise.all([
    orm.select().from(t.members).orderBy(t.members.added_at),
    orm.select({ sub: t.siteGrants.sub, n: sql<number>`count(*)` }).from(t.siteGrants).groupBy(t.siteGrants.sub),
    orm.select({ principal: t.siteAssignments.principal, site: t.sites.name }).from(t.siteAssignments).innerJoin(t.sites, eq(t.sites.id, t.siteAssignments.site_id)),
    orm.select({ n: sql<number>`count(*)` }).from(t.sites)
  ]);
  const granted = new Map(grants.map(g => [g.sub, g.n]));
  return {
    sites: siteCount[0]?.n ?? 0,
    members: rows.map(row => {
      const keys = [row.sub, row.email && `email:${row.email}`].filter(Boolean);
      return {
        id: row.id,
        sub: row.sub,
        email: row.email,
        name: row.name,
        role: row.role,
        invited: !row.sub,
        addedAt: row.added_at,
        lastSeenAt: row.last_seen_at,
        managedSites: row.sub ? granted.get(row.sub) ?? 0 : 0,
        assignedSites: assignments.filter(a => keys.includes(a.principal)).map(a => a.site)
      };
    })
  };
}

export async function inviteMember(env: Env, access: HubAccess, input: { email?: unknown, role?: unknown }) {
  requirePermission(access, "members");
  const email = normalizeEmail(input.email);
  const role = await checkRole(env, input.role ?? MEMBER);
  if(role === OWNER) throw new PanelError(400, "There's one owner. Make them an admin instead.");
  await requireHubRoleWithin(env, access, role);
  const [existing] = await db(env).select().from(t.members).where(eq(t.members.email, email)).limit(1);
  if(existing) {
    if(existing.role === OWNER) throw new PanelError(409, "That's the owner");
    await requireHubRoleWithin(env, access, existing.role);
    await db(env).update(t.members).set({ role }).where(eq(t.members.id, existing.id));
    return { id: existing.id, email, role };
  }
  const id = newId("mem");
  await db(env).insert(t.members).values({ id, sub: null, email, name: null, role, added_by: access.sub, added_at: now() });
  return { id, email, role };
}

async function memberById(env: Env, id: string): Promise<t.MemberRow> {
  const [row] = await db(env).select().from(t.members).where(eq(t.members.id, id));
  if(!row) throw new PanelError(404, "No such member");
  return row;
}

export async function updateMember(env: Env, access: HubAccess, id: string, input: { role?: unknown }) {
  requirePermission(access, "members");
  const member = await memberById(env, id);
  const role = await checkRole(env, input.role);
  // The owner can't be demoted by anyone else, and nobody else can be made owner.
  if(member.role === OWNER) throw new PanelError(403, "The owner's role can't be changed");
  if(role === OWNER) {
    if(!access.owner) throw new PanelError(403, "Only the owner can hand the panel over");
    // Handing over: the old owner becomes an admin.
    await db(env).update(t.members).set({ role: ADMIN }).where(eq(t.members.sub, access.sub));
  }
  if((role === ADMIN || member.role === ADMIN) && !access.admin) throw new PanelError(403, "Only the owner and admins can change admins");
  if(role !== OWNER) {
    await requireHubRoleWithin(env, access, role);
    await requireHubRoleWithin(env, access, member.role);
  }
  await db(env).update(t.members).set({ role }).where(eq(t.members.id, id));
  return { id, role };
}

export async function removeMember(env: Env, access: HubAccess, id: string) {
  requirePermission(access, "members");
  const member = await memberById(env, id);
  if(member.role === OWNER) throw new PanelError(403, "The owner can't be removed");
  if(member.role === ADMIN && !access.admin) throw new PanelError(403, "Only the owner and admins can remove admins");
  await requireHubRoleWithin(env, access, member.role);
  const orm = db(env);
  await orm.delete(t.members).where(eq(t.members.id, id));
  if(member.sub) {
    await orm.delete(t.siteGrants).where(eq(t.siteGrants.sub, member.sub));
    await orm.delete(t.siteAssignments).where(eq(t.siteAssignments.principal, member.sub));
    // Signed out everywhere on the panel; site sessions run out on their own.
    await orm.delete(t.sessions).where(eq(t.sessions.sub, member.sub));
  }
  if(member.email) await orm.delete(t.siteAssignments).where(eq(t.siteAssignments.principal, `email:${member.email}`));
}
