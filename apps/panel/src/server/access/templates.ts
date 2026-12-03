import { eq, sql } from "drizzle-orm";
import { PanelError } from "vibe-cms/panel";
import type { RoleRules } from "vibe-cms";
import { describeRules } from "vibe-cms/roles";
import * as t from "../schema.ts";
import { db, type Env } from "../shared.ts";
import { requirePermission, type HubAccess } from "./hubAccess.ts";
import { newId } from "./newId.ts";
import { now } from "./now.ts";

export interface TemplateView {
  id: string,
  name: string,
  roles: Record<string, RoleRules>,
  isDefault: boolean,
  updatedBy: string,
  updatedAt: number,
  usedBy: number,
  summary: Record<string, string>
}

function templateView(row: t.TemplateRow, usedBy: number): TemplateView {
  const roles = JSON.parse(row.roles) as Record<string, RoleRules>;
  return {
    id: row.id,
    name: row.name,
    roles,
    isDefault: row.is_default,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
    usedBy,
    summary: Object.fromEntries(Object.entries(roles).map(([name, rules]) => [name, describeRules(rules)]))
  };
}

export async function listTemplates(env: Env): Promise<TemplateView[]> {
  const orm = db(env);
  const [rows, usage] = await Promise.all([
    orm.select().from(t.templates).orderBy(t.templates.name),
    orm.select({ id: t.sites.template_id, n: sql<number>`count(*)` }).from(t.sites).groupBy(t.sites.template_id)
  ]);
  const used = new Map(usage.map(u => [u.id, u.n]));
  return rows.map(row => templateView(row, used.get(row.id) ?? 0));
}

function checkTemplateRoles(roles: unknown): Record<string, RoleRules> {
  if(typeof roles !== "object" || roles === null || Array.isArray(roles)) throw new PanelError(400, "Expected roles as { name: rules }");
  for(const [name, rules] of Object.entries(roles)) {
    if(!/^[a-z][a-z0-9_-]{0,39}$/i.test(name) || name === "owner") throw new PanelError(400, `${name}: role names are letters, digits, - and _, and not owner`);
    if(typeof rules !== "object" || rules === null || Array.isArray(rules)) throw new PanelError(400, `${name}: rules must be an object`);
  }
  return roles as Record<string, RoleRules>;
}

export async function saveTemplate(env: Env, access: HubAccess, id: string | null, input: { name?: unknown, roles?: unknown, isDefault?: unknown }) {
  requirePermission(access, "templates");
  const orm = db(env);
  const existing = id ? (await orm.select().from(t.templates).where(eq(t.templates.id, id)))[0] : undefined;
  if(id && !existing) throw new PanelError(404, "No such template");
  const name = typeof input.name === "string" ? input.name.trim() : existing?.name;
  if(!name) throw new PanelError(400, "Give the template a name");
  const roles = input.roles === undefined && existing ? JSON.parse(existing.roles) : checkTemplateRoles(input.roles ?? {});
  const isDefault = typeof input.isDefault === "boolean" ? input.isDefault : existing?.is_default ?? false;
  const templateId = existing?.id ?? newId("tpl");
  if(isDefault) await orm.update(t.templates).set({ is_default: false });
  const values = { name, roles: JSON.stringify(roles), is_default: isDefault, updated_by: access.member?.name ?? access.member?.email ?? access.sub, updated_at: now() };
  await orm.insert(t.templates).values({ id: templateId, ...values }).onConflictDoUpdate({ target: t.templates.id, set: values });
  return (await listTemplates(env)).find(template => template.id === templateId)!;
}

export async function deleteTemplate(env: Env, access: HubAccess, id: string) {
  requirePermission(access, "templates");
  await db(env).delete(t.templates).where(eq(t.templates.id, id));
}

export async function defaultTemplateId(env: Env): Promise<string | null> {
  const [row] = await db(env).select({ id: t.templates.id }).from(t.templates).where(eq(t.templates.is_default, true)).limit(1);
  return row?.id ?? null;
}
