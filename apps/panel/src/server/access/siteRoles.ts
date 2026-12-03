import { PanelError, type PanelSite } from "vibe-cms/panel";
import type { RoleRules } from "vibe-cms";
import { beyondReach, type RoleSchema } from "vibe-cms/roles";
import { adminToken, apiBase } from "../hub.ts";
import type { Env } from "../shared.ts";
import type { HubAccess } from "./hubAccess.ts";
import { canManageSite, siteClaims } from "./sitePermissions.ts";

/** A hub → site call to the site's role API, as `sub` with the site admin claim. */
export async function siteRolesCall(env: Env, site: Pick<PanelSite, "id" | "admin">, sub: string, path: string, init: RequestInit = {}): Promise<unknown> {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${await adminToken(env, sub, site.id)}`);
  if(init.body) headers.set("content-type", "application/json");
  let response: Response;
  try {
    response = await fetch(`${apiBase(site)}/api${path}`, { ...init, headers });
  } catch {
    throw new PanelError(502, "The site couldn't be reached");
  }
  const data = await response.json().catch(() => ({})) as { error?: string };
  if(!response.ok) throw new PanelError(response.status === 404 ? 502 : response.status, data.error ?? `The site refused (${response.status})`);
  return data;
}

export interface SiteRole {
  name: string,
  rules: RoleRules,
  updatedBy: string | null,
  updatedAt: number | null,
  stale: string[]
}

/** A site's stored roles, read through its role API. */
export async function siteRoles(env: Env, site: Pick<PanelSite, "id" | "admin">, sub: string): Promise<SiteRole[]> {
  const data = await siteRolesCall(env, site, sub, "/roles") as { roles?: SiteRole[] };
  return data.roles ?? [];
}

/**
 * Who may give people roles on a site from the hub, and which roles: the site's owners on the hub may
 * give any. Someone whose own role on the site has Manage roles may give roles within their own.
 * Null: neither.
 */
export async function assignReach(env: Env, access: HubAccess, site: Pick<PanelSite, "id" | "admin">, roles?: SiteRole[]): Promise<{ full: boolean, roles: SiteRole[], assignable: string[] } | null> {
  if(await canManageSite(env, access, site.id)) {
    const all = roles ?? await siteRoles(env, site, access.sub);
    return { full: true, roles: all, assignable: all.map(role => role.name) };
  }
  const mine = (await siteClaims(env, access.sub, site.id)).roles;
  if(!mine.length) return null;
  const all = roles ?? await siteRoles(env, site, access.sub);
  const held = all.filter(role => mine.includes(role.name)).map(role => role.rules);
  if(!held.some(rules => rules.manageRoles)) return null;
  const schema = await siteRolesCall(env, site, access.sub, "/roles/schema") as RoleSchema;
  return { full: false, roles: all, assignable: all.filter(role => beyondReach(role.rules, held, schema).length === 0).map(role => role.name) };
}

export async function requireAssignable(env: Env, access: HubAccess, site: Pick<PanelSite, "id" | "admin">, names: string[]) {
  const reach = await assignReach(env, access, site);
  if(!reach) throw new PanelError(403, "Only this site's owners, and people who manage its roles, can do that");
  if(reach.full) return;
  const beyond = names.filter(name => !reach.assignable.includes(name));
  if(beyond.length) throw new PanelError(403, `Beyond your own roles on this site: ${beyond.join(", ")}`);
}
