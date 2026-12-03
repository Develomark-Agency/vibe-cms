import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { type Binding } from "../src/cli/deploy/cloudflare.ts";
import { Cancelled } from "../src/cli/deploy/prompts.ts";
import { readHub, writeHub } from "../src/cli/deploy/state.ts";
import { runWizard } from "../src/cli/deploy/wizard.ts";
import { bundle, fakeApi, fakeWrangler, fineProvider, record, script, tmpRoot } from "./deploy-fixtures.ts";

describe("admin deploy", () => {
  test("sets up a new panel: asks first, creates what was confirmed, deploys with secrets, shows the setup link", async () => {
    const root = await tmpRoot();
    const wrangler = fakeWrangler();
    const { api, txt } = fakeApi();
    const ui = script([
      [/No panels found/, "new"],
      [/Worker name/, "vibe-panel"],
      [/D1 database name/, "vibe-panel"],
      [/Keep daily backups/, true],
      [/R2 bucket name/, "vibe-panel-backups"],
      [/org's domain/, "agency.test"],
      [/OIDC issuer/, "https://idp.test"],
      [/OIDC client ID/, "client"],
      [/Who may sign in/, "agency.test"],
      [/Serve the panel from your own domain/, true],
      [/Panel hostname/, "admin.agency.test"],
      [/OIDC client secret/, "s3cret"],
      [/deploy now/i, true],
      [/Add the DNS record/, true]
    ]);
    await runWizard({ checkOidc: fineProvider, exec: wrangler.exec, prompts: ui.prompts, bundle, root, api: async () => api, needsOwner: async () => null });

    const commands = wrangler.calls.map(c => c.args.slice(0, 4).join(" "));
    expect(commands.slice(0, 4)).toEqual(["whoami --json", "whoami --json", "d1 create vibe-panel", "r2 bucket create vibe-panel-backups"]);
    expect(commands[4]).toMatch(/^deploy /);
    const deployed = wrangler.calls.find(c => c.args[0] === "deploy")!;
    expect(Object.keys(deployed.secrets!).sort()).toEqual(["HUB_SIGNING_KEY", "OIDC_CLIENT_SECRET", "PANEL_SETUP_TOKEN"]);
    expect(deployed.secrets!.OIDC_CLIENT_SECRET).toBe("s3cret");
    expect(JSON.parse(deployed.secrets!.HUB_SIGNING_KEY!)).toMatchObject({ alg: "ES256" });

    const saved = (await readHub(root, "acc1", "vibe-panel"))!;
    expect(saved).toMatchObject({ domain: "admin.agency.test", database: { id: "22222222-2222-2222-2222-222222222222" }, secrets: expect.arrayContaining(["HUB_SIGNING_KEY"]) });
    expect(await readFile(path.join(root, "acc1", "vibe-panel", "wrangler.jsonc"), "utf8")).toContain("\"VIBE_PANEL\": \"1\"");

    const out = ui.log.join("\n");
    expect(out).toContain(`https://admin.agency.test/#setup=${deployed.secrets!.PANEL_SETUP_TOKEN}`);
    expect(out).toContain("https://admin.agency.test/auth/callback");
    expect(txt).toEqual([{ name: "_vibe-hub.agency.test", content: "https://admin.agency.test" }]);
    // The secrets themselves are never printed.
    expect(out).not.toContain("s3cret");
    expect(out).not.toContain(deployed.secrets!.HUB_SIGNING_KEY!);
    expect(ui.left()).toEqual([]);
  });

  test("nothing is created until the whole plan is confirmed, and declining it creates nothing", async () => {
    const wrangler = fakeWrangler();
    const { api } = fakeApi();
    const ui = script([
      [/No panels found/, "new"],
      [/Worker name/, "vibe-panel"],
      [/D1 database name/, "vibe-panel"],
      [/Keep daily backups/, true],
      [/R2 bucket name/, "vibe-panel-backups"],
      [/org's domain/, "agency.test"],
      [/OIDC issuer/, "https://idp.test"],
      [/OIDC client ID/, "client"],
      [/Who may sign in/, "agency.test"],
      [/Serve the panel from your own domain/, false],
      [/OIDC client secret/, "s3cret"],
      [/Create these and deploy now/, false]
    ]);
    await runWizard({ checkOidc: fineProvider, exec: wrangler.exec, prompts: ui.prompts, bundle, root: await tmpRoot(), api: async () => api, needsOwner: async () => null });
    expect(wrangler.calls.map(c => c.args[0])).toEqual(["whoami"]);
    const out = ui.log.join("\n");
    expect(out).toContain("$ wrangler d1 create vibe-panel");
    expect(out).toContain("$ wrangler r2 bucket create vibe-panel-backups");
    expect(ui.log.at(-1)).toContain("Nothing");
  });

  test("a redeploy keeps the secrets it has and asks for no setup link when the panel is claimed", async () => {
    const root = await tmpRoot();
    await writeHub(root, { ...record, secrets: ["OIDC_CLIENT_SECRET", "HUB_SIGNING_KEY"] }, bundle);
    const wrangler = fakeWrangler();
    const { api } = fakeApi({ bindings: async () => [{ type: "secret_text", name: "OIDC_CLIENT_SECRET" }, { type: "secret_text", name: "HUB_SIGNING_KEY" }] satisfies Binding[] });
    const ui = script([
      [/Which panel/, "hub:acc1:vibe-panel"],
      [/what next/, "redeploy"],
      [/deploy now/i, true],
      [/Add the DNS record/, false]
    ]);
    await runWizard({ checkOidc: fineProvider, exec: wrangler.exec, prompts: ui.prompts, bundle, root, api: async () => api, needsOwner: async () => false });
    const deployed = wrangler.calls.find(c => c.args[0] === "deploy")!;
    expect(deployed.args).not.toContain("--secrets-file");
    expect(ui.log.join("\n")).not.toContain("#setup=");
    expect(ui.left()).toEqual([]);
  });

  test("deploys from the folder the wizard started in, so wrangler keeps the same login profile", async () => {
    const root = await tmpRoot();
    await writeHub(root, { ...record, secrets: ["OIDC_CLIENT_SECRET", "HUB_SIGNING_KEY"] }, bundle);
    const wrangler = fakeWrangler();
    const { api } = fakeApi();
    const ui = script([
      [/Which panel/, "hub:acc1:vibe-panel"],
      [/what next/, "redeploy"],
      [/deploy now/i, true],
      [/Add the DNS record/, false]
    ]);
    await runWizard({ checkOidc: fineProvider, exec: wrangler.exec, prompts: ui.prompts, bundle, root, api: async () => api, needsOwner: async () => false });
    expect(wrangler.calls.every(c => c.cwd === undefined)).toBe(true);
  });

  test("stops before deploying when wrangler's login can't reach the panel's account, naming both", async () => {
    const root = await tmpRoot();
    await writeHub(root, { ...record, accountName: "Client", secrets: ["OIDC_CLIENT_SECRET", "HUB_SIGNING_KEY"] }, bundle);
    // Logged in to the panel's account when the wizard starts; switched to another before the deploy.
    let whoamis = 0;
    const wrangler = fakeWrangler({ accounts: () => ++whoamis === 1 ? [{ id: "acc1", name: "Client" }] : [{ id: "acc2", name: "Personal" }] });
    const { api } = fakeApi();
    const ui = script([
      [/Which panel/, "hub:acc1:vibe-panel"],
      [/what next/, "redeploy"],
      [/deploy now/i, true]
    ]);
    const run = runWizard({ checkOidc: fineProvider, exec: wrangler.exec, prompts: ui.prompts, bundle, root, api: async () => api, needsOwner: async () => false });
    await expect(run).rejects.toThrow(/Client \(acc1\).*only reach Personal.*wrangler auth activate/s);
    expect(wrangler.calls.some(c => c.args[0] === "deploy")).toBe(false);
  });

  test("replacing the signing key sends just the new key", async () => {
    const root = await tmpRoot();
    await writeHub(root, { ...record, secrets: ["OIDC_CLIENT_SECRET", "HUB_SIGNING_KEY"] }, bundle);
    const wrangler = fakeWrangler();
    const { api } = fakeApi();
    const ui = script([
      [/Which panel/, "hub:acc1:vibe-panel"],
      [/what next/, "key"],
      [/deploy now/i, true],
      [/Add the DNS record/, false]
    ]);
    await runWizard({ checkOidc: fineProvider, exec: wrangler.exec, prompts: ui.prompts, bundle, root, api: async () => api, needsOwner: async () => false });
    expect(Object.keys(wrangler.calls.find(c => c.args[0] === "deploy")!.secrets!)).toEqual(["HUB_SIGNING_KEY"]);
  });

  test("brings a panel found on Cloudflare back, and leaves its secrets alone", async () => {
    const root = await tmpRoot();
    const wrangler = fakeWrangler();
    const { api } = fakeApi({
      workers: async () => ["found-panel"],
      bindings: async () => [
        { type: "plain_text", name: "VIBE_PANEL", text: "1" },
        { type: "plain_text", name: "VIBE_ORG", text: "agency.test" },
        { type: "plain_text", name: "OIDC_ISSUER", text: "https://idp.test" },
        { type: "plain_text", name: "OIDC_CLIENT_ID", text: "client" },
        { type: "plain_text", name: "PANEL_ALLOW", text: "agency.test" },
        { type: "d1", name: "DB", id: "11111111-1111-1111-1111-111111111111" },
        { type: "secret_text", name: "OIDC_CLIENT_SECRET" },
        { type: "secret_text", name: "HUB_SIGNING_KEY" }
      ] satisfies Binding[]
    });
    const ui = script([
      [/No panels found/, "search"],
      [/Which one/, "found-panel"],
      [/what next/, "redeploy"],
      [/deploy now/i, true],
      [/Add the DNS record/, false]
    ]);
    await runWizard({ checkOidc: fineProvider, exec: wrangler.exec, prompts: ui.prompts, bundle, root, api: async () => api, needsOwner: async () => false });
    expect((await readHub(root, "acc1", "found-panel"))?.vars.VIBE_ORG).toBe("agency.test");
    expect(wrangler.calls.find(c => c.args[0] === "deploy")!.args).not.toContain("--secrets-file");
  });

  test("the whole setup works without a custom domain, on the workers.dev address", async () => {
    const root = await tmpRoot();
    const wrangler = fakeWrangler();
    const { api, txt } = fakeApi();
    const ui = script([
      [/No panels found/, "new"],
      [/Worker name/, "vibe-panel"],
      [/D1 database name/, "vibe-panel"],
      [/Keep daily backups/, false],
      [/org's domain/, "agency.test"],
      [/OIDC issuer/, "https://idp.test"],
      [/OIDC client ID/, "client"],
      [/Who may sign in/, "agency.test"],
      [/Serve the panel from your own domain/, false],
      [/OIDC client secret/, "s3cret"],
      [/deploy now/i, true],
      [/Add the DNS record/, true]
    ]);
    await runWizard({ checkOidc: fineProvider, exec: wrangler.exec, prompts: ui.prompts, bundle, root, api: async () => api, needsOwner: async () => null });
    const saved = (await readHub(root, "acc1", "vibe-panel"))!;
    expect(saved.domain).toBeNull();
    expect(saved.url).toBe("https://vibe-panel.agency.workers.dev");
    expect(JSON.parse((await readFile(path.join(root, "acc1", "vibe-panel", "wrangler.jsonc"), "utf8")).replace(/^\/\/.*\n/, "")).routes).toBeUndefined();
    expect(ui.log.join("\n")).toContain("https://vibe-panel.agency.workers.dev/#setup=");
    expect(txt).toEqual([{ name: "_vibe-hub.agency.test", content: "https://vibe-panel.agency.workers.dev" }]);
    expect(ui.left()).toEqual([]);
  });

  test("an org domain isn't required: the panel's own address is the org, and no DNS record is offered", async () => {
    const root = await tmpRoot();
    const wrangler = fakeWrangler();
    const { api, txt } = fakeApi();
    const ui = script([
      [/No panels found/, "new"],
      [/Worker name/, "vibe-panel"],
      [/D1 database name/, "vibe-panel"],
      [/Keep daily backups/, false],
      [/org's domain/, ""],
      [/OIDC issuer/, "https://idp.test"],
      [/OIDC client ID/, "client"],
      [/Who may sign in/, "agency.test"],
      [/Serve the panel from your own domain/, false],
      [/OIDC client secret/, "s3cret"],
      [/deploy now/i, true]
    ]);
    await runWizard({ checkOidc: fineProvider, exec: wrangler.exec, prompts: ui.prompts, bundle, root, api: async () => api, needsOwner: async () => null });
    const saved = (await readHub(root, "acc1", "vibe-panel"))!;
    expect(saved.vars.VIBE_ORG).toBe("https://vibe-panel.agency.workers.dev");
    expect(txt).toEqual([]);
    expect(ui.log.join("\n")).toContain("no DNS record is needed");
    expect(ui.left()).toEqual([]);
  });

  test("an unreachable domain deploys to workers.dev and says what to do", async () => {
    const root = await tmpRoot();
    const wrangler = fakeWrangler();
    const { api } = fakeApi({ zoneFor: async () => null });
    const ui = script([
      [/No panels found/, "new"],
      [/Worker name/, "p"],
      [/D1 database name/, "p"],
      [/Keep daily backups/, false],
      [/org's domain/, "elsewhere.test"],
      [/OIDC issuer/, "https://idp.test"],
      [/OIDC client ID/, "c"],
      [/Who may sign in/, "elsewhere.test"],
      [/Serve the panel from your own domain/, true],
      [/Panel hostname/, "admin.elsewhere.test"],
      [/Deploy to workers.dev for now/, true],
      [/OIDC client secret/, "x"],
      [/deploy now/i, true]
    ]);
    await runWizard({ checkOidc: fineProvider, exec: wrangler.exec, prompts: ui.prompts, bundle, root, api: async () => api, needsOwner: async () => null });
    const saved = (await readHub(root, "acc1", "p"))!;
    expect(saved.domain).toBeNull();
    expect(saved.url).toBe("https://p.agency.workers.dev");
    expect(ui.log.join("\n")).toContain("_vibe-hub.elsewhere.test   TXT   \"https://p.agency.workers.dev\"");
  });

  test("an existing DNS record for the org is never overwritten", async () => {
    const root = await tmpRoot();
    await writeHub(root, { ...record, secrets: ["OIDC_CLIENT_SECRET", "HUB_SIGNING_KEY"] }, bundle);
    const wrangler = fakeWrangler();
    const { api, txt } = fakeApi({ txtRecords: async () => [{ id: "r", content: "https://old-hub.test" }] });
    const ui = script([[/Which panel/, "hub:acc1:vibe-panel"], [/what next/, "redeploy"], [/deploy now/i, true]]);
    await runWizard({ checkOidc: fineProvider, exec: wrangler.exec, prompts: ui.prompts, bundle, root, api: async () => api, needsOwner: async () => false });
    expect(txt).toEqual([]);
    expect(ui.log.join("\n")).toContain("already exists");
  });

  test("offers to log in when wrangler isn't, and stops if declined", async () => {
    const wrangler = fakeWrangler({ loggedIn: false });
    const ui = script([[/wrangler login/, false]]);
    await runWizard({ checkOidc: fineProvider, exec: wrangler.exec, prompts: ui.prompts, bundle, root: await tmpRoot(), api: async () => null });
    expect(wrangler.calls.map(c => c.args[0])).toEqual(["whoami"]);
  });

  test("a cancelled prompt ends quietly", async () => {
    const wrangler = fakeWrangler();
    const ui = script([]);
    ui.prompts.select = async () => { throw new Cancelled(); };
    await runWizard({ checkOidc: fineProvider, exec: wrangler.exec, prompts: ui.prompts, bundle, root: await tmpRoot(), api: async () => null });
    expect(ui.log.at(-1)).toContain("Cancelled");
  });
});
