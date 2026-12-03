import { HttpError } from "../../config.ts";
import { authorizationUrl, completeClaims, exchangeCode, identityOf, isAllowed, randomString, verifyIdToken } from "../../oidc/index.ts";
import { eq } from "drizzle-orm";
import { saveChallenge, takeChallenge } from "./challenges.ts";
import { signInMode, type State } from "./config.ts";
import { signIn, type Identity } from "./sessions.ts";
import { checkSetupToken, finishSetup } from "./setup.ts";
import { userBy } from "./users.ts";
import { users } from "../../db/schema.ts";

const LOGIN_COOKIE = "vibe_login";

function oidcConfig(state: State) {
  if(!state.signIn.oidc) throw new HttpError(409, "This site has no identity provider (OIDC_ISSUER)");
  return state.signIn.oidc;
}

/** `GET {prefix}/api/auth/oidc/login`: off to the identity provider, bound to this browser by a short cookie. */
export async function oidcLogin(state: State, url: URL): Promise<Response> {
  if(await signInMode(state) !== "oidc") throw new HttpError(409, "This site doesn't sign in with an identity provider");
  const config = oidcConfig(state);
  const setup = url.searchParams.get("setup") ?? undefined;
  if(setup) await checkSetupToken(state, setup);
  const nonce = randomString();
  const verifier = randomString(48);
  const state_ = await saveChallenge(state, { nonce, verifier, setup });
  const location = await authorizationUrl(config, { redirectUri: `${url.origin}${state.prefix}/api/auth/oidc/callback`, state: state_, nonce, verifier });
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return new Response(null, {
    status: 302,
    headers: { location, "set-cookie": `${LOGIN_COOKIE}=${state_}; Path=${state.prefix}/; HttpOnly; SameSite=Lax; Max-Age=600${secure}`, "cache-control": "no-store" }
  });
}

export async function oidcCallback(state: State, url: URL, loginCookie: string | undefined): Promise<Response> {
  const admin = `${url.origin}${state.prefix}/admin/`;
  function back(headers: Record<string, string> = {}, error?: string) {
    return new Response(null, {
      status: 302,
      headers: { location: error ? `${admin}#error=${encodeURIComponent(error)}` : admin, "cache-control": "no-store", ...headers }
    });
  }
  const config = oidcConfig(state);
  const id = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  if(url.searchParams.get("error")) return back({}, url.searchParams.get("error_description") ?? url.searchParams.get("error")!);
  if(!id || !code || loginCookie !== id) return back({}, "Sign-in expired. Try again.");
  let pending: { nonce: string, verifier: string, setup?: string };
  try {
    pending = await takeChallenge(state, id);
  } catch {
    return back({}, "Sign-in expired. Try again.");
  }
  let claims;
  try {
    const tokens = await exchangeCode(config, { code, redirectUri: `${url.origin}${state.prefix}/api/auth/oidc/callback`, verifier: pending.verifier });
    claims = await completeClaims(config, await verifyIdToken(config, tokens.id_token, pending.nonce), tokens);
  } catch (error) {
    return back({}, `Sign-in failed: ${(error as Error).message}`);
  }
  if(!isAllowed(config.allow, claims, config)) return back({}, "Your account isn't allowed to sign in to this site.");
  const { email, emailVerified, name } = identityOf(config, claims);
  if(pending.setup) {
    if(!email || !emailVerified) return back({}, "The setup link needs an account with a verified email address.");
    try {
      await checkSetupToken(state, pending.setup);
    } catch (error) {
      return back({}, (error as Error).message);
    }
    await finishSetup(state, email.toLowerCase(), name);
  }
  const claim = config.rolesClaim ? claims[config.rolesClaim] : undefined;
  const claimRoles = config.rolesClaim ? (Array.isArray(claim) ? claim.map(String) : typeof claim === "string" ? [claim] : []) : undefined;
  const identity: Identity = { sub: `${claims.iss}|${claims.sub}`, email, emailVerified, name, claimRoles };
  const user = email && emailVerified ? await userBy(state, eq(users.email, email.toLowerCase())) : null;
  try {
    const cookie = await signIn(state, url, identity, user?.id);
    const headers = new Headers({ location: admin, "cache-control": "no-store" });
    headers.append("set-cookie", cookie);
    headers.append("set-cookie", `${LOGIN_COOKIE}=; Path=${state.prefix}/; HttpOnly; SameSite=Lax; Max-Age=0`);
    return new Response(null, { status: 302, headers });
  } catch (error) {
    return back({}, error instanceof HttpError ? error.message : "Sign-in failed");
  }
}
