import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { defineBlock, pageSchema } from "../src/blocks/index.ts";
import { defineConfig } from "../src/config.ts";
import { createCode } from "../src/handler/auth.ts";
import { createHandler } from "../src/handler/index.ts";
import { Engine } from "../src/handler/engine/index.ts";
import { branchCopy, LinkIndex, linksIn, LIVE_COPY } from "../src/handler/link-index.ts";
import { richText } from "../src/rich-text/index.ts";
import { image } from "../src/media/index.ts";
import v, { link } from "../src/schema/index.ts";
import { createD1, createR2, png } from "./helpers.ts";

const Section = defineBlock({ type: "section", label: "Section", anchor: true, fields: { heading: v.text() } });

const config = defineConfig({
  locales: ["en", "fr"],
  collections: {
    page: { title: "title", schema: pageSchema({ blocks: [Section] }) },
    author: { title: "name", schema: v.object({ name: v.text() }) },
    tag: { title: "name", schema: v.object({ name: v.text() }) },
    post: {
      title: "title",
      url: "/posts/{slug}",
      schema: v.object({
        title: v.text(),
        slug: v.text(),
        author: v.optional(v.ref("author")),
        tags: v.optional(v.array(v.ref("tag"), { exclusive: true })),
        cta: v.optional(link()),
        body: v.optional(richText()),
        cover: v.optional(image())
      })
    },
    settings: { singleton: true, schema: v.object({ cta: v.optional(link()) }) }
  }
});

const pending: Array<Promise<unknown>> = [];
const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p.catch(() => {})), passThroughOnException() {} };

function setup(env = { DB: createD1(), MEDIA: createR2() }, site: typeof config = config) {
  const vibe = createHandler(site, { dev: true, bindings: (e: typeof env) => ({ db: e.DB, storage: e.MEDIA }) });
  let token = "";
  async function request(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if(token) headers.set("authorization", `Bearer ${token}`);
    const response = await vibe.handle(new Request(`https://site.test/_vibe${path}`, { ...init, headers }), env, ctx as never);
    const body = await response.json() as any;
    await Promise.all(pending.splice(0));
    return { status: response.status, body };
  }
  async function action(name: string, input: unknown = {}) {
    return request(`/api/actions/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  }
  async function session(body: unknown) {
    const response = await vibe.handle(new Request("https://site.test/_vibe/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), env, ctx as never);
    await Promise.all(pending.splice(0));
    return ((await response.json()) as { token: string }).token;
  }
  return {
    env,
    vibe,
    action,
    request,
    sqlite: env.DB.sqlite,
    tokens: {} as Record<string, string>,
    async signIn() {
      this.tokens.dev = await session({ dev: true });
      this.tokens.ann = await session({ code: await createCode(env.DB, { sub: "ann", name: "Ann", email: "ann@example.com", roles: ["owner"] }) });
      token = this.tokens.dev;
    },
    as(who: string) {
      token = this.tokens[who]!;
    },
    async scheduled(time: number) {
      await vibe.scheduled({ scheduledTime: time, cron: "* * * * *" } as never, env, ctx as never);
      await Promise.all(pending.splice(0));
    }
  };
}

type Setup = ReturnType<typeof setup>;
let t: Setup;

beforeEach(async () => {
  t = setup();
  await t.signIn();
});

afterEach(() => {
  pending.splice(0);
});

/** The index as it is, and as rebuilt from scratch from every stored copy: each row as one string, sorted. */
function rebuilt(s: Setup) {
  const docs = s.sqlite.query("SELECT id, locale, type, published FROM vibe_documents").all() as Array<{ id: string, locale: string, type: string, published: string | null }>;
  const branches = s.sqlite.query("SELECT b.id, b.locale, b.owner, d.type, b.data FROM vibe_branches b JOIN vibe_documents d ON d.id = b.id AND d.locale = b.locale").all() as Array<{ id: string, locale: string, owner: string, type: string, data: string }>;
  const copies = [
    ...docs.map(d => ({ id: d.id, locale: d.locale, copy: LIVE_COPY, type: d.type, json: d.published })),
    ...branches.map(b => ({ id: b.id, locale: b.locale, copy: branchCopy(b.owner), type: b.type, json: b.data }))
  ];
  const expected = copies.flatMap(c => linksIn(config, c.type, c.json).map(l => JSON.stringify([c.id, c.locale, c.copy, c.type, l.path, l.kind, l.to_type, l.to_id, l.anchor]))).sort();
  const actual = (s.sqlite.query("SELECT from_id, from_locale, copy, from_type, path, kind, to_type, to_id, anchor FROM vibe_links").values() as unknown[][]).map(row => JSON.stringify(row)).sort();
  return { expected, actual };
}

/** Every write so far kept the index exactly as a rebuild would make it, in its own batch: no copy is left marked. */
function expectNoDrift(s: Setup = t) {
  const { expected, actual } = rebuilt(s);
  expect(actual).toEqual(expected);
  expect(s.sqlite.query("SELECT id, locale, copy FROM vibe_link_stale").all()).toEqual([]);
}

function rows(id: string) {
  return s(t).query("SELECT from_locale, copy, path, kind, to_type, to_id, anchor FROM vibe_links WHERE from_id = ? ORDER BY from_locale, copy, path").all(id);
}

function s(setup: Setup) {
  return setup.sqlite;
}

function page(anchor = "faq", extra: Record<string, unknown> = {}) {
  return { title: "Packing", path: "/packing", blocks: [{ type: "section", heading: "Questions", anchor }], ...extra };
}

async function create(type: string, data: Record<string, unknown>, options: { publish?: boolean, locale?: string, id?: string } = {}) {
  const created = await t.action("documents.create", { type, data, publish: options.publish ?? true, ...(options.locale ? { locale: options.locale } : {}), ...(options.id ? { id: options.id } : {}) });
  expect(created.status).toBe(200);
  return created.body.id as string;
}

async function update(type: string, id: string, data: Record<string, unknown>, options: { publish?: boolean, locale?: string } = {}) {
  const locale = options.locale ? { locale: options.locale } : {};
  const read = (await t.action("documents.get", { type, id, ...locale })).body;
  const saved = await t.action("documents.update", { type, id, data, baseUpdatedAt: read.updatedAt, baseVer: read.baseVer, publish: options.publish ?? false, ...locale });
  expect(saved.status).toBe(200);
  return saved.body;
}

function linkTo(id: string, anchor?: string) {
  return { to: { type: "page", id }, ...(anchor ? { anchor } : {}) };
}

describe("rows", () => {
  test("refs, link fields, rich text links with their sections, and files, per copy", async () => {
    const form = new FormData();
    form.set("file", new File([png(10, 10)], "a.png", { type: "image/png" }));
    const asset = (await t.request("/api/assets", { method: "POST", body: form })).body;
    const target = await create("page", page());
    const author = await create("author", { name: "Ada" });
    const tag = await create("tag", { name: "News" });
    const body = [{ kind: "p", children: [{ kind: "text", text: "See " }, { kind: "link", to: { type: "page", id: target }, anchor: "faq", children: [{ kind: "text", text: "the FAQ" }] }] }];
    const post = await create("post", { title: "One", slug: "one", author, tags: [tag], cta: linkTo(target), body, cover: { asset: asset.id, alt: "" } });
    expect(rows(post)).toEqual([
      { from_locale: "en", copy: "live", path: "[\"author\"]", kind: "ref", to_type: "author", to_id: author, anchor: null },
      { from_locale: "en", copy: "live", path: "[\"body\",0,\"children\",1]", kind: "richtext", to_type: "page", to_id: target, anchor: "faq" },
      { from_locale: "en", copy: "live", path: "[\"cover\"]", kind: "asset", to_type: null, to_id: asset.id, anchor: null },
      { from_locale: "en", copy: "live", path: "[\"cta\"]", kind: "link", to_type: "page", to_id: target, anchor: null },
      { from_locale: "en", copy: "live", path: "[\"tags\",0]", kind: "ref", to_type: "tag", to_id: tag, anchor: null }
    ]);
    // A draft change adds the editor's branch, with its own rows.
    await update("post", post, { title: "One", slug: "one", cta: linkTo(target, "faq") });
    expect(rows(post).filter((row: any) => row.copy === "branch:dev")).toEqual([
      { from_locale: "en", copy: "branch:dev", path: "[\"cta\"]", kind: "link", to_type: "page", to_id: target, anchor: "faq" }
    ]);
    expectNoDrift();
    // Rich text links show up in incoming links, with their section.
    const incoming = await t.action("links.incoming", { type: "page", id: target });
    expect(incoming.body.links.map((l: any) => [l.path.join("."), l.anchor ?? null, l.live])).toEqual([
      ["body.0.children.1", "faq", true],
      ["cta", null, true],
      ["cta", "faq", false]
    ]);
    expect(incoming.body.more).toBe(false);
    // The file can't be deleted while the post uses it, and lists the post as its use.
    expect((await t.action("assets.get", { id: asset.id })).body.usage).toEqual([{ id: post, type: "post", locale: "en" }]);
  });

  test("every kind of write keeps the index current in its own batch", async () => {
    const target = await create("page", page());
    expectNoDrift();
    const post = await create("post", { title: "One", slug: "one", cta: linkTo(target, "faq") });
    expectNoDrift();
    // Drafts, from two people.
    await update("post", post, { title: "One", slug: "one" });
    t.as("ann");
    await update("post", post, { title: "One", slug: "one", cta: linkTo(target) });
    t.as("dev");
    expect(new Set(rows(post).map((row: any) => row.copy))).toEqual(new Set(["live", "branch:ann"]));
    expectNoDrift();
    // Publishing only Ann's: the live copy changes, her branch goes, the other stays.
    expect((await t.action("documents.publish", { type: "post", id: post, branches: ["ann"] })).status).toBe(200);
    expectNoDrift();
    // Discarding.
    expect((await t.action("documents.discardChanges", { type: "post", id: post })).status).toBe(200);
    expectNoDrift();
    // Unpublishing keeps the live copy as a branch.
    expect((await t.action("documents.unpublish", { type: "post", id: post })).status).toBe(200);
    expect(rows(post).map((row: any) => row.copy)).toEqual(["branch:dev"]);
    expectNoDrift();
    await t.action("documents.publish", { type: "post", id: post });
    expectNoDrift();
    // A translation, then deleting only it.
    await create("post", { title: "Un", slug: "un", cta: linkTo(target) }, { locale: "fr", id: post });
    expectNoDrift();
    expect((await t.action("documents.delete", { type: "post", id: post, locale: "fr" })).status).toBe(200);
    expect(rows(post).every((row: any) => row.from_locale === "en")).toBe(true);
    expectNoDrift();
    // Trash and restore.
    const deleted = await t.action("documents.delete", { type: "post", id: post });
    expect(deleted.status).toBe(200);
    expect(rows(post)).toEqual([]);
    expectNoDrift();
    expect((await t.action("trash.restore", { id: deleted.body.trash })).status).toBe(200);
    expect(rows(post).length).toBeGreaterThan(0);
    expectNoDrift();
    // Purging trash touches no copies.
    const again = await t.action("documents.delete", { type: "post", id: post });
    expect((await t.action("trash.purge", { id: again.body.trash })).status).toBe(200);
    expectNoDrift();
  });

  test("scheduled publishing and unpublishing keep it current", async () => {
    const target = await create("page", page());
    const post = await create("post", { title: "One", slug: "one" });
    await update("post", post, { title: "One", slug: "one", cta: linkTo(target, "faq") });
    const runAt = new Date(Date.now() + 60_000).toISOString();
    expect((await t.action("documents.schedule", { type: "post", id: post, action: "publish", runAt })).status).toBe(200);
    await t.scheduled(Date.now() + 120_000);
    expect(rows(post).filter((row: any) => row.copy === "live")).toHaveLength(1);
    expectNoDrift();
    expect((await t.action("documents.schedule", { type: "post", id: post, action: "unpublish", runAt })).status).toBe(200);
    await t.scheduled(Date.now() + 120_000);
    expect(rows(post).filter((row: any) => row.copy === "live")).toEqual([]);
    expectNoDrift();
  });
});

describe("lookups", () => {
  test("delete is refused while something references or links to the document", async () => {
    const author = await create("author", { name: "Ada" });
    const post = await create("post", { title: "One", slug: "one", author });
    const refused = await t.action("documents.delete", { type: "author", id: author });
    expect(refused.status).toBe(409);
    expect(refused.body.data.references).toEqual([{ id: post, type: "post", locale: "en" }]);
    expect((await t.action("documents.references", { type: "author", id: author })).body.references).toEqual([{ id: post, type: "post", locale: "en" }]);
    // Only in someone's unpublished changes counts too.
    await update("post", post, { title: "One", slug: "one" }, { publish: true });
    expect((await t.action("documents.delete", { type: "author", id: author })).status).toBe(200);
    const other = await create("author", { name: "Grace" });
    await update("post", post, { title: "One", slug: "one", author: other });
    expect((await t.action("documents.delete", { type: "author", id: other })).status).toBe(409);
    // Unless forced.
    expect((await t.action("documents.delete", { type: "author", id: other, force: true })).status).toBe(200);
  });

  test("finds every one of more than 200 linking documents", async () => {
    const target = await create("page", page());
    const ids: string[] = [];
    for(let i = 0; i < 230; i++) ids.push(await create("post", { title: `Post ${i}`, slug: `post-${i}`, cta: linkTo(target, "faq") }));
    const incoming = await t.action("links.incoming", { type: "page", id: target });
    expect(incoming.body.links).toHaveLength(230);
    expect(new Set(incoming.body.links.map((l: any) => l.from.id))).toEqual(new Set(ids));
    const limited = await t.action("links.incoming", { type: "page", id: target, limit: 10 });
    expect(limited.body.links).toHaveLength(10);
    expect(limited.body.more).toBe(true);
    // Renaming the section warns about all of them.
    await update("page", target, page("questions"));
    const published = await t.action("documents.publish", { type: "page", id: target });
    expect(published.body.warnings).toEqual([expect.stringContaining("230 links to it go")]);
    expect((await t.action("documents.delete", { type: "page", id: target })).status).toBe(409);
    expectNoDrift();
  });

  test("links are read per language: renaming a section on the English page doesn't warn about French links", async () => {
    const target = await create("page", page());
    await create("page", page(), { locale: "fr", id: target });
    const english = await create("post", { title: "One", slug: "one", cta: linkTo(target, "faq") });
    const french = await create("post", { title: "Un", slug: "un", cta: linkTo(target, "faq") }, { locale: "fr" });
    await t.action("documents.update", { type: "settings", id: "settings", data: { cta: linkTo(target, "faq") }, publish: true });
    async function from(locale: string) {
      return (await t.action("links.incoming", { type: "page", id: target, locale })).body.links.map((l: any) => l.from.id).sort();
    }
    expect(await from("en")).toEqual([english, "settings"].sort());
    // The English post and the settings have no French translation, so French visitors read them too.
    expect(await from("fr")).toEqual([english, french, "settings"].sort());
    // Once they have one, French visitors read that instead.
    await t.action("documents.update", { type: "settings", id: "settings", locale: "fr", data: {}, publish: true });
    await create("post", { title: "One (fr)", slug: "one" }, { locale: "fr", id: english });
    expect(await from("fr")).toEqual([french]);
    await update("page", target, page("questions"));
    const published = await t.action("documents.publish", { type: "page", id: target });
    expect(published.body.warnings).toEqual([expect.stringContaining("2 links to it go")]);
    expect(published.body.warnings[0]).not.toContain("Un");
    expectNoDrift();
  });

  test("links in another language count for the default-language page where it has no translation there", async () => {
    const target = await create("page", page());
    const french = await create("post", { title: "Un", slug: "un", cta: linkTo(target, "faq") }, { locale: "fr" });
    // French visitors read the English page, so the French link breaks when its section is renamed.
    expect((await t.action("links.incoming", { type: "page", id: target })).body.links.map((l: any) => l.from.id)).toEqual([french]);
    await update("page", target, page("questions"));
    const published = await t.action("documents.publish", { type: "page", id: target });
    expect(published.body.warnings).toEqual([expect.stringContaining("Un (Cta)")]);
    const ready = spyOn(LinkIndex.prototype, "ready").mockResolvedValue(false);
    try {
      expect((await t.action("links.incoming", { type: "page", id: target, anchored: true })).body.links.map((l: any) => l.from.id)).toEqual([french]);
    } finally {
      ready.mockRestore();
    }
  });

  test("anchored lists only links to a section", async () => {
    const target = await create("page", page());
    await create("post", { title: "One", slug: "one", cta: linkTo(target, "faq") });
    await create("post", { title: "Two", slug: "two", cta: linkTo(target) });
    expect((await t.action("links.incoming", { type: "page", id: target })).body.links).toHaveLength(2);
    expect((await t.action("links.incoming", { type: "page", id: target, anchored: true })).body.links.map((l: any) => l.anchor)).toEqual(["faq"]);
  });

  test("exclusive lists find who has an item through the index", async () => {
    const tag = await create("tag", { name: "News" });
    const first = await create("post", { title: "One", slug: "one", tags: [tag] });
    const second = await create("post", { title: "Two", slug: "two" });
    const choices = await t.action("documents.choices", { type: "post", field: "tags", id: second });
    expect(choices.body.results).toEqual([expect.objectContaining({ id: tag, owner: { id: first, title: "One" } })]);
    const taken = await t.action("documents.update", { type: "post", id: second, data: { title: "Two", slug: "two", tags: [tag] }, publish: true });
    expect(taken.status).toBe(422);
  });

  test("the scans give the same answers while the index is being built", async () => {
    const target = await create("page", page());
    const author = await create("author", { name: "Ada" });
    const tag = await create("tag", { name: "News" });
    const post = await create("post", { title: "One", slug: "one", author, tags: [tag], cta: linkTo(target, "faq") });
    await create("post", { title: "Un", slug: "un", cta: linkTo(target, "faq") }, { locale: "fr" });
    await update("post", post, { title: "One", slug: "one", author, tags: [tag], cta: linkTo(target) });
    async function answers() {
      return {
        incoming: (await t.action("links.incoming", { type: "page", id: target })).body,
        anchored: (await t.action("links.incoming", { type: "page", id: target, locale: "fr", anchored: true })).body,
        references: (await t.action("documents.references", { type: "author", id: author })).body,
        choices: (await t.action("documents.choices", { type: "post", field: "tags" })).body
      };
    }
    const indexed = await answers();
    // The page has no French translation, so the French post's link reads the English page.
    expect(indexed.incoming.links).toHaveLength(3);
    const ready = spyOn(LinkIndex.prototype, "ready").mockResolvedValue(false);
    try {
      expect(await answers()).toEqual(indexed);
    } finally {
      ready.mockRestore();
    }
  });
});

describe("backfill", () => {
  /** A database whose content was written before the index existed: no rows, no marks, not built for this schema. */
  function forget(s: Setup) {
    s.sqlite.run("DELETE FROM vibe_links");
    s.sqlite.run("DELETE FROM vibe_link_stale");
    s.sqlite.run("DELETE FROM vibe_meta WHERE key = 'link_index'");
  }

  test("an existing site's index builds itself, and lookups are right before it's done", async () => {
    const target = await create("page", page());
    const author = await create("author", { name: "Ada" });
    for(let i = 0; i < 80; i++) await create("post", { title: `Post ${i}`, slug: `post-${i}`, author, cta: linkTo(target, "faq") });
    await update("post", (s(t).query("SELECT id FROM vibe_documents WHERE type = 'post' LIMIT 1").get() as { id: string }).id, { title: "Changed", slug: "changed" });
    forget(t);
    // A new isolate on the same database, whose requests don't get to build it in the background.
    const next = setup(t.env);
    const drain = spyOn(LinkIndex.prototype, "drain").mockImplementation(() => {});
    try {
      await next.signIn();
      // The first lookup marks every copy (82 live copies and a branch) and refreshes two rounds of them: not done.
      const incoming = await next.action("links.incoming", { type: "page", id: target });
      expect(incoming.body.links).toHaveLength(80);
      expect(s(next).query("SELECT count(*) AS n FROM vibe_link_stale").get()).toEqual({ n: 83 - 60 });
      expect((await next.action("documents.delete", { type: "author", id: author })).status).toBe(409);
    } finally {
      drain.mockRestore();
    }
    // The cron, or the requests' background work, finishes it.
    await next.scheduled(Date.now());
    expectNoDrift(next);
    expect((await next.action("links.incoming", { type: "page", id: target })).body.links).toHaveLength(80);
  });

  test("changing the schema rebuilds it", async () => {
    const target = await create("page", page());
    await create("post", { title: "One", slug: "one", cta: linkTo(target) });
    s(t).run("UPDATE vibe_meta SET value = 'old' WHERE key = 'link_index'");
    s(t).run("DELETE FROM vibe_links");
    const next = setup(t.env);
    await next.signIn();
    expect((await next.action("links.incoming", { type: "page", id: target })).body.links).toHaveLength(1);
    await next.scheduled(Date.now());
    expectNoDrift(next);
  });

  test("a write that skips the index is caught by its triggers and refreshed", async () => {
    const target = await create("page", page());
    const post = await create("post", { title: "One", slug: "one" });
    s(t).query("UPDATE vibe_documents SET published = ? WHERE id = ?").run(JSON.stringify({ title: "One", slug: "one", cta: linkTo(target) }), post);
    expect(s(t).query("SELECT copy FROM vibe_link_stale").all()).toEqual([{ copy: "live" }]);
    expect((await t.action("links.incoming", { type: "page", id: target })).body.links).toHaveLength(1);
    expectNoDrift();
  });

  test("a document deleted while it's being published gets no rows back", async () => {
    const author = await create("author", { name: "Ada" });
    const post = await create("post", { title: "One", slug: "one" });
    await update("post", post, { title: "One", slug: "one", author });
    const appendVersion = (Engine.prototype as any).appendVersion;
    const spy = spyOn(Engine.prototype as any, "appendVersion").mockImplementation(async function(this: unknown, ...args: unknown[]) {
      const ver = await appendVersion.apply(this, args);
      // Someone else deletes it between publishing's reads and its batch.
      s(t).query("DELETE FROM vibe_branches WHERE id = ?").run(post);
      s(t).query("DELETE FROM vibe_documents WHERE id = ?").run(post);
      return ver;
    });
    try {
      await t.action("documents.publish", { type: "post", id: post });
    } finally {
      spy.mockRestore();
    }
    expect((await t.action("documents.delete", { type: "author", id: author })).status).toBe(200);
    expectNoDrift();
  });

  test("while two deployments with different schemas run, the older one's writes stay marked for the newer schema", async () => {
    function withEditor(editor: unknown) {
      return defineConfig({
        locales: ["en"],
        collections: {
          author: { title: "name", schema: v.object({ name: v.text() }) },
          post: { title: "title", schema: v.object({ title: v.text(), editor: v.optional(editor as ReturnType<typeof v.text>) }) }
        }
      }) as unknown as typeof config;
    }
    const env = { DB: createD1(), MEDIA: createR2() };
    // The old deployment stores editors as text; the new one makes them references.
    const old = setup(env, withEditor(v.text()));
    await old.signIn();
    const author = (await old.action("documents.create", { type: "author", data: { name: "Ada" }, publish: true })).body.id as string;
    const next = setup(env, withEditor(v.ref("author")));
    await next.signIn();
    expect((await next.action("documents.references", { type: "author", id: author })).body.references).toEqual([]);
    // Still serving some requests, the old deployment saves an editor it doesn't know is a reference.
    const post = (await old.action("documents.create", { type: "post", data: { title: "One", editor: author }, publish: true })).body.id as string;
    expect((await next.action("documents.delete", { type: "author", id: author })).status).toBe(409);
    expect((await next.action("documents.references", { type: "author", id: author })).body.references).toEqual([{ id: post, type: "post", locale: "en" }]);
  });

  test("restoring a backup rebuilds the index from the restored content", async () => {
    const target = await create("page", page());
    const linked = await create("post", { title: "One", slug: "one", cta: linkTo(target) });
    const manifest = (await t.action("backups.manifest")).body;
    const tables: Record<string, unknown[]> = {};
    for(const table of ["documents", "branches", "versions"]) tables[table] = (await t.action("backups.export", { table, limit: 500 })).body.rows;
    // Since the backup: the link is gone and another post links instead.
    await update("post", linked, { title: "One", slug: "one" }, { publish: true });
    const later = await create("post", { title: "Two", slug: "two", cta: linkTo(target) });
    const { restoreId } = (await t.action("backups.restoreBegin", { manifest })).body;
    for(const [table, rows] of Object.entries(tables)) await t.action("backups.restoreRows", { restoreId, table, rows });
    expect((await t.action("backups.restoreCommit", { restoreId, expected: { documents: tables.documents!.length } })).status).toBe(200);
    expect((await t.action("links.incoming", { type: "page", id: target })).body.links.map((l: any) => l.from.id)).toEqual([linked]);
    expect(rebuilt(t).actual.some(row => row.includes(later))).toBe(false);
    expectNoDrift();
  });
});

describe("drift", () => {
  test("a random run of writes leaves the index exactly as a rebuild would", async () => {
    let seed = 7;
    function random(n: number) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    }
    const targets = [await create("page", page()), await create("page", page("intro", { path: "/two" }))];
    const authors = [await create("author", { name: "Ada" }), await create("author", { name: "Grace" })];
    const posts = [] as string[];
    const trashed = [] as string[];
    for(let step = 0; step < 120; step++) {
      t.as(random(2) ? "ann" : "dev");
      const locale = random(3) === 0 ? "fr" : "en";
      function data() {
        return {
          title: `T${step}`,
          slug: `t-${step}`,
          ...random(2) ? { author: authors[random(2)] } : {},
          ...random(2) ? { cta: linkTo(targets[random(2)]!, random(2) ? undefined : random(2) ? "faq" : "intro") } : {},
          ...random(2) ? { body: [{ kind: "p", children: [{ kind: "link", to: { type: "page", id: targets[random(2)] }, children: [{ kind: "text", text: "x" }] }] }] } : {}
        };
      }
      const post = posts[random(Math.max(posts.length, 1))];
      const op = posts.length < 3 ? 0 : random(9);
      if(op === 0) {
        const created = await t.action("documents.create", { type: "post", data: data(), publish: random(2) === 0 });
        if(created.status === 200) posts.push(created.body.id);
      } else if(op === 1 || op === 2) {
        const read = await t.action("documents.get", { type: "post", id: post, locale });
        await t.action("documents.update", { type: "post", id: post, locale, data: data(), ...(read.status === 200 ? { baseUpdatedAt: read.body.updatedAt } : {}), publish: op === 2 });
      } else if(op === 3) {
        await t.action("documents.publish", { type: "post", id: post, locale });
      } else if(op === 4) {
        await t.action("documents.unpublish", { type: "post", id: post, locale });
      } else if(op === 5) {
        await t.action("documents.discardChanges", { type: "post", id: post, locale });
      } else if(op === 6) {
        const deleted = await t.action("documents.delete", { type: "post", id: post, force: true, ...(locale === "fr" ? { locale } : {}) });
        if(deleted.status === 200) {
          trashed.push(deleted.body.trash);
          if(locale === "en") posts.splice(posts.indexOf(post!), 1);
        }
      } else if(op === 7 && trashed.length) {
        const restored = await t.action("trash.restore", { id: trashed.pop() });
        if(restored.status === 200) posts.push(restored.body.itemId);
      } else if(op === 8) {
        await t.action("documents.schedule", { type: "post", id: post, locale, action: random(2) ? "publish" : "unpublish", runAt: new Date(Date.now() + 1000).toISOString() });
        if(random(2)) await t.scheduled(Date.now() + 5000);
      }
      if(step % 10 === 9) expectNoDrift();
    }
    expectNoDrift();
  });
});
