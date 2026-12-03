/**
 * Sign-in for a site that doesn't belong to an org (no `VIBE_ORG`). With `OIDC_ISSUER`,
 * `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`, the site signs people in with that identity provider
 * itself; without them, with passkeys. Either way:
 *
 * - The first owner comes from a one-time setup link the site prints to its logs, never from
 *   whoever finds the site first.
 * - Owners invite people by email, with roles. The invite is emailed when the site has an `email`
 *   sender, and shown as a link to copy otherwise.
 * - A signed-in browser holds an httpOnly cookie that only `POST /api/session` reads, to hand the
 *   editor a session token. Every other route takes `Authorization: Bearer` only.
 */

export { signInConfig, signInMode, type SignInConfig, type SignInEnv, type SignInMode } from "./config.ts";
export { cookieIdentity, resume, SIGNIN_COOKIE, signOut, standaloneSession, type Identity } from "./sessions.ts";
export { announceClaim, announceOnRequest, announceSetup, needsSetup } from "./setup.ts";
export { invite, listUsers, removeUser, updateUser } from "./users.ts";
export { authenticate, authenticationOptions, register, registrationOptions } from "./passkeys.ts";
export { oidcCallback, oidcLogin } from "./oidc.ts";
