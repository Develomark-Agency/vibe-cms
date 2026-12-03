import { readFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CloudflareApi, Exec } from "../src/cli/deploy/cloudflare.ts";
import type { OidcCheck } from "../src/cli/deploy/oidc-check.ts";
import type { Prompts } from "../src/cli/deploy/prompts.ts";
import type { Bundle, HubRecord } from "../src/cli/deploy/state.ts";

export const bundle: Bundle = {
  dir: "/pkg/panel-dist",
  manifest: { compatibility_date: "2026-10-01", compatibility_flags: [], run_worker_first: ["/api/*"], crons: ["*/5 * * * *"] }
};

export const record: HubRecord = {
  version: 1,
  accountId: "acc1",
  name: "vibe-panel",
  database: { name: "vibe-panel", id: "11111111-1111-1111-1111-111111111111" },
  backups: "vibe-panel-backups",
  vars: { VIBE_ORG: "agency.test", OIDC_ISSUER: "https://idp.test", OIDC_CLIENT_ID: "client", PANEL_ALLOW: "agency.test" },
  domain: null
};

/** A provider that checks out, so the wizard doesn't reach for the network. */
export async function fineProvider(issuer: string): Promise<OidcCheck> {
  return { issuer: issuer.replace(/\/+$/, ""), provider: null, errors: [], warnings: [], notes: [], asksAboutEmail: false };
}

/** Answers the wizard's questions in order, each matched by a pattern in the question, and records what was said. */
export function script(answers: Array<[RegExp, unknown]>) {
  const log: string[] = [];
  const queue = [...answers];
  function answer(message: string) {
    const at = queue.findIndex(([pattern]) => pattern.test(message));
    if(at < 0) throw new Error(`Unexpected question: ${message}`);
    return queue.splice(at, 1)[0]![1];
  }
  const prompts: Prompts = {
    intro: m => void log.push(m),
    outro: m => void log.push(m),
    note: (body, title) => void log.push(`${title ?? ""}\n${body}`),
    info: m => void log.push(m),
    warn: m => void log.push(`warn: ${m}`),
    success: m => void log.push(m),
    text: async o => answer(o.message) as string,
    password: async o => answer(o.message) as string,
    confirm: async o => answer(o.message) as boolean,
    select: async o => answer(o.message) as never,
    spinner: () => ({ start: m => void log.push(m), stop: m => void log.push(m) })
  };
  return { prompts, log, left: () => queue.map(([p]) => String(p)) };
}

interface Call {
  args: string[],
  cwd?: string,
  secrets?: Record<string, string>
}

export function fakeWrangler(options: { loggedIn?: boolean, accounts?: () => Array<{ id: string, name: string }> } = {}) {
  const calls: Call[] = [];
  async function exec(args: string[], { cwd }: { cwd?: string } = {}) {
    const call: Call = { args, cwd };
    const file = args[args.indexOf("--secrets-file") + 1];
    if(args.includes("--secrets-file") && file) call.secrets = JSON.parse(await readFile(file, "utf8"));
    calls.push(call);
    if(args[0] === "whoami") return { code: 0, stdout: options.loggedIn === false ? JSON.stringify({ loggedIn: false }) : JSON.stringify({ loggedIn: true, email: "me@agency.test", accounts: options.accounts?.() ?? [{ id: "acc1", name: "Agency" }] }), stderr: "" };
    if(args[0] === "d1") return { code: 0, stdout: "database_id = \"22222222-2222-2222-2222-222222222222\"", stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  }
  return { exec: exec as Exec, calls };
}

export function fakeApi(overrides: Partial<Record<keyof CloudflareApi, unknown>> = {}) {
  const txt: Array<{ name: string, content: string }> = [];
  const api = {
    databases: async () => [],
    buckets: async () => [],
    workers: async () => [],
    bindings: async () => [],
    domains: async () => [],
    subdomain: async () => "agency",
    zoneFor: async (_: string, host: string) => host.endsWith("agency.test") ? { id: "zone1", name: "agency.test" } : null,
    txtRecords: async () => [],
    createTxt: async (_zone: string, name: string, content: string) => void txt.push({ name, content }),
    ...overrides
  } as unknown as CloudflareApi;
  return { api, txt };
}

export async function tmpRoot() {
  return path.join(await mkdtemp(path.join(tmpdir(), "vibe-hubs-")), "panels");
}
