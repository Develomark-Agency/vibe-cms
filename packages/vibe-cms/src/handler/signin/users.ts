import { HttpError } from "../../config.ts";
import { randomString } from "../../oidc/index.ts";
import type { Session } from "../../server/index.ts";
import { OWNER } from "../auth.ts";
import { fullRoleManager, outOfReach } from "../roles.ts";
import { count, eq, getTableColumns, like, lt, or, sql } from "drizzle-orm";
import { createDb } from "../../db/client.ts";
import { invites, passkeys, users } from "../../db/schema.ts";
import { newId, sha256 } from "../db.ts";
import { signInMode, type State } from "./config.ts";

const INVITE_TTL = 7 * 24 * 3600 * 1000;

export type UserRow = typeof users.$inferSelect;

/** Roles are a JSON array in a text column, so "is an owner" is a substring match. */
export const ownerPattern = `%"${OWNER}"%`;

export async function userBy(state: State, where: ReturnType<typeof eq>): Promise<UserRow | null> {
  const [row] = await createDb(state.db).select().from(users).where(where).limit(1);
  return row ?? null;
}

export function normalizeEmail(value: unknown): string {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, "Expected an email address");
  return email;
}

export function checkRoles(state: State, roles: unknown): string[] {
  if(!Array.isArray(roles) || roles.some(role => typeof role !== "string")) throw new HttpError(400, "Expected roles as a list of role names");
  const known = new Set([OWNER, ...Object.keys(state.roles.map)]);
  const unknown = (roles as string[]).filter(role => !known.has(role));
  if(unknown.length) throw new HttpError(400, `Unknown roles: ${unknown.join(", ")}`);
  return [...new Set(roles as string[])];
}

export async function upsertUser(state: State, email: string, roles: string[], by: string, name?: string): Promise<UserRow> {
  await createDb(state.db).insert(users)
    .values({ id: newId("user"), email, name: name ?? null, roles: JSON.stringify(roles), created_at: Date.now(), created_by: by })
    .onConflictDoUpdate({ target: users.email, set: { roles: sql`excluded.roles`, name: sql`coalesce(excluded.name, ${users.name})` } });
  return (await userBy(state, eq(users.email, email)))!;
}

export async function listUsers(state: State) {
  const rows = await createDb(state.db)
    .select({ ...getTableColumns(users), passkeys: sql<number>`(SELECT COUNT(*) FROM vibe_passkeys p WHERE p.user_id = vibe_users.id)` })
    .from(users)
    .orderBy(users.email);
  return rows.map(user => ({
    id: user.id,
    email: user.email,
    name: user.name,
    roles: JSON.parse(user.roles) as string[],
    passkeys: user.passkeys,
    createdAt: user.created_at,
    lastSignInAt: user.last_sign_in_at
  }));
}

/**
 * Gives an email address roles on this site, and for passkey sign-in, a link to register a passkey
 * (inviting someone again is how they add a device or recover a lost passkey). Emailed when the
 * site can send email; returned either way, so it can be copied.
 */
/**
 * People who manage roles without being owners may only give out, and only change people who have,
 * roles within their own; never `owner`.
 */
function requireWithinReach(state: State, by: Session, roles: string[]) {
  if(fullRoleManager(state, by)) return;
  if(roles.includes(OWNER)) throw new HttpError(403, "Only owners can give or change the owner role");
  for(const role of roles) {
    const problem = outOfReach(state, by, state.roles.map[role]);
    if(problem) throw new HttpError(403, `${role}: ${problem}`);
  }
}

export async function invite(state: State, origin: string, by: Session, input: { email?: unknown, roles?: unknown }) {
  const email = normalizeEmail(input.email);
  const roles = checkRoles(state, input.roles ?? []);
  if(roles.length === 0) throw new HttpError(400, "Give the user at least one role");
  requireWithinReach(state, by, roles);
  const existing = await userBy(state, eq(users.email, email));
  if(existing) requireWithinReach(state, by, JSON.parse(existing.roles) as string[]);
  const user = await upsertUser(state, email, roles, by.email ?? by.sub);
  const mode = await signInMode(state);
  let link = `${origin}${state.prefix}/admin/`;
  if(mode === "passkey") {
    const token = randomString(24);
    const orm = createDb(state.db);
    await orm.delete(invites).where(or(eq(invites.user_id, user.id), lt(invites.expires_at, Date.now())));
    await orm.insert(invites).values({ hash: await sha256(token), user_id: user.id, created_by: by.email ?? by.sub, expires_at: Date.now() + INVITE_TTL });
    link = `${origin}${state.prefix}/admin/#invite=${token}`;
  }
  let emailed = false;
  let emailError: string | null = null;
  if(state.signIn.email) {
    const host = new URL(origin).host;
    const how = mode === "passkey"
      ? "Open this link within 7 days to create a passkey and sign in:"
      : "Sign in here with your work account:";
    try {
      await state.signIn.email.send({
        to: email,
        subject: `You're invited to edit ${host}`,
        text: `${by.name ?? by.email ?? "Someone"} invited you to edit ${host}.\n\n${how}\n${link}\n`
      });
      emailed = true;
    } catch (error) {
      emailError = (error as Error).message || "The email couldn't be sent";
    }
  }
  return { user: { id: user.id, email, roles }, link, emailed, emailError, expiresAt: mode === "passkey" ? Date.now() + INVITE_TTL : null };
}

export async function updateUser(state: State, by: Session, id: string, input: { roles?: unknown }) {
  const roles = checkRoles(state, input.roles);
  const user = await userBy(state, eq(users.id, id));
  if(!user) throw new HttpError(404, "No such user");
  requireWithinReach(state, by, [...roles, ...JSON.parse(user.roles) as string[]]);
  if(!roles.includes(OWNER) && await isLastOwner(state, user)) throw new HttpError(409, "The site needs at least one owner");
  await createDb(state.db).update(users).set({ roles: JSON.stringify(roles) }).where(eq(users.id, id));
  return { id, roles };
}

export async function removeUser(state: State, by: Session, id: string) {
  const user = await userBy(state, eq(users.id, id));
  if(!user) throw new HttpError(404, "No such user");
  requireWithinReach(state, by, JSON.parse(user.roles) as string[]);
  if(await isLastOwner(state, user)) throw new HttpError(409, "The site needs at least one owner");
  const orm = createDb(state.db);
  await orm.batch([
    orm.delete(passkeys).where(eq(passkeys.user_id, id)),
    orm.delete(invites).where(eq(invites.user_id, id)),
    orm.delete(users).where(eq(users.id, id))
  ]);
}

async function isLastOwner(state: State, user: UserRow): Promise<boolean> {
  if(!(JSON.parse(user.roles) as string[]).includes(OWNER)) return false;
  const [owners] = await createDb(state.db).select({ n: count() }).from(users).where(like(users.roles, ownerPattern));
  return (owners?.n ?? 0) <= 1;
}
