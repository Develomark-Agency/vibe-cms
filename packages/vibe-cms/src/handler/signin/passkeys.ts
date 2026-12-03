import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type RegistrationResponseJSON
} from "@simplewebauthn/server";
import { HttpError } from "../../config.ts";
import { eq } from "drizzle-orm";
import { createDb } from "../../db/client.ts";
import { invites, passkeys, users } from "../../db/schema.ts";
import { getMeta, sha256 } from "../db.ts";
import { saveChallenge, takeChallenge } from "./challenges.ts";
import { signInMode, type State } from "./config.ts";
import { signIn } from "./sessions.ts";
import { checkSetupToken, finishSetup } from "./setup.ts";
import { normalizeEmail, userBy } from "./users.ts";

function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}

async function requirePasskeyMode(state: State) {
  const mode = await signInMode(state);
  if(mode !== "passkey") throw new HttpError(409, mode === "hub" ? "This site signs in through its org's hub" : "This site signs in with its identity provider");
}

interface RegistrationChallenge {
  challenge: string,
  email: string,
  /** The invite's user, or for the setup link, none yet. */
  userId?: string,
  inviteHash?: string,
  setup?: string,
  name?: string
}

/**
 * Starts registering a passkey: from an invite link (`invite`), or from the setup link (`setup`,
 * with the first owner's `email`).
 */
export async function registrationOptions(state: State, url: URL, input: { invite?: unknown, setup?: unknown, email?: unknown, name?: unknown }) {
  await requirePasskeyMode(state);
  let pending: Omit<RegistrationChallenge, "challenge">;
  let existing: Array<{ id: string, transports: string | null }> = [];
  if(typeof input.setup === "string") {
    await checkSetupToken(state, input.setup);
    pending = { email: normalizeEmail(input.email), setup: input.setup, name: typeof input.name === "string" && input.name.trim() ? input.name.trim() : undefined };
  } else if(typeof input.invite === "string") {
    const hash = await sha256(input.invite);
    const [found] = await createDb(state.db)
      .select({ user_id: invites.user_id, expires_at: invites.expires_at, email: users.email })
      .from(invites)
      .innerJoin(users, eq(users.id, invites.user_id))
      .where(eq(invites.hash, hash));
    if(!found || found.expires_at < Date.now()) throw new HttpError(403, "This invite link expired or was already used. Ask for a new one.");
    pending = { email: found.email, userId: found.user_id, inviteHash: hash };
    existing = await createDb(state.db).select({ id: passkeys.id, transports: passkeys.transports }).from(passkeys).where(eq(passkeys.user_id, found.user_id));
  } else {
    throw new HttpError(400, "Expected an invite or the setup link");
  }
  const site = await getMeta(state.db, "site");
  const options = await generateRegistrationOptions({
    rpName: site ? (JSON.parse(site) as { name?: string }).name ?? url.host : url.host,
    rpID: url.hostname,
    userName: pending.email,
    userDisplayName: pending.name ?? pending.email,
    attestationType: "none",
    excludeCredentials: existing.map(key => ({ id: key.id, transports: key.transports ? JSON.parse(key.transports) as AuthenticatorTransportFuture[] : undefined })),
    authenticatorSelection: { residentKey: "required", userVerification: "preferred" }
  });
  const challengeId = await saveChallenge(state, { ...pending, challenge: options.challenge });
  return { challengeId, options };
}

/** Finishes registering: stores the passkey, uses up the invite or setup link, and signs the browser in. */
export async function register(state: State, url: URL, input: { challengeId?: unknown, response?: unknown }): Promise<{ cookie: string }> {
  await requirePasskeyMode(state);
  const pending = await takeChallenge<RegistrationChallenge>(state, input.challengeId);
  const verification = await verifyRegistrationResponse({
    response: input.response as RegistrationResponseJSON,
    expectedChallenge: pending.challenge,
    expectedOrigin: url.origin,
    expectedRPID: url.hostname,
    requireUserVerification: false
  }).catch((error: Error) => {
    throw new HttpError(400, `The passkey couldn't be checked: ${error.message}`);
  });
  if(!verification.verified || !verification.registrationInfo) throw new HttpError(400, "The passkey couldn't be checked");
  let userId = pending.userId;
  if(pending.setup) {
    await checkSetupToken(state, pending.setup);
    userId = (await finishSetup(state, pending.email, pending.name)).id;
  } else {
    const [used] = await createDb(state.db).delete(invites).where(eq(invites.hash, pending.inviteHash ?? "")).returning({ hash: invites.hash });
    if(!used) throw new HttpError(403, "This invite link was already used. Ask for a new one.");
  }
  const { credential } = verification.registrationInfo;
  await createDb(state.db).insert(passkeys).values({
    id: credential.id,
    user_id: userId!,
    public_key: b64url(credential.publicKey),
    counter: credential.counter,
    transports: credential.transports ? JSON.stringify(credential.transports) : null,
    created_at: Date.now()
  });
  const user = (await userBy(state, eq(users.id, userId!)))!;
  return { cookie: await signIn(state, url, { sub: `vibe|${user.id}`, email: user.email, emailVerified: true, name: user.name ?? undefined }, user.id) };
}

/** Starts signing in with any passkey for this site; the browser offers the ones it has. */
export async function authenticationOptions(state: State, url: URL) {
  await requirePasskeyMode(state);
  const options = await generateAuthenticationOptions({ rpID: url.hostname, userVerification: "preferred" });
  return { challengeId: await saveChallenge(state, { challenge: options.challenge }), options };
}

export async function authenticate(state: State, url: URL, input: { challengeId?: unknown, response?: unknown }): Promise<{ cookie: string }> {
  await requirePasskeyMode(state);
  const { challenge } = await takeChallenge<{ challenge: string }>(state, input.challengeId);
  const response = input.response as AuthenticationResponseJSON;
  const [key] = await createDb(state.db).select().from(passkeys).where(eq(passkeys.id, typeof response?.id === "string" ? response.id : ""));
  if(!key) throw new HttpError(401, "This passkey isn't registered on this site");
  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: url.origin,
    expectedRPID: url.hostname,
    credential: {
      id: key.id,
      publicKey: fromB64url(key.public_key),
      counter: key.counter,
      transports: key.transports ? JSON.parse(key.transports) as AuthenticatorTransportFuture[] : undefined
    },
    requireUserVerification: false
  }).catch(() => ({ verified: false as const, authenticationInfo: undefined }));
  if(!verification.verified) throw new HttpError(401, "The passkey couldn't be checked");
  await createDb(state.db).update(passkeys).set({ counter: verification.authenticationInfo!.newCounter, last_used_at: Date.now() }).where(eq(passkeys.id, key.id));
  const user = await userBy(state, eq(users.id, key.user_id));
  if(!user) throw new HttpError(401, "This passkey's user was removed");
  return { cookie: await signIn(state, url, { sub: `vibe|${user.id}`, email: user.email, emailVerified: true, name: user.name ?? undefined }, user.id) };
}
