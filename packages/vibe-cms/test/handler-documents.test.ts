import { beforeEach, describe, expect, test } from "bun:test";
import { createHandler } from "../src/handler/index.ts";
import { and, desc, eq, gt, has, inArray } from "../src/query/index.ts";
import { defineConfig } from "../src/index.ts";
import { image } from "../src/media/index.ts";
import v from "../src/schema/index.ts";
import { calls, config } from "./fixture.ts";
import { createAuthor, createPost, resetHandler, t } from "./handler-fixtures.ts";
import { createD1, createR2, ctx } from "./helpers.ts";

const { post, author } = config.schemas;

beforeEach(resetHandler);

describe("documents", () => {
  test("drafts, publishing and status", async () => {
    const created = await createPost({ title: "Hello", slug: "hello" }, false);
    expect(created.status).toBe("draft");
    expect(created.draft.searchText).toBe("t:hello");

    const client = t.vibe.client(t.env);
    expect(await client.query(post).findMany()).toHaveLength(0);
    expect(await client.query(post, { drafts: true }).findMany()).toHaveLength(1);

    const published = await t.api(`/api/documents/post/${created.id}/publish`, { method: "POST", json: {} });
    expect(published.body.status).toBe("published");

    const edited = await t.api(`/api/documents/post/${created.id}`, {
      method: "PUT",
      json: { data: { ...published.body.draft, title: "Hello again" }, baseUpdatedAt: published.body.updatedAt }
    });
    expect(edited.body.status).toBe("changed");

    const stale = await t.api(`/api/documents/post/${created.id}`, {
      method: "PUT",
      json: { data: published.body.draft, baseUpdatedAt: published.body.updatedAt }
    });
    expect(stale.status).toBe(409);

    const live = await client.query(post).findFirst({ where: eq(post.slug, "hello") });
    expect(live?.title).toBe("Hello");
    expect(live?.$meta.status).toBe("changed");
    expect(calls).toContain("afterWrite:post:publish");
  });

  test("validation blocks publishing but not drafts", async () => {
    const draft = await t.api("/api/documents/post", { method: "POST", json: { data: { title: "", slug: "Bad Slug", tags: [], layout: "default" } } });
    expect(draft.status).toBe(201);
    expect(draft.body.issues.map((i: any) => i.path.join("."))).toEqual(["title", "slug"]);
    const publish = await t.api(`/api/documents/post/${draft.body.id}/publish`, { method: "POST", json: {} });
    expect(publish.status).toBe(422);
  });

  test("references must exist and can be expanded both ways", async () => {
    const missing = await t.api("/api/documents/post", {
      method: "POST",
      json: { data: { title: "x", slug: "x", tags: [], layout: "default", author: "doc_nope" }, publish: true }
    });
    expect(missing.status).toBe(422);
    expect(missing.body.data.issues[0].message).toMatch(/does not exist/);

    const ada = await createAuthor("Ada");
    const grace = await createAuthor("Grace");
    const first = await createPost({ title: "One", slug: "one", author: ada, publishedAt: "2026-02-01" });
    await createPost({ title: "Two", slug: "two", author: ada, publishedAt: "2026-03-01", related: [first.id] });
    await createPost({ title: "Three", slug: "three", author: grace, publishedAt: "2025-12-01" });

    const client = t.vibe.client(t.env);
    const posts = await client.query(post).findMany({
      where: gt(post.publishedAt, new Date("2026-01-01")),
      orderBy: [desc(post.publishedAt)],
      with: { author: true, related: true }
    });
    expect(posts.map(p => p.title)).toEqual(["Two", "One"]);
    expect(posts[0]!.author?.name).toBe("Ada");
    expect(posts[0]!.related?.[0]?.title).toBe("One");

    const authors = await client.query(author).findMany({
      where: inArray(author.id, [ada, grace]),
      orderBy: [desc(author.name)],
      with: { posts: { orderBy: [desc(post.publishedAt)], limit: 1 } }
    });
    expect(authors.map(a => [a.name, a.posts.map(p => p.title)])).toEqual([["Grace", ["Three"]], ["Ada", ["Two"]]]);

    const blocked = await t.api(`/api/documents/author/${ada}`, { method: "DELETE" });
    expect(blocked.status).toBe(409);
  });

  test("array filters and counts", async () => {
    await createPost({ title: "A", slug: "a", tags: ["news", "cms"] });
    await createPost({ title: "B", slug: "b", tags: ["cms"], layout: "wide" });
    const client = t.vibe.client(t.env);
    expect(await client.query(post).count({ where: has(post.tags, "cms") })).toBe(2);
    const wide = await client.query(post).findMany({ where: and(has(post.tags, "cms"), eq(post.layout, "wide")) });
    expect(wide.map(p => p.title)).toEqual(["B"]);
  });

  test("i18n falls back to the default locale", async () => {
    const created = await createPost({ title: "Hello", slug: "hello" });
    const client = t.vibe.client(t.env);
    expect((await client.query(post).findFirst({ locale: "fr" }))?.title).toBe("Hello");
    await t.api(`/api/documents/post/${created.id}?locale=fr`, {
      method: "PUT",
      json: { data: { ...created.draft, title: "Bonjour" }, publish: true }
    });
    expect((await client.query(post).findFirst({ locale: "fr" }))?.title).toBe("Bonjour");
    expect((await client.query(post).findFirst({ locale: "en" }))?.title).toBe("Hello");
    const doc = await t.api(`/api/documents/post/${created.id}?locale=fr`);
    expect(doc.body.locales.map((l: any) => l.locale).sort()).toEqual(["en", "fr"]);
  });

  test("versions and restore", async () => {
    const created = await createPost({ title: "V1", slug: "v" });
    await t.api(`/api/documents/post/${created.id}`, { method: "PUT", json: { data: { ...created.draft, title: "V2" }, publish: true } });
    const { body } = await t.api(`/api/documents/post/${created.id}/versions`);
    expect(body.versions.map((v: any) => v.ver)).toEqual([2, 1]);
    const restored = await t.api(`/api/documents/post/${created.id}/versions/1/restore`, { method: "POST", json: {} });
    expect(restored.body.draft.title).toBe("V1");
    expect(restored.body.status).toBe("changed");
  });

  test("scheduled publishing", async () => {
    const created = await createPost({ title: "Later", slug: "later" }, false);
    const runAt = new Date(Date.now() + 60_000).toISOString();
    const scheduled = await t.api(`/api/documents/post/${created.id}/schedule`, { method: "POST", json: { action: "publish", runAt } });
    expect(scheduled.body.schedules).toHaveLength(1);
    // Edits after scheduling don't sneak into the scheduled publish.
    await t.api(`/api/documents/post/${created.id}`, { method: "PUT", json: { data: { ...created.draft, title: "Edited" } } });
    await t.vibe.scheduled({ cron: "* * * * *", scheduledTime: Date.now() + 120_000 }, t.env, ctx);
    const client = t.vibe.client(t.env);
    const live = await client.query(post).findFirst();
    expect(live?.title).toBe("Later");
    expect(live?.$meta.status).toBe("changed");
  });

  test("plugins can cancel deletes and add routes", async () => {
    await t.api("/api/documents/post", { method: "POST", json: { id: "protected", data: { title: "P", slug: "p", tags: [], layout: "default" } } });
    const response = await t.api("/api/documents/post/protected", { method: "DELETE" });
    expect(response.status).toBe(409);
    expect(response.body.error).toBe("This one is protected");
    const hello = await t.api("/plugins/audit/hello/world");
    expect(hello.body).toEqual({ hello: "world" });
  });
});

describe("search", () => {
  async function search(query: string) {
    const { status, body } = await t.api("/api/actions/documents.search", { method: "POST", json: { query } });
    expect(status).toBe(200);
    return body.results as Array<{ id: string, type: string, title: string | null, excerpt: string | null }>;
  }

  test("ranks title matches first, finds body text, follows edits and deletes", async () => {
    const faq = await createPost({ title: "Moving FAQ", slug: "faq", seo: { description: "Common questions before moving" } });
    const boxes = await createPost({ title: "Box sizes", slug: "boxes", seo: { description: "Wardrobe boxes for hanging clothes, see the FAQ page" } });
    await createAuthor("Ada Lovelace");

    expect((await search("faq")).map(r => r.id)).toEqual([faq.id, boxes.id]);
    // Words match as prefixes, across types, with an excerpt only when the title didn't match.
    const [hit] = await search("wardr hang");
    expect(hit).toMatchObject({ id: boxes.id, type: "post", title: "Box sizes" });
    expect(hit!.excerpt).toContain("\u0001Wardrobe\u0002");
    expect((await search("lovel")).map(r => r.type)).toEqual(["author"]);
    // Slugs and option values aren't prose, so they aren't indexed.
    expect(await search("boxes default")).toEqual([]);

    // Search covers what's live and what's being edited, so the old title matches until the new one is published.
    await t.api(`/api/documents/post/${faq.id}`, { method: "PUT", json: { data: { ...faq.draft, title: "Questions" }, baseUpdatedAt: faq.updatedAt } });
    expect((await search("questi")).map(r => r.id)).toEqual([faq.id]);
    expect((await search("faq")).map(r => r.id)).toEqual([faq.id, boxes.id]);
    await t.api("/api/actions/documents.publish", { method: "POST", json: { type: "post", id: faq.id } });
    expect((await search("faq")).map(r => r.id)).toEqual([boxes.id]);
    await t.api(`/api/documents/post/${boxes.id}`, { method: "DELETE" });
    expect(await search("wardrobe")).toEqual([]);
  });

  test("a list's search uses the index, counts the whole type and explains body matches", async () => {
    const pads = await createPost({ title: "Rainy days", slug: "rain", seo: { description: "Furniture pads keep everything dry" } });
    const floors = await createPost({ title: "Floors and furniture", slug: "floors" });
    await createPost({ title: "Unrelated", slug: "other" });
    const { body } = await t.api("/api/actions/documents.list", { method: "POST", json: { type: "post", search: "furn" } });
    // Unsorted, best matches come first: a title hit outranks a body hit.
    expect(body.docs.map((d: { id: string }) => d.id)).toEqual([floors.id, pads.id]);
    expect(body).toMatchObject({ total: 2, all: 3 });
    expect(Object.keys(body.excerpts)).toEqual([pads.id]);
    expect(body.excerpts[pads.id]).toContain("\u0001Furniture\u0002 pads keep everything dry");
    // Hidden fields (the audit plugin's derived `searchText`) aren't indexed.
    expect(body.excerpts[pads.id]).not.toContain("t:");
    const sorted = await t.api("/api/actions/documents.list", { method: "POST", json: { type: "post", search: "furn", sort: "title" } });
    expect(sorted.body.docs.map((d: { title: string }) => d.title)).toEqual(["Floors and furniture", "Rainy days"]);
    const hidden = await t.api("/api/actions/documents.list", { method: "POST", json: { type: "post", search: "t rainy" } });
    expect(hidden.body.total).toBe(0);
    // Punctuation alone isn't a search.
    const blank = await t.api("/api/actions/documents.list", { method: "POST", json: { type: "post", search: "?!" } });
    expect(blank.body.total).toBe(3);
  });

  test("full-text conditions refuse published content, which the index doesn't hold", async () => {
    const client = t.vibe.client(t.env);
    await expect((async () => await client.query(post).findMany({ where: { op: "fulltext", value: "x" } }))()).rejects.toThrow(/drafts only/);
  });

  test("needs a session, since it searches drafts", async () => {
    await createAuthor("Grace Hopper");
    t.setToken("");
    const { status } = await t.api("/api/actions/documents.search", { method: "POST", json: { query: "grace" } });
    expect(status).toBe(401);
  });
});

describe("unique fields and paths", () => {
  test("path format", async () => {
    const { validate } = await import("../src/schema/validate/index.ts");
    const v = (await import("../src/schema/index.ts")).default;
    expect(validate(v.text({ format: "path" }), "/about/team").issues).toEqual([]);
    expect(validate(v.text({ format: "path" }), "/").issues).toEqual([]);
    for(const bad of ["about", "/About", "/about/", "/a b", "//x"]) expect(validate(v.text({ format: "path" }), bad).issues).toHaveLength(1);
  });

  test("a unique field can't repeat within a type and locale", async () => {
    await createPost({ title: "One", slug: "hello" });
    const draft = await createPost({ title: "Two", slug: "hello" }, false);
    expect(draft.issues).toEqual([{ path: ["slug"], message: "Another document already uses “hello”" }]);
    const published = await t.api("/api/documents/post", { method: "POST", json: { data: { title: "Three", slug: "hello", tags: [], layout: "default" }, publish: true } });
    expect(published.status).toBe(422);
    // Editing the document that holds the value is fine.
    const again = await t.api(`/api/documents/post/${draft.id}`, { method: "PUT", json: { data: { ...draft.draft, slug: "hello-two" } } });
    expect(again.body.issues).toEqual([]);
  });
});

describe("content stored under an older schema", () => {
  const before = defineConfig({ collections: { post: { schema: v.object({ title: v.text(), cover: v.optional(v.text({ format: "url" })), views: v.optional(v.number()) }) } } });
  const after = defineConfig({ collections: { post: { schema: v.object({ title: v.text(), cover: v.optional(image()), views: v.optional(v.number()), subtitle: v.text() }) } } });

  async function publishedUnderOldSchema() {
    const env = { DB: createD1(), MEDIA: createR2() };
    function bindings(e: typeof env) {
      return { db: e.DB, storage: e.MEDIA };
    }
    const old = createHandler(before, { dev: true, bindings });
    const { token } = await (await old.handle(new Request("https://site.test/_vibe/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dev: true }) }), env, ctx)).json() as { token: string };
    const created = await old.handle(new Request("https://site.test/_vibe/api/actions/documents.create", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ type: "post", data: { title: "Hi", cover: "https://cdn.test/a.jpg" }, publish: true })
    }), env, ctx);
    const { id } = await created.json() as { id: string };
    return { env, id, token, vibe: createHandler(after, { dev: true, bindings }) };
  }

  test("published reads name the document and field that no longer fit", async () => {
    const { env, id, vibe } = await publishedUnderOldSchema();
    const error = await vibe.client(env).query(after.schemas.post).findMany().then(undefined, (e: unknown) => e) as Error & { status: number, details: any };
    expect(error.status).toBe(409);
    expect(error.message).toContain(`post ${id} (en) has the text "https://cdn.test/a.jpg" in "cover", which expects a media library file`);
    expect(error.message).toContain("vibe-cms docs schema-changes");
    expect(error.details.mismatches).toEqual([{ type: "post", id, locale: "en", path: ["cover"], expected: expect.any(String), found: "the text \"https://cdn.test/a.jpg\"" }]);

    // The public API answers with the same, as a tagged error.
    const response = await vibe.handle(new Request("https://site.test/_vibe/api/query", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ queries: [{ type: "post", op: "findMany", args: {} }] })
    }), env, ctx);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "CONFLICT", data: { mismatches: [{ id, path: ["cover"] }] } });
  });

  test("missing fields aren't mismatches, and drafts and edits still work", async () => {
    const { env, id, token, vibe } = await publishedUnderOldSchema();
    // Drafts may hold anything; they come back as stored.
    const [draft] = await vibe.client(env).query(after.schemas.post, { drafts: true }).findMany();
    expect(draft!.cover as unknown).toBe("https://cdn.test/a.jpg");

    // Saving the document reports the old value as an issue instead of failing.
    const saved = await vibe.handle(new Request("https://site.test/_vibe/api/actions/documents.update", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ type: "post", id, data: { title: "Hi", cover: "https://cdn.test/a.jpg" } })
    }), env, ctx);
    expect(saved.status).toBe(200);
    expect((await saved.json() as { issues: Array<{ path: string[] }> }).issues.map(i => i.path[0])).toEqual(expect.arrayContaining(["cover", "subtitle"]));

    // Once fixed and republished, reads work, though older documents still lack the new required field.
    await vibe.handle(new Request("https://site.test/_vibe/api/actions/documents.update", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ type: "post", id, data: { title: "Hi", subtitle: "Now valid" }, publish: true })
    }), env, ctx);
    expect((await vibe.client(env).query(after.schemas.post).findMany()).map(p => p.subtitle)).toEqual(["Now valid"]);
  });
});
