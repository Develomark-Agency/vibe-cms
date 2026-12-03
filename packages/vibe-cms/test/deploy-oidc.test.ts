import { describe, expect, test } from "bun:test";
import { checkProvider, providerOf, type OidcCheck } from "../src/cli/deploy/oidc-check.ts";
import { readHub, writeHub } from "../src/cli/deploy/state.ts";
import { runWizard } from "../src/cli/deploy/wizard.ts";
import { bundle, fakeApi, fakeWrangler, fineProvider, record, script, tmpRoot } from "./deploy-fixtures.ts";

function discovery(doc: Record<string, unknown>, status = 200): typeof fetch {
  const base = { issuer: "https://idp.test", authorization_endpoint: "https://idp.test/a", token_endpoint: "https://idp.test/t", jwks_uri: "https://idp.test/j" };
  return (async () => Response.json({ ...base, ...doc }, { status })) as unknown as typeof fetch;
}

describe("checking an identity provider before deploying", () => {
  test("Clerk: offline_access offered, and email_verified isn't listed, so the wizard will ask", async () => {
    const check = await checkProvider("https://well-hagfish-71.clerk.accounts.dev/", discovery({
      scopes_supported: ["openid", "profile", "email", "offline_access"],
      token_endpoint_auth_methods_supported: ["client_secret_basic", "none"],
      code_challenge_methods_supported: ["S256"],
      claims_supported: ["sub", "iss", "aud", "email", "name"]
    }));
    expect(check).toMatchObject({ issuer: "https://well-hagfish-71.clerk.accounts.dev", provider: "clerk", errors: [], warnings: [], asksAboutEmail: true });
    expect(check.notes.join(" ")).toContain("refresh tokens");
  });

  test("Cloudflare Access: no offline_access gets a warning, and the discovery URL is accepted as the issuer", async () => {
    const check = await checkProvider("https://team.cloudflareaccess.com/cdn-cgi/access/sso/oidc/abc/.well-known/openid-configuration", discovery({ scopes_supported: ["openid", "email", "profile", "groups"] }));
    expect(check.issuer).toBe("https://team.cloudflareaccess.com/cdn-cgi/access/sso/oidc/abc");
    expect(check.provider).toBe("access");
    expect(check.errors).toEqual([]);
    expect(check.warnings.join(" ")).toContain("offline_access");
  });

  test("a provider that lists email_verified isn't asked about", async () => {
    const check = await checkProvider("https://idp.test", discovery({ scopes_supported: ["openid", "offline_access"], claims_supported: ["sub", "email", "email_verified"] }));
    expect(check.asksAboutEmail).toBe(false);
  });

  test("says why a provider can't work", async () => {
    expect((await checkProvider("https://idp.test", discovery({}, 404))).errors.join(" ")).toContain("404");
    expect((await checkProvider("https://idp.test", discovery({ code_challenge_methods_supported: ["plain"] }))).errors.join(" ")).toContain("PKCE");
    expect((await checkProvider("https://idp.test", discovery({ token_endpoint_auth_methods_supported: ["private_key_jwt"] }))).errors.join(" ")).toContain("private_key_jwt");
    expect((await checkProvider("https://idp.test", discovery({ token_endpoint: undefined }))).errors.join(" ")).toContain("token_endpoint");
    const unreachable = (async () => { throw new Error("getaddrinfo ENOTFOUND"); }) as unknown as typeof fetch;
    expect((await checkProvider("https://nope.test", unreachable)).errors.join(" ")).toContain("ENOTFOUND");
  });

  test("recognizes the providers it has advice for", () => {
    expect(providerOf("https://team.cloudflareaccess.com/x")).toBe("access");
    expect(providerOf("https://clerk.agency.com")).toBe("clerk");
    expect(providerOf("https://accounts.google.com")).toBe("google");
    expect(providerOf("https://login.example.com")).toBeNull();
  });
});

describe("identity provider questions in the wizard", () => {
  async function clerk(): Promise<OidcCheck> {
    return { issuer: "https://x.clerk.accounts.dev", provider: "clerk", errors: [], warnings: [], notes: [], asksAboutEmail: true };
  }

  function setup(extra: Array<[RegExp, unknown]>) {
    return script([
      [/No panels found/, "new"],
      [/Worker name/, "vibe-panel"],
      [/D1 database name/, "vibe-panel"],
      [/Keep daily backups/, false],
      [/org's domain/, ""],
      ...extra,
      [/Serve the panel from your own domain/, false],
      [/OIDC client secret/, "s3cret"],
      [/deploy now/i, true]
    ]);
  }

  test("Clerk: trusting its emails is asked, saved, and who may sign in can be left empty", async () => {
    const root = await tmpRoot();
    const ui = setup([
      [/OIDC issuer/, "https://x.clerk.accounts.dev"],
      [/OIDC client ID/, "client"],
      [/Who may sign in/, ""],
      [/Trust the emails/, true]
    ]);
    await runWizard({ checkOidc: clerk, exec: fakeWrangler().exec, prompts: ui.prompts, bundle, root, api: async () => fakeApi().api, needsOwner: async () => null });
    const saved = (await readHub(root, "acc1", "vibe-panel"))!;
    expect(saved.vars).toMatchObject({ OIDC_ISSUER: "https://x.clerk.accounts.dev", OIDC_TRUST_EMAIL: "1" });
    expect(saved.vars.PANEL_ALLOW).toBeUndefined();
    expect(ui.log.join("\n")).toContain("offline_access");
    expect(ui.left()).toEqual([]);
  });

  test("a provider that can't work is explained, and the issuer is asked again", async () => {
    const calls: string[] = [];
    async function checks(issuer: string): Promise<OidcCheck> {
      calls.push(issuer);
      return issuer.includes("typo")
        ? { issuer, provider: null, errors: ["answered 404"], warnings: [], notes: [], asksAboutEmail: false }
        : fineProvider(issuer);
    }
    const ui = script([
      [/No panels found/, "new"],
      [/Worker name/, "vibe-panel"],
      [/D1 database name/, "vibe-panel"],
      [/Keep daily backups/, false],
      [/org's domain/, ""],
      [/OIDC issuer/, "https://typo.test"],
      [/Use it anyway/, false],
      [/OIDC issuer/, "https://idp.test"],
      [/OIDC client ID/, "client"],
      [/Who may sign in/, "agency.test"],
      [/Serve the panel from your own domain/, false],
      [/OIDC client secret/, "s3cret"],
      [/deploy now/i, true]
    ]);
    await runWizard({ checkOidc: checks, exec: fakeWrangler().exec, prompts: ui.prompts, bundle, root: await tmpRoot(), api: async () => fakeApi().api, needsOwner: async () => null });
    expect(calls).toEqual(["https://typo.test", "https://idp.test"]);
    expect(ui.log.join("\n")).toContain("warn: answered 404");
    expect(ui.left()).toEqual([]);
  });

  test("changing an existing panel's issuer is confirmed first, because identities are tied to it", async () => {
    const root = await tmpRoot();
    await writeHub(root, { ...record, secrets: ["OIDC_CLIENT_SECRET", "HUB_SIGNING_KEY"] }, bundle);
    const ui = script([
      [/Which panel/, "hub:acc1:vibe-panel"],
      [/what next/, "settings"],
      [/Backups go to/, false],
      [/org's domain/, "agency.test"],
      [/OIDC issuer/, "https://new-idp.test"],
      [/Change the issuer anyway/, true],
      [/OIDC client ID/, "client"],
      [/Who may sign in/, "agency.test"],
      [/Keep serving|Serve the panel from your own domain/, false],
      [/deploy now/i, true],
      [/Add the DNS record/, false]
    ]);
    await runWizard({ checkOidc: fineProvider, exec: fakeWrangler().exec, prompts: ui.prompts, bundle, root, api: async () => fakeApi().api, needsOwner: async () => false });
    expect(ui.log.join("\n")).toContain("new identity");
    expect((await readHub(root, "acc1", "vibe-panel"))!.vars.OIDC_ISSUER).toBe("https://new-idp.test");
    expect(ui.left()).toEqual([]);
  });
});
