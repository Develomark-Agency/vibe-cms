import { describe, expect, test } from "bun:test";
import path from "node:path";
import { findPanels, type Binding } from "../src/cli/deploy/cloudflare.ts";
import { configRoot, listHubs, readHub, renderWrangler, writeHub } from "../src/cli/deploy/state.ts";
import { bundle, fakeApi, record, tmpRoot } from "./deploy-fixtures.ts";

describe("hub state", () => {
  test("renders a Worker config that points at the bundle and marks the panel", () => {
    const config = JSON.parse(renderWrangler({ ...record, domain: "admin.agency.test" }, bundle).replace(/^\/\/.*\n/, ""));
    expect(config.main).toBe("/pkg/panel-dist/index.js");
    // Without this, a panel and a site on workers.dev in one account can't call each other.
    expect(config.compatibility_flags).toContain("global_fetch_strictly_public");
    expect(config.assets.directory).toBe("/pkg/panel-dist/client");
    expect(config.vars).toMatchObject({ VIBE_PANEL: "1", VIBE_ORG: "agency.test" });
    expect(config.routes).toEqual([{ pattern: "admin.agency.test", custom_domain: true }]);
    expect(config.r2_buckets).toEqual([{ binding: "BACKUPS", bucket_name: "vibe-panel-backups" }]);
    expect(config.d1_databases[0]).toMatchObject({ binding: "DB", database_id: record.database.id });
    const bare = JSON.parse(renderWrangler({ ...record, backups: null }, bundle).replace(/^\/\/.*\n/, ""));
    expect(bare.r2_buckets).toBeUndefined();
    expect(bare.routes).toBeUndefined();
  });

  test("keeps several hubs, across accounts, apart", async () => {
    const root = await tmpRoot();
    await writeHub(root, record, bundle);
    await writeHub(root, { ...record, name: "client-hub", accountId: "acc2" }, bundle);
    await writeHub(root, { ...record, name: "vibe-panel", accountId: "acc2" }, bundle);
    expect((await listHubs(root)).map(h => `${h.accountId}/${h.name}`).toSorted()).toEqual(["acc1/vibe-panel", "acc2/client-hub", "acc2/vibe-panel"]);
    expect((await readHub(root, "acc1", "vibe-panel"))?.accountId).toBe("acc1");
    expect(await listHubs(path.join(root, "nothing-here"))).toEqual([]);
  });

  test("lives under the user's config directory unless told otherwise", () => {
    expect(configRoot({ XDG_CONFIG_HOME: "/x" })).toBe("/x/vibe-cms/panels");
    expect(configRoot({ VIBE_CMS_HOME: "/y" })).toBe("/y/panels");
  });
});

describe("finding panels on Cloudflare", () => {
  test("keeps Workers with the VIBE_PANEL variable and reads their settings back", async () => {
    const bindings: Record<string, Binding[]> = {
      panel: [
        { type: "plain_text", name: "VIBE_PANEL", text: "1" },
        { type: "plain_text", name: "VIBE_ORG", text: "agency.test" },
        { type: "d1", name: "DB", id: "11111111-1111-1111-1111-111111111111" },
        { type: "r2_bucket", name: "BACKUPS", bucket_name: "bk" },
        { type: "secret_text", name: "HUB_SIGNING_KEY" }
      ],
      other: [{ type: "plain_text", name: "VIBE_ORG", text: "not-a-panel" }],
      broken: []
    };
    const { api } = fakeApi({
      workers: async () => ["panel", "other", "broken", "unreadable"],
      databases: async () => [{ id: "11111111-1111-1111-1111-111111111111", name: "my-db" }],
      bindings: async (_: string, name: string) => {
        if(!bindings[name]) throw new Error("denied");
        return bindings[name];
      },
      domains: async () => ["admin.agency.test"]
    });
    const found = await findPanels(api, "acc1");
    expect(found.map(f => f.name)).toEqual(["panel"]);
    expect(found[0]!.secrets).toEqual(["HUB_SIGNING_KEY"]);
    expect(found[0]!.record).toMatchObject({ backups: "bk", domain: "admin.agency.test", vars: { VIBE_ORG: "agency.test" }, database: { name: "my-db" } });
  });
});
