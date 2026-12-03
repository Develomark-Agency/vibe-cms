import { beforeEach, describe, expect, test } from "bun:test";
import { can, permissionSummary } from "../src/handler/auth.ts";
import { beyondReach } from "../src/roles.ts";
import type { Action } from "../src/config.ts";
import { previewScope } from "../src/handler/preview/index.ts";
import { field } from "../src/preview/index.ts";
import { eq } from "../src/query/index.ts";
import pkg from "../package.json" with { type: "json" };
import { config } from "./fixture.ts";
import { createAuthor, createPost, resetHandler, t } from "./handler-fixtures.ts";
import { ctx } from "./helpers.ts";

const { post } = config.schemas;

beforeEach(resetHandler);

describe("auth", () => {
  test("anonymous users read published content but not drafts or the editor API", async () => {
    await createPost({ title: "Public", slug: "public" });
    t.setToken("");
    const query = await t.api("/api/query", { method: "POST", json: { queries: [{ type: "post", op: "findMany", args: {} }] } });
    expect(query.body.results[0]).toHaveLength(1);
    const drafts = await t.api("/api/query", { method: "POST", json: { queries: [{ type: "post", op: "findMany", args: {}, drafts: true }] } });
    expect(drafts.status).toBe(401);
    expect((await t.api("/api/documents/post")).status).toBe(401);
  });

  test("site descriptor", async () => {
    const response = await t.vibe.handle(new Request("https://site.test/.well-known/vibe-cms"), t.env, ctx);
    expect(await response.json()).toEqual({
      protocol: 1,
      version: pkg.version,
      id: expect.stringMatching(/^site_[a-z0-9]{17}$/),
      name: "site.test",
      accent: null,
      icon: null,
      org: "https://hub.test",
      hub: "https://hub.test",
      orgMove: null,
      backups: false,
      admin: "https://site.test/_vibe/admin",
      // Media without an Images binding.
      warnings: [expect.objectContaining({ code: "images.missing-binding" })]
    });
  });
});

describe("session probe", () => {
  test("no credentials is not an error; a bad token is", async () => {
    t.setToken("");
    const anonymous = await t.api("/api/session");
    expect(anonymous.status).toBe(200);
    expect(anonymous.body).toEqual({ user: null });
    t.setToken("not-a-token");
    expect((await t.api("/api/session")).status).toBe(401);
  });
});

describe("roles", () => {
  test("stored roles are listed, then edited as data", async () => {
    const listed = await t.api("/api/roles");
    expect(listed.body.roles.map((role: { name: string }) => role.name)).toEqual(["editor", "translator"]);
    expect(listed.body.canEdit).toBe(true);

    const saved = await t.api("/api/roles/client", { method: "PUT", json: { rules: { post: ["read", "write"], publish: false } } });
    expect(saved.status).toBe(200);
    expect(saved.body.role.rules).toEqual({ post: ["read", "write"], publish: false });
    expect((await t.api("/api/roles")).body.roles).toHaveLength(3);

    expect((await t.api("/api/roles/client")).status).toBe(404);
    expect((await t.api("/api/roles/client", { method: "DELETE" })).status).toBe(200);
    expect((await t.api("/api/roles/client", { method: "DELETE" })).status).toBe(404);
  });

  test("rules are checked against the site's types and locales", async () => {
    const badType = await t.api("/api/roles/x", { method: "PUT", json: { rules: { homepage: ["read"] } } });
    expect(badType.status).toBe(400);
    expect(badType.body.error).toContain("homepage");
    expect((await t.api("/api/roles/x", { method: "PUT", json: { rules: { write: { locales: ["de"] } } } })).status).toBe(400);
    expect((await t.api("/api/roles/x", { method: "PUT", json: { rules: { post: ["fly"] } } })).status).toBe(400);
    // Publishing is only ever listed per type; `publish` can switch it off, never on.
    expect((await t.api("/api/roles/x", { method: "PUT", json: { rules: { post: ["read", "write"], publish: true } } })).status).toBe(400);
    expect((await t.api("/api/roles/owner", { method: "PUT", json: { rules: { all: true } } })).status).toBe(400);
  });

  test("presets and templates are trimmed to what the site has", async () => {
    const { body } = await t.api("/api/roles/presets");
    const translator = body.presets.find((preset: { name: string }) => preset.name === "translator");
    expect(translator.rules.write).toEqual({ locales: ["fr"] });

    const applied = await t.api("/api/roles/apply", { method: "POST", json: { roles: { client: { post: ["read", "write"], homepage: ["read"] } } } });
    expect(applied.status).toBe(200);
    expect(applied.body.skipped).toEqual(["client: homepage doesn't exist on this site"]);
    const schema = await t.api("/api/roles/schema");
    expect(schema.body.locales).toEqual(["en", "fr"]);
  });

  test("publishing is listed, not implied; backups can be taken without restoring", () => {
    const access = { config, roles: { map: {
      writer: { post: ["read" as const, "write" as const] },
      publisher: { post: ["read" as const, "write" as const, "publish" as const] },
      off: { post: ["read" as const, "write" as const, "publish" as const], publish: false as const },
      taker: { backups: "take" as const }
    } } };
    expect(can(access, { sub: "x", roles: ["writer"] }, { action: "publish", type: "post" })).toBe(false);
    expect(can(access, { sub: "x", roles: ["publisher"] }, { action: "publish", type: "post" })).toBe(true);
    expect(can(access, { sub: "x", roles: ["off"] }, { action: "publish", type: "post" })).toBe(false);
    expect(can(access, { sub: "x", roles: ["taker"] }, { action: "read", scope: "backups" })).toBe(true);
    expect(can(access, { sub: "x", roles: ["taker"] }, { action: "write", scope: "backups" })).toBe(false);
  });

  test("role managers only reach as far as their own roles", () => {
    const schema = { types: [{ name: "post", label: "Post" }, { name: "author", label: "Author" }], locales: ["en", "fr"] };
    const lead = [{ post: ["read", "write", "publish"] as Action[], media: ["read", "write"] as Action[], manageRoles: true }];
    expect(beyondReach({ post: ["read", "write"] }, lead, schema)).toEqual([]);
    expect(beyondReach({ post: ["read", "write", "publish", "delete"] }, lead, schema)).toEqual(["delete on post"]);
    expect(beyondReach({ author: ["read"] }, lead, schema)).toEqual(["read on author"]);
    expect(beyondReach({ "*": ["read"] }, lead, schema)).toEqual(["read on author", "read on other types"]);
    expect(beyondReach({ all: true }, lead, schema)).toContain("Everything");
    expect(beyondReach({ backups: "take", siteSettings: true }, lead, schema)).toEqual(["site settings", "taking backups"]);
    // A translator can hand out French, not German or every language.
    const translator = [{ "*": ["read"] as Action[], write: { locales: ["fr"] }, manageRoles: true }];
    expect(beyondReach({ post: ["read"], write: { locales: ["fr"] } }, translator, schema)).toEqual([]);
    expect(beyondReach({ post: ["read", "write"] }, translator, schema)).toEqual(["writing in every language"]);
    // Owners and `all` reach everything.
    expect(beyondReach({ all: true }, [{ all: true }], schema)).toEqual([]);
  });

  test("permission checks read stored roles", async () => {
    const access = { config, roles: { map: { reader: { post: ["read" as const] } } } };
    expect(permissionSummary(access, { sub: "x", roles: ["reader"] }).types.post).toMatchObject({ read: true, write: false });
    expect(permissionSummary(access, { sub: "x", roles: ["editor"] }).types.post?.read).toBe(false);
  });
});

describe("draft preview", () => {
  /** The site's own handler, wrapped by vibe(): renders the post's live title, from drafts when previewing. */
  function site() {
    return t.vibe({
      fetch: async () => {
        const found = await t.vibe.client(t.env).query(post).findFirst({ where: eq(post.slug, "hello") });
        return new Response(`<html><body><h1>${found?.title ?? "none"}</h1></body></html>`, { headers: { "content-type": "text/html" } });
      }
    });
  }

  async function previewCookie(path = "/posts/hello", popOut = false) {
    const { status, body } = await t.api("/api/preview", { method: "POST" });
    expect(status).toBe(200);
    const response = await t.vibe.handle(new Request(`https://site.test/_vibe/preview?code=${body.code}&path=${encodeURIComponent(path)}${popOut ? "&window=1" : ""}`), t.env, ctx);
    return response;
  }

  test("the editor's code becomes a preview cookie, once, and only lands on this site's paths", async () => {
    const response = await previewCookie();
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://site.test/posts/hello");
    expect(response.headers.get("set-cookie")).toMatch(/^vibe_preview=[\w.-]+; Path=\/; HttpOnly; Max-Age=3600; SameSite=None; Secure; Partitioned$/);

    const offsite = await previewCookie("//evil.test/x");
    expect(offsite.headers.get("location")).toBe("https://site.test/");

    t.setToken("");
    expect((await t.api("/api/preview", { method: "POST" })).status).toBe(401);
  });

  test("site requests with the cookie read drafts, aren't cached, and load the preview script", async () => {
    const created = await createPost({ title: "Hello", slug: "hello" });
    await t.api(`/api/documents/post/${created.id}`, { method: "PUT", json: { data: { ...created.draft, title: "Draft title" } } });
    const cookie = (await previewCookie()).headers.get("set-cookie")!.split(";")[0]!;
    const worker = site();

    const live = await worker.fetch(new Request("https://site.test/posts/hello"), t.env, ctx);
    expect(await live.text()).toContain("<h1>Hello</h1>");
    expect(live.headers.get("cache-control")).toBeNull();

    const preview = await worker.fetch(new Request("https://site.test/posts/hello", { headers: { cookie, "sec-fetch-dest": "iframe" } }), t.env, ctx);
    const html = await preview.text();
    expect(html).toContain("<h1>Draft title</h1>");
    expect(html).toContain("<script src=\"/_vibe/preview.js\" defer></script></body>");
    expect(preview.headers.get("cache-control")).toBe("no-store");
    // Each preview page renews the cookie for another hour.
    expect(preview.headers.get("set-cookie")).toMatch(/^vibe_preview=[\w.-]+; Path=\/; HttpOnly; Max-Age=3600;/);

    // The same browser opening the site in a tab of its own sees the live site, cookie or not.
    const tab = await worker.fetch(new Request("https://site.test/posts/hello", { headers: { cookie, "sec-fetch-dest": "document" } }), t.env, ctx);
    expect(await tab.text()).toContain("<h1>Hello</h1>");
    expect(tab.headers.get("set-cookie")).toBeNull();
    // Browsers that don't say where a page loads still get the preview.
    const older = await worker.fetch(new Request("https://site.test/posts/hello", { headers: { cookie } }), t.env, ctx);
    expect(await older.text()).toContain("<h1>Draft title</h1>");

    // A forged or expired cookie is just a normal visit.
    const forged = await worker.fetch(new Request("https://site.test/posts/hello", { headers: { cookie: "vibe_preview=nope" } }), t.env, ctx);
    expect(await forged.text()).toContain("<h1>Hello</h1>");

    const script = await t.vibe.handle(new Request("https://site.test/_vibe/preview.js"), t.env, ctx);
    expect(script.headers.get("content-type")).toContain("javascript");
    const source = await script.text();
    expect(() => new Function(source)).not.toThrow();

    const exit = await t.vibe.handle(new Request("https://site.test/_vibe/preview/exit?path=/posts/hello"), t.env, ctx);
    expect(exit.headers.get("set-cookie")).toContain("vibe_preview=; Path=/; HttpOnly; Max-Age=0");
    const closed = await t.vibe.handle(new Request("https://site.test/_vibe/api/preview", { method: "DELETE" }), t.env, ctx);
    expect(closed.headers.get("set-cookie")).toContain("vibe_preview=; Path=/; HttpOnly; Max-Age=0");
  });

  test("previews know which document each value came from, for field() and the picker", async () => {
    const ada = await createAuthor();
    const created = await createPost({ title: "Hello", slug: "hello", author: ada, tags: ["news"] });
    const cookie = (await previewCookie()).headers.get("set-cookie")!.split(";")[0]!;
    const worker = t.vibe({
      fetch: async () => {
        const found = await t.vibe.client(t.env).query(post).findFirst({ where: eq(post.slug, "hello"), with: { author: true } });
        const scope = previewScope.getStore();
        return Response.json({
          pick: scope?.pick ?? false,
          title: field(found, "title") ?? null,
          tag: field(found?.tags, 0) ?? null,
          author: field(found?.author, "name") ?? null,
          attribute: field.attribute(found, "title")
        });
      }
    });
    const headers = { cookie, "sec-fetch-dest": "empty" };
    function source(path: Array<string | number>) {
      return JSON.stringify({ type: "post", id: created.id, locale: "en", path });
    }
    const preview = await (await worker.fetch(new Request("https://site.test/posts/hello", { headers }), t.env, ctx)).json();
    expect(preview).toEqual({
      pick: false,
      title: source(["title"]),
      tag: source(["tags", 0]),
      // An expanded reference is its own document.
      author: JSON.stringify({ type: "author", id: ada, locale: "en", path: ["name"] }),
      // For HTML built as strings: escaped, with its leading space.
      attribute: ` data-vibe-field="${source(["title"]).replace(/"/g, "&quot;")}"`
    });
    // The picker's background render is marked as such.
    const picked = await (await worker.fetch(new Request("https://site.test/posts/hello", { headers: { ...headers, "x-vibe-pick": "1" } }), t.env, ctx)).json();
    expect(picked.pick).toBe(true);
    // Outside a preview, nothing is marked, header or not.
    const live = await (await worker.fetch(new Request("https://site.test/posts/hello", { headers: { "x-vibe-pick": "1" } }), t.env, ctx)).json();
    expect(live).toEqual({ pick: false, title: null, tag: null, author: null, attribute: "" });
  });

  test("a pop-out opens a window page that frames the site", async () => {
    const response = await previewCookie("/posts/hello?x=<b>", true);
    expect(response.headers.get("location")).toBe("https://site.test/_vibe/preview/window?path=%2Fposts%2Fhello%3Fx%3D%3Cb%3E");
    const page = await t.vibe.handle(new Request(response.headers.get("location")!), t.env, ctx);
    const html = await page.text();
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(html).toContain("<iframe id=\"frame\" title=\"Draft preview\" src=\"/posts/hello?x=&lt;b>\">");
    const offsite = await t.vibe.handle(new Request("https://site.test/_vibe/preview/window?path=//evil.test"), t.env, ctx);
    expect(await offsite.text()).toContain("src=\"/\"");
  });
});
