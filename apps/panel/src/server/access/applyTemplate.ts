import { and, eq, lt } from "drizzle-orm";
import { PanelError, type PanelSite } from "vibe-cms/panel";
import * as t from "../schema.ts";
import { db, type Env } from "../shared.ts";
import { siteRolesCall } from "./siteRoles.ts";

/**
 * Writes a template's roles onto a site through its role API, as `sub` with the site admin claim.
 * Rules for types the site lacks are skipped and reported. When the site can't be reached the apply
 * is left `pending` for the cron to retry.
 */
export async function applyTemplate(env: Env, site: Pick<PanelSite, "id" | "admin">, templateId: string, sub: string, replace = false) {
  const orm = db(env);
  const [template] = await orm.select().from(t.templates).where(eq(t.templates.id, templateId));
  if(!template) throw new PanelError(404, "No such template");
  const [row] = await orm.select({ attempts: t.sites.template_attempts, templateId: t.sites.template_id }).from(t.sites).where(eq(t.sites.id, site.id));
  const attempts = row?.templateId === templateId ? (row.attempts ?? 0) + 1 : 1;
  try {
    const result = await siteRolesCall(env, site, sub, "/roles/apply", { method: "POST", body: JSON.stringify({ roles: JSON.parse(template.roles), replace }) }) as { skipped: string[] };
    await orm.update(t.sites).set({ template_id: templateId, template_state: "applied", template_skipped: JSON.stringify(result.skipped ?? []), template_error: null, template_attempts: attempts, template_by: sub }).where(eq(t.sites.id, site.id));
    return { state: "applied" as const, skipped: result.skipped ?? [] };
  } catch (error) {
    const message = (error as Error).message;
    // Unreachable sites are retried; a site that refused the roles won't change its mind.
    const state: "pending" | "failed" = error instanceof PanelError && error.status === 502 && attempts < 10 ? "pending" : "failed";
    await orm.update(t.sites).set({ template_id: templateId, template_state: state, template_error: message, template_attempts: attempts, template_by: sub }).where(eq(t.sites.id, site.id));
    return { state, skipped: [] as string[], error: message };
  }
}

/** Cron: tries pending template applies again. */
export async function retryTemplates(env: Env) {
  const rows = await db(env).select().from(t.sites).where(and(eq(t.sites.template_state, "pending"), lt(t.sites.template_attempts, 10)));
  for(const row of rows) {
    if(!row.template_id) continue;
    await applyTemplate(env, row, row.template_id, row.template_by ?? row.added_by).catch(error => console.error("vibe-panel: template apply failed", error));
  }
}
