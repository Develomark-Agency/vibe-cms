import type { Session } from "../../server/index.ts";
import { randomString } from "../../oidc/index.ts";
import { identitySession } from "../auth.ts";
import { eq, lt } from "drizzle-orm";
import { createDb } from "../../db/client.ts";
import { signins, users } from "../../db/schema.ts";
import { sha256 } from "../db.ts";
import { activityRow, recordActivity } from "../activity.ts";
import type { State } from "./config.ts";
import { userBy } from "./users.ts";

export const SIGNIN_COOKIE = "vibe_signin";

const SIGNIN_TTL = 30 * 24 * 3600 * 1000;

/** Who signed in, as kept with a signed-in browser or a connected agent; roles are worked out again on every use. */
export interface Identity {
  sub: string,
  email?: string,
  emailVerified: boolean,
  name?: string,
  /** The identity provider's role claim values, when `OIDC_ROLES_CLAIM` names one. */
  claimRoles?: string[]
}

/**
 * A session for someone signed in by the site itself. Roles come from the identity provider's role claim
 * and the user's row (by verified email).
 */
export async function standaloneSession(state: State, identity: Identity): Promise<Session> {
  const email = identity.email?.toLowerCase();
  const user = email && identity.emailVerified ? await userBy(state, eq(users.email, email)) : null;
  return identitySession(state, identity.sub, {
    email: identity.email,
    email_verified: identity.emailVerified,
    name: identity.name ?? user?.name ?? undefined,
    roles: identity.claimRoles ?? []
  }, user ? JSON.parse(user.roles) as string[] : []);
}

function signinCookie(state: State, url: URL, value: string, maxAge: number): string {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${SIGNIN_COOKIE}=${value}; Path=${state.prefix}/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export async function signIn(state: State, url: URL, identity: Identity, userId?: string): Promise<string> {
  // Fails here, before a cookie exists, for someone with no role on the site.
  await standaloneSession(state, identity);
  const token = randomString(32);
  const orm = createDb(state.db);
  await orm.delete(signins).where(lt(signins.expires_at, Date.now()));
  await orm.insert(signins).values({ hash: await sha256(token), identity: JSON.stringify(identity), expires_at: Date.now() + SIGNIN_TTL });
  if(userId) await orm.update(users).set({ last_sign_in_at: Date.now() }).where(eq(users.id, userId));
  await recordActivity(state.db, [activityRow({ via: "ui" }, { sub: identity.sub, name: identity.name, roles: [] }, { action: "auth.signIn", ok: true, targetType: "user", targetId: userId ?? null })]);
  return signinCookie(state, url, token, SIGNIN_TTL / 1000);
}

/** Who the signed-in browser's cookie belongs to. */
export async function cookieIdentity(state: State, cookie: string | undefined): Promise<Identity | null> {
  if(!cookie) return null;
  const [row] = await createDb(state.db).select({ identity: signins.identity, expires_at: signins.expires_at }).from(signins).where(eq(signins.hash, await sha256(cookie)));
  if(!row || row.expires_at < Date.now()) return null;
  return JSON.parse(row.identity) as Identity;
}

/** The signed-in browser's session, worked out again from the identity, so role changes apply at once. */
export async function resume(state: State, cookie: string | undefined): Promise<Session | null> {
  const identity = await cookieIdentity(state, cookie);
  return identity ? standaloneSession(state, identity) : null;
}

export async function signOut(state: State, url: URL, cookie: string | undefined): Promise<string> {
  if(cookie) {
    const identity = await cookieIdentity(state, cookie);
    await createDb(state.db).delete(signins).where(eq(signins.hash, await sha256(cookie)));
    if(identity) await recordActivity(state.db, [activityRow({ via: "ui" }, { sub: identity.sub, name: identity.name, roles: [] }, { action: "auth.signOut", ok: true, targetType: "user" })]);
  }
  return signinCookie(state, url, "", 0);
}
