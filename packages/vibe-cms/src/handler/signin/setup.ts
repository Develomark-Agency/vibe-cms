import { HttpError } from "../../config.ts";
import { randomString } from "../../oidc/index.ts";
import { OWNER } from "../auth.ts";
import { eq, like } from "drizzle-orm";
import { createDb } from "../../db/client.ts";
import { meta, users } from "../../db/schema.ts";
import { getMeta } from "../db.ts";
import { signInMode, type State } from "./config.ts";
import { ownerPattern, upsertUser, type UserRow } from "./users.ts";

/** Whether nobody owns the site yet, so the setup link works. */
export async function needsSetup(state: State): Promise<boolean> {
  if(await signInMode(state) === "hub") return false;
  const [owner] = await createDb(state.db).select({ id: users.id }).from(users).where(like(users.roles, ownerPattern)).limit(1);
  return !owner;
}

/** Sites (by database) whose setup link this isolate already printed. */
const announced = new WeakSet<object>();

/**
 * The setup link, made once and kept until someone uses it. The site prints it to its logs
 * (`wrangler tail`, or the dev server's output) while nobody owns the site.
 */
export async function announceSetup(state: State, origin: string) {
  if(announced.has(state.db) || !await needsSetup(state)) return;
  announced.add(state.db);
  await logSetupLink(state, origin);
}

export async function logSetupLink(state: State, origin: string) {
  let token = await getMeta(state.db, "setup_token");
  if(!token) {
    await createDb(state.db).insert(meta).values({ key: "setup_token", value: randomString(24) }).onConflictDoNothing();
    token = await getMeta(state.db, "setup_token");
  }
  console.log(`vibe-cms: nobody can sign in to this site yet. Open this link to become its owner (it works once):\n  ${origin}${state.prefix}/admin/#setup=${token}`);
}

/** Sites (by database) whose claim link this isolate already printed. */
const claimAnnounced = new WeakSet<object>();

/**
 * The other way a new site gets going: a hub claims it for its org, with this link (`vibe-cms admin
 * attach`, or the panel's "Add a site"). Printed beside the setup link, while nobody owns the site.
 */
export async function announceClaim(state: State, origin: string) {
  if(claimAnnounced.has(state.db) || !await needsSetup(state)) return;
  claimAnnounced.add(state.db);
  await logClaimLink(state, origin);
}

export async function logClaimLink(state: State, origin: string) {
  const token = await state.org.claimToken();
  if(!token) return;
  console.log(`vibe-cms: to attach this site to your org's panel instead, add it there with this claim link (\`vibe-cms admin attach\`, or the panel's "Add a site"); it works once. To print it again: \`vibe-cms admin claim-link ${origin}\`\n  ${origin}${state.prefix}/admin/#claim=${token}`);
}

/** When the links were last printed on request, by site, so a loop of requests can't flood the logs. */
const lastRequested = new WeakMap<object, number>();
const REQUEST_GUARD = 1000;

/**
 * `POST {prefix}/api/org/announce`: prints the setup and claim links to the logs now, for whoever
 * missed them the first time. The reply never carries the links, only whether they were printed.
 */
export async function announceOnRequest(state: State, origin: string): Promise<{ announced: boolean, reason?: string }> {
  if(await state.org.current()) return { announced: false, reason: "This site already belongs to an org" };
  if(!await needsSetup(state)) return { announced: false, reason: "This site already has its own owners" };
  const last = lastRequested.get(state.db);
  if(last !== undefined && Date.now() - last < REQUEST_GUARD) return { announced: false, reason: "Printed a moment ago. Try again in a second" };
  lastRequested.set(state.db, Date.now());
  await logSetupLink(state, origin);
  await logClaimLink(state, origin);
  return { announced: true };
}

export async function checkSetupToken(state: State, token: string | undefined) {
  const stored = await getMeta(state.db, "setup_token");
  if(!token || !stored || token !== stored || !await needsSetup(state)) throw new HttpError(403, "This setup link was already used, or isn't this site's");
}

export async function finishSetup(state: State, email: string, name: string | undefined): Promise<UserRow> {
  const user = await upsertUser(state, email, [OWNER], "setup", name);
  await createDb(state.db).delete(meta).where(eq(meta.key, "setup_token"));
  return user;
}
