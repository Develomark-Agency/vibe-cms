import { beforeEach, describe, expect, test } from "bun:test";
import { permissionSummary } from "../src/handler/auth.ts";
import { createHandler } from "../src/handler/index.ts";
import { defineConfig } from "../src/index.ts";
import v from "../src/schema/index.ts";
import { config, roles } from "./fixture.ts";
import { resetHandler, t } from "./handler-fixtures.ts";
import { createD1, ctx, png } from "./helpers.ts";

beforeEach(resetHandler);

describe("site settings", () => {
  test("name, accent and icon show up everywhere", async () => {
    const { id } = (await t.api("/api/site")).body;
    expect((await t.api("/api/site")).body).toEqual({ id, name: "site.test", accent: null, icon: null, favicon: null, stripMetadata: true, backups: false });

    const form = new FormData();
    form.set("file", new File([png(64, 64)], "logo.png", { type: "image/png" }));
    const logo = (await t.api("/api/assets", { method: "POST", body: form })).body;

    const saved = await t.api("/api/site", { method: "PATCH", json: { name: "  Acme  ", accent: "#2563EB", icon: logo.id } });
    expect(saved.body).toEqual({ id, name: "Acme", accent: "#2563eb", icon: { id: logo.id, url: logo.url }, favicon: null, stripMetadata: true, backups: false });

    const descriptor = await (await t.vibe.handle(new Request("https://site.test/.well-known/vibe-cms"), t.env, ctx)).json() as any;
    expect(descriptor).toMatchObject({ id, name: "Acme", accent: "#2563eb", icon: logo.url });
    expect((await t.api("/api/info")).body.settings.name).toBe("Acme");
    expect(await t.vibe.site(t.env)).toMatchObject({ id, name: "Acme" });
    expect((await t.vibe.site(t.env)).icon?.url).toBe(`/_vibe/media/${logo.id}.png`);

    // The icon can't be deleted out from under the site.
    expect((await t.api(`/api/assets/${logo.id}`, { method: "DELETE" })).status).toBe(409);

    const reset = await t.api("/api/site", { method: "PATCH", json: { accent: null, icon: null } });
    expect(reset.body).toEqual({ id, name: "Acme", accent: null, icon: null, favicon: null, stripMetadata: true, backups: false });
  });

  test("each database is its own site, with an ID made once and kept", async () => {
    function site(env: { DB: ReturnType<typeof createD1> }) {
      return createHandler(defineConfig({ collections: { page: { schema: v.object({ title: v.text() }) } } }), { bindings: (e: typeof env) => ({ db: e.DB }) }).site(env);
    }
    const env = { DB: createD1() };
    const { id } = await site(env);
    expect(id).toMatch(/^site_/);
    expect((await site(env)).id).toBe(id);
    expect((await site({ DB: createD1() })).id).not.toBe(id);
  });

  test("without an icon, the site's own favicon shows, found through its handler", async () => {
    const env = { DB: createD1() };
    const vibe = createHandler(defineConfig({ collections: { page: { schema: v.object({ title: v.text() }) } } }), { bindings: (e: typeof env) => ({ db: e.DB }) });
    let homes = 0;
    const worker = vibe({
      fetch: async request => {
        const { pathname } = new URL(request.url);
        if(pathname === "/") {
          homes++;
          // The page reads the site's settings while rendering; that mustn't look at the site again.
          await vibe.site(env);
          return new Response("<html><head><link rel=\"stylesheet\" href=\"/a.css\"><link rel=\"icon\" type=\"image/svg+xml\" href=\"/brand/mark.svg?v=2\"></head></html>", { headers: { "content-type": "text/html" } });
        }
        if(pathname === "/brand/mark.svg") return new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } });
        return new Response("Not found", { status: 404 });
      }
    });
    async function descriptor() {
      return await (await worker.fetch!(new Request("https://site.test/.well-known/vibe-cms"), env, ctx)).json() as any;
    }
    // Inline, so a panel on another origin needn't request it (a dev server refuses that).
    expect((await descriptor()).icon).toBe(`data:image/svg+xml;base64,${btoa("<svg/>")}`);
    expect((await vibe.site(env)).favicon).toBe("/brand/mark.svg?v=2");
    await descriptor();
    // Looked at once, then kept for a day.
    expect(homes).toBe(1);
  });

  test("falls back to /favicon.ico, and to nothing", async () => {
    async function favicon(files: Record<string, string>) {
      const env = { DB: createD1() };
      const vibe = createHandler(defineConfig({ collections: { page: { schema: v.object({ title: v.text() }) } } }), { bindings: (e: typeof env) => ({ db: e.DB }) });
      const worker = vibe({
        fetch: async request => {
          const type = files[new URL(request.url).pathname];
          return type ? new Response("x", { headers: { "content-type": type } }) : new Response("Not found", { status: 404, headers: { "content-type": "text/html" } });
        }
      });
      return (await (await worker.fetch!(new Request("https://site.test/.well-known/vibe-cms"), env, ctx)).json() as any).icon;
    }
    expect(await favicon({ "/": "text/html", "/favicon.ico": "image/x-icon" })).toBe(`data:image/x-icon;base64,${btoa("x")}`);
    expect(await favicon({ "/": "text/html" })).toBe(null);
  });

  test("rejects bad values and needs the siteSettings permission", async () => {
    expect((await t.api("/api/site", { method: "PATCH", json: { accent: "orange" } })).status).toBe(400);
    expect((await t.api("/api/site", { method: "PATCH", json: { name: " " } })).status).toBe(400);
    expect((await t.api("/api/site", { method: "PATCH", json: { icon: "ast_missing" } })).status).toBe(400);
    t.setToken("");
    expect((await t.api("/api/site", { method: "PATCH", json: { name: "Nope" } })).status).toBe(401);
    // Writing content doesn't imply changing the site's branding.
    expect(permissionSummary({ config, roles: { map: roles } }, { sub: "x", roles: ["editor"] }).site).toBe(false);
  });
});
