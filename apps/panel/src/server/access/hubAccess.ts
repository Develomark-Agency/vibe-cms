import { eq } from "drizzle-orm";
import { PanelError } from "vibe-cms/panel";
import * as t from "../schema.ts";
import { db, type Env, type SessionRow } from "../shared.ts";

export const HUB_PERMISSIONS = ["members", "roles", "templates", "addSites", "removeSites"] as const;
export type HubPermission = typeof HUB_PERMISSIONS[number];

/** Built-in hub roles; custom ones live in `hub_roles`. */
export const OWNER = "owner";
export const ADMIN = "admin";
export const MEMBER = "member";
export const BUILT_IN = new Set([OWNER, ADMIN, MEMBER]);

export interface HubAccess {
  sub: string,
  member: t.MemberRow | null,
  role: string | null,
  permissions: HubPermission[],
  /** The hub's owner or an admin: sees and manages every site. */
  admin: boolean,
  owner: boolean
}

export async function rolePermissions(env: Env, role: string | null): Promise<HubPermission[]> {
  if(role === OWNER || role === ADMIN) return [...HUB_PERMISSIONS];
  if(!role || role === MEMBER) return [];
  const [row] = await db(env).select().from(t.hubRoles).where(eq(t.hubRoles.name, role));
  if(!row) return [];
  return (JSON.parse(row.permissions) as string[]).filter((p): p is HubPermission => (HUB_PERMISSIONS as readonly string[]).includes(p));
}

export async function hubAccess(env: Env, session: SessionRow): Promise<HubAccess> {
  const [member] = await db(env).select().from(t.members).where(eq(t.members.sub, session.sub));
  const role = member?.role ?? null;
  return {
    sub: session.sub,
    member: member ?? null,
    role,
    permissions: await rolePermissions(env, role),
    admin: role === OWNER || role === ADMIN,
    owner: role === OWNER
  };
}

export function requirePermission(access: HubAccess, permission: HubPermission) {
  if(!access.permissions.includes(permission)) throw new PanelError(403, "You don't have permission to do that on this panel");
}
