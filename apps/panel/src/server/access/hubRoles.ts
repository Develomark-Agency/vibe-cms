import { eq } from "drizzle-orm";
import { PanelError } from "vibe-cms/panel";
import * as t from "../schema.ts";
import { db, type Env } from "../shared.ts";
import { ADMIN, BUILT_IN, HUB_PERMISSIONS, MEMBER, OWNER, requirePermission, rolePermissions, type HubAccess, type HubPermission } from "./hubAccess.ts";
import { now } from "./now.ts";

export async function listHubRoles(env: Env) {
  const rows = await db(env).select().from(t.hubRoles).orderBy(t.hubRoles.name);
  return [
    { name: OWNER, permissions: [...HUB_PERMISSIONS], builtIn: true },
    { name: ADMIN, permissions: [...HUB_PERMISSIONS], builtIn: true },
    { name: MEMBER, permissions: [] as HubPermission[], builtIn: true },
    ...rows.map(row => ({ name: row.name, permissions: JSON.parse(row.permissions) as HubPermission[], builtIn: false }))
  ];
}

/**
 * Someone without the owner's or an admin's reach may only create, change and hand out hub roles
 * whose permissions they hold themselves, and never owner or admin.
 */
export async function requireHubRoleWithin(env: Env, access: HubAccess, role: string) {
  if(access.admin) return;
  if(role === OWNER || role === ADMIN) throw new PanelError(403, "Only the owner and admins can give out or change the owner and admin roles");
  const extra = (await rolePermissions(env, role)).filter(p => !access.permissions.includes(p));
  if(extra.length) throw new PanelError(403, `${role} goes beyond your own permissions: ${extra.join(", ")}`);
}

export async function saveHubRole(env: Env, access: HubAccess, name: string, permissions: unknown) {
  requirePermission(access, "roles");
  if(BUILT_IN.has(name)) throw new PanelError(400, `${name} is built in`);
  if(!/^[a-z][a-z0-9 _-]{0,39}$/i.test(name)) throw new PanelError(400, "Role names are letters, digits, spaces, - and _, up to 40 characters");
  if(!Array.isArray(permissions) || permissions.some(p => !(HUB_PERMISSIONS as readonly string[]).includes(p))) {
    throw new PanelError(400, `Permissions are any of ${HUB_PERMISSIONS.join(", ")}`);
  }
  // Up to your own: what the role had, and what it gets.
  await requireHubRoleWithin(env, access, name);
  const extra = (permissions as string[]).filter(p => !access.admin && !access.permissions.includes(p as HubPermission));
  if(extra.length) throw new PanelError(403, `That goes beyond your own permissions: ${extra.join(", ")}`);
  const value = JSON.stringify([...new Set(permissions as string[])]);
  await db(env).insert(t.hubRoles).values({ name, permissions: value, updated_by: access.sub, updated_at: now() })
    .onConflictDoUpdate({ target: t.hubRoles.name, set: { permissions: value, updated_by: access.sub, updated_at: now() } });
}

export async function deleteHubRole(env: Env, access: HubAccess, name: string) {
  requirePermission(access, "roles");
  if(BUILT_IN.has(name)) throw new PanelError(400, `${name} is built in`);
  await requireHubRoleWithin(env, access, name);
  const [used] = await db(env).select({ id: t.members.id }).from(t.members).where(eq(t.members.role, name)).limit(1);
  if(used) throw new PanelError(409, "Some people still have this role. Give them another one first.");
  await db(env).delete(t.hubRoles).where(eq(t.hubRoles.name, name));
}

export async function checkRole(env: Env, role: unknown): Promise<string> {
  if(typeof role !== "string" || !role) throw new PanelError(400, "Expected a hub role");
  if(BUILT_IN.has(role)) return role;
  const [row] = await db(env).select({ name: t.hubRoles.name }).from(t.hubRoles).where(eq(t.hubRoles.name, role));
  if(!row) throw new PanelError(400, `Unknown hub role: ${role}`);
  return role;
}
