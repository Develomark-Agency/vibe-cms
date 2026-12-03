import type { EmailSender } from "../email.ts";
import type { OidcConfig } from "../../oidc/index.ts";
import type { EngineState } from "../engine/index.ts";

export type SignInMode = "hub" | "oidc" | "passkey";

export interface SignInEnv {
  OIDC_ISSUER?: string,
  OIDC_CLIENT_ID?: string,
  OIDC_CLIENT_SECRET?: string,
  OIDC_SCOPES?: string,
  /** Any value but "" or "0": trust the emails the identity provider sends, for providers that don't say whether they're verified. */
  OIDC_TRUST_EMAIL?: string,
  /** Identity provider claim whose values count as roles, e.g. `groups`. */
  OIDC_ROLES_CLAIM?: string,
  /** Who may sign in with the identity provider: email domains or group claim values. Empty allows anyone with a role. */
  VIBE_ALLOW?: string
}

export interface SignInConfig {
  oidc: (OidcConfig & { allow?: string }) | null,
  email: EmailSender | undefined
}

export function signInConfig(env: SignInEnv, email: EmailSender | undefined): SignInConfig {
  const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: clientId, OIDC_CLIENT_SECRET: clientSecret } = env;
  const some = issuer || clientId || clientSecret;
  if(some && !(issuer && clientId && clientSecret)) {
    throw new Error("vibe-cms: signing in with an identity provider needs all of OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET");
  }
  return {
    oidc: issuer && clientId && clientSecret
      ? { issuer, clientId, clientSecret, scopes: env.OIDC_SCOPES, trustEmail: Boolean(env.OIDC_TRUST_EMAIL && env.OIDC_TRUST_EMAIL !== "0"), rolesClaim: env.OIDC_ROLES_CLAIM, allow: env.VIBE_ALLOW }
      : null,
    email
  };
}

export type State = Pick<EngineState, "config" | "db" | "org" | "prefix" | "signIn" | "roles">;

export async function signInMode(state: State): Promise<SignInMode> {
  if(await state.org.current()) return "hub";
  return state.signIn.oidc ? "oidc" : "passkey";
}
