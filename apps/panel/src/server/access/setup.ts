import { and, eq, isNull } from "drizzle-orm";
import { hubOrigin } from "../hub.ts";
import * as t from "../schema.ts";
import { db, type Env } from "../shared.ts";
import { randomString } from "../oidc.ts";
import { OWNER } from "./hubAccess.ts";
import { newId } from "./newId.ts";
import { now } from "./now.ts";

export async function hasOwner(env: Env): Promise<boolean> {
  const [row] = await db(env).select({ id: t.members.id }).from(t.members).where(eq(t.members.role, OWNER)).limit(1);
  return Boolean(row);
}

async function meta(env: Env, key: string): Promise<string | null> {
  const [row] = await db(env).select({ value: t.panelMeta.value }).from(t.panelMeta).where(eq(t.panelMeta.key, key));
  return row?.value ?? null;
}

/**
 * The one-time setup token, kept until someone claims the hub. `PANEL_SETUP_TOKEN` (a secret set by
 * `vibe-cms admin deploy`, which shows the link itself) wins; otherwise one is made on first use.
 */
export async function setupToken(env: Env): Promise<string> {
  if(env.PANEL_SETUP_TOKEN) return env.PANEL_SETUP_TOKEN;
  const existing = await meta(env, "setup_token");
  if(existing) return existing;
  await db(env).insert(t.panelMeta).values({ key: "setup_token", value: randomString(24) }).onConflictDoNothing();
  return (await meta(env, "setup_token"))!;
}

let announced = false;

/**
 * While the hub has no owner, prints a one-time setup link to its logs (`wrangler tail`). Whoever opens
 * it and signs in becomes the owner; nobody else can sign in until then.
 */
export async function announceSetup(env: Env, origin: string) {
  if(announced || await hasOwner(env)) return;
  announced = true;
  const token = await setupToken(env);
  const base = await hubOrigin(env) ?? origin;
  console.log(`vibe-panel: this panel has no owner yet. Open this link and sign in to become its owner (it works once):\n  ${base}/#setup=${token}`);
}

/**
 * Runs at every sign-in, after `PANEL_ALLOW`. Claims the hub with the setup token while it has no
 * owner, and turns invites and assignments made by email into ones for this `sub`. Returns why the
 * sign-in is refused, or null.
 */
export async function admitSignIn(env: Env, identity: { sub: string, email?: string, emailVerified: boolean, name?: string }, setup: string | null): Promise<string | null> {
  const orm = db(env);
  if(!await hasOwner(env)) {
    const stored = env.PANEL_SETUP_TOKEN || await meta(env, "setup_token");
    if(!setup || !stored || setup !== stored) return "This panel has no owner yet. Open the setup link to claim it (`vibe-cms admin deploy` prints it; otherwise it's in the panel's logs).";
    const [existing] = await orm.select().from(t.members).where(eq(t.members.sub, identity.sub));
    if(existing) await orm.update(t.members).set({ role: OWNER }).where(eq(t.members.id, existing.id));
    else await orm.insert(t.members).values({ id: newId("mem"), sub: identity.sub, email: identity.email?.toLowerCase() ?? null, name: identity.name ?? null, role: OWNER, added_by: "setup", added_at: now() });
    await orm.delete(t.panelMeta).where(eq(t.panelMeta.key, "setup_token"));
    announced = false;
  }
  const email = identity.emailVerified ? identity.email?.toLowerCase() : undefined;
  const [member] = await orm.select().from(t.members).where(eq(t.members.sub, identity.sub));
  if(member) {
    await orm.update(t.members).set({ last_seen_at: now(), name: identity.name ?? member.name, email: email ?? member.email }).where(eq(t.members.id, member.id));
  } else if(email) {
    // An invite by email becomes this person's membership.
    const [invite] = await orm.select().from(t.members).where(and(isNull(t.members.sub), eq(t.members.email, email))).limit(1);
    if(invite) await orm.update(t.members).set({ sub: identity.sub, name: identity.name ?? invite.name, last_seen_at: now() }).where(eq(t.members.id, invite.id));
  }
  if(email) {
    const pending = await orm.select().from(t.siteAssignments).where(eq(t.siteAssignments.principal, `email:${email}`));
    for(const row of pending) {
      await orm.insert(t.siteAssignments)
        .values({ ...row, principal: identity.sub, name: identity.name ?? row.name })
        .onConflictDoUpdate({ target: [t.siteAssignments.site_id, t.siteAssignments.principal], set: { roles: row.roles } });
      await orm.delete(t.siteAssignments).where(and(eq(t.siteAssignments.site_id, row.site_id), eq(t.siteAssignments.principal, row.principal)));
    }
  }
  return null;
}
