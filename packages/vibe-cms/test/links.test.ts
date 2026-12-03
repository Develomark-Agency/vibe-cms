import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { pageSchema } from "../src/blocks/index.ts";
import { defineConfig, linkableTypes, serializeConfig } from "../src/config.ts";
import { createHandler } from "../src/handler/index.ts";
import { matchTemplate } from "../src/handler/engine/index.ts";
import { isExternalHref, isLinkNode, normalizeAnchor, outputHref, withAnchor } from "../src/links.ts";
import { richText, renderRichText, type RichTextOutput } from "../src/rich-text/index.ts";
import { link as linkNode } from "../src/rich-text/schema.ts";
import v, { link, toJsonSchema, validate, type InferOutput } from "../src/schema/index.ts";
import { findReferences, mapLinks } from "../src/schema/validate/index.ts";
import { createD1, createR2 } from "./helpers.ts";

// --- Schema and validation ------------------------------------------------------------

describe("the link field", () => {
  test("v.link and link() from vibe-cms/schema are the same builder", () => {
    expect(v.link).toBe(link);
    const field = link({ to: ["page", "service"], external: true, label: "Button link" });
    expect(field).toEqual({ kind: "field", type: "link", to: ["page", "service"], external: true, label: "Button link" } as never);
    expect(link()).toEqual({ kind: "field", type: "link" } as never);
  });

  test("links to a document, with an optional section", () => {
    const field = link({ to: ["page", "service"] });
    expect(validate(field, { to: { type: "service", id: "doc_1" } })).toEqual({ value: { to: { type: "service", id: "doc_1" } }, issues: [] });
    // A section is stored without its #, and dropped when empty.
    expect(validate(field, { to: { type: "page", id: "doc_1" }, anchor: "#pricing" }).value).toEqual({ to: { type: "page", id: "doc_1" }, anchor: "pricing" });
    expect(validate(field, { to: { type: "page", id: "doc_1" }, anchor: " " }).value).toEqual({ to: { type: "page", id: "doc_1" } });
    // Unknown keys go, as for objects.
    expect(validate(field, { to: { type: "page", id: "doc_1", title: "x" }, href: "/x" }).value).toEqual({ to: { type: "page", id: "doc_1" } });
  });

  test("refuses documents of other collections, bad sections and URLs where they aren't allowed", () => {
    const field = link({ to: ["page", "service"] });
    expect(validate(field, { to: { type: "post", id: "doc_1" } }).issues).toEqual([{ path: ["to"], message: "Must link to a page or a service" }]);
    expect(validate(field, { to: { type: "page", id: "" } }).issues[0]?.path).toEqual(["to"]);
    expect(validate(field, { to: { type: "page", id: "doc_1" }, anchor: "two words" }).issues).toEqual([{ path: ["anchor"], message: "Must be a section ID, like pricing: no spaces" }]);
    expect(validate(field, { href: "https://example.com" }).issues[0]?.message).toBe("Must link to a page or a service, not a URL");
    expect(validate(field, {}).issues[0]?.message).toBe("Required");
    expect(validate(field, "/about").issues[0]?.message).toBe("Must be a link to a document");
    expect(validate(v.optional(field), undefined).issues).toEqual([]);
  });

  test("external links take https, mailto, tel and site paths", () => {
    const field = link({ external: true });
    for(const href of ["https://example.com/a?b=c#d", "http://example.com", "mailto:hello@example.com", "tel:+1 555 0100", "tel:{{phone}}", "/search"]) {
      expect(validate(field, { href }).issues).toEqual([]);
    }
    for(const href of ["javascript:alert(1)", "example.com", "//evil.example", "/\\evil.example", "ftp://example.com", "https://"]) {
      expect(validate(field, { href }).issues.map(i => i.path)).toEqual([["href"]]);
    }
    // The URL is checked as it reads once variables are filled in.
    const issues = validate(field, { href: "{{site}}" }, { text: value => value.replace("{{site}}", "https://example.com") }).issues;
    expect(issues).toEqual([]);
    expect(validate(field, { href: "{{site}}" }, { text: value => value.replace("{{site}}", "nope") }).issues).toHaveLength(1);
  });

  test("describes its stored shape as JSON Schema, for agents", () => {
    const json = toJsonSchema(link({ to: ["service"], external: true }));
    expect(json.anyOf).toHaveLength(2);
    const document = (json.anyOf as Array<Record<string, any>>)[0]!;
    expect(document.properties.to.properties.type.enum).toEqual(["service"]);
    expect(document.required).toEqual(["to"]);
    expect((json.anyOf as Array<Record<string, any>>)[1]!.required).toEqual(["href"]);
    const internal = toJsonSchema(link());
    expect(internal.anyOf).toBeUndefined();
    expect(internal.required).toEqual(["to"]);
  });

  test("types: what's stored and what queries return", () => {
    const field = link({ to: ["page"], external: true });
    type Stored = v.Infer<typeof field>;
    const stored: Stored[] = [{ to: { type: "page", id: "x" }, anchor: "a" }, { href: "https://example.com" }];
    // @ts-expect-error only pages
    const wrong: Stored = { to: { type: "post", id: "x" } };
    const internal = link({ to: ["page"] });
    // @ts-expect-error no URLs without `external`
    const url: v.Infer<typeof internal> = { href: "https://example.com" };
    const output: InferOutput<typeof field> = { to: { type: "page", id: "x" }, href: null };
    expect([stored, wrong, url, output]).toHaveLength(4);
  });

  test("references and links are found for integrity checks", () => {
    const schema = v.object({ a: link(), b: v.array(link({ external: true })), body: richText() });
    const found = findReferences(schema, {
      a: { to: { type: "page", id: "p1" } },
      b: [{ href: "https://example.com" }, { to: { type: "service", id: "s1" }, anchor: "x" }],
      body: [{ kind: "p", children: [{ kind: "link", to: { type: "post", id: "r1" }, children: [] }] }]
    });
    expect(found.map(f => [f.kind, f.path.join("."), f.value])).toEqual([
      ["link", "a.to", { type: "page", id: "p1" }],
      ["link", "b.1.to", { type: "service", id: "s1" }],
      ["ref", "body.0.children.0.to", { type: "post", id: "r1" }]
    ]);
  });

  test("mapLinks visits link fields and rich text link nodes", () => {
    expect(isLinkNode(linkNode)).toBe(true);
    const schema = v.object({ a: v.optional(link({ external: true })), body: richText() });
    const seen: string[] = [];
    mapLinks(schema, {
      a: { href: "https://example.com" },
      body: [{ kind: "list", ordered: false, items: [[{ kind: "link", href: "/x", children: [] }]] }]
    }, (value, kind) => {
      seen.push(`${kind}:${String(value.href)}`);
      return value;
    });
    expect(seen).toEqual(["field:https://example.com", "node:/x"]);
  });

  test("helpers", () => {
    expect(normalizeAnchor("#pricing")).toBe("pricing");
    expect(normalizeAnchor(" # pricing ")).toBe("pricing");
    expect(normalizeAnchor("")).toBeUndefined();
    expect(withAnchor("/a", "b")).toBe("/a#b");
    expect(withAnchor("/a", undefined)).toBe("/a");
    expect(outputHref("tel:+1 (555) 010 2030")).toBe("tel:+1(555)0102030");
    expect(isExternalHref("mailto:a@b.co")).toBe(true);
    expect(matchTemplate("/services/{slug}", "/services/packing")).toEqual([["slug", "packing"]]);
    expect(matchTemplate("/{locale}/blog/{slug}", "/fr/blog/bonjour%20monde")).toEqual([["locale", "fr"], ["slug", "bonjour monde"]]);
    expect(matchTemplate("/services/{slug}", "/posts/packing")).toBeNull();
    expect(matchTemplate("/about", "/about")).toEqual([]);
  });
});

describe("config", () => {
  test("link targets are checked against the collections, and which collections have addresses is known", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const config = defineConfig({
        collections: {
          page: { schema: pageSchema() },
          service: { url: "/services/{slug}", schema: v.object({ slug: v.text() }) },
          note: { schema: v.object({ text: v.text(), link: link({ to: ["note"] }) }) }
        }
      });
      expect(linkableTypes(config)).toEqual(["page", "service"]);
      expect(serializeConfig(config).linkable).toEqual(["page", "service"]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain("\"note\" documents have no address");
    } finally {
      warn.mockRestore();
    }
    // @ts-expect-error v.link({ to: ["nope"] }) points at a content type that isn't in collections
    defineConfig({ collections: { note: { schema: v.object({ link: link({ to: ["nope"] }) }) } } });
  });
});

// --- Through the engine -----------------------------------------------------------------

const config = defineConfig({
  locales: ["en", "fr"],
  defaultLocale: "en",
  variables: { phone: v.text(), site: v.text() },
  collections: {
    page: { title: "title", schema: pageSchema() },
    service: { title: "name", url: "/services/{slug}", schema: v.object({ name: v.text({ min: 1 }), slug: v.text({ format: "slug" }) }) },
    post: {
      title: "title",
      url: (doc, { locale }) => (locale === "en" ? `/blog/${doc.slug}` : `/${locale}/blog/${doc.slug}`),
      schema: v.object({ title: v.text(), slug: v.text(), body: v.optional(richText()) })
    },
    note: { schema: v.object({ text: v.text() }) },
    settings: {
      singleton: true,
      schema: v.object({
        cta: v.optional(v.object({ label: v.text(), href: link({ to: ["page", "service"], external: true }) })),
        any: v.optional(link()),
        menu: v.optional(v.array(link({ external: true }))),
        body: v.optional(richText())
      })
    }
  }
});
const { settings, service, post } = config.schemas;

const pending: Array<Promise<unknown>> = [];
const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p.catch(() => {})), passThroughOnException() {} };

function setup() {
  const env = { DB: createD1(), MEDIA: createR2() };
  const vibe = createHandler(config, { dev: true, bindings: (e: typeof env) => ({ db: e.DB, storage: e.MEDIA }) });
  let token = "";
  async function api(path: string, init: RequestInit & { json?: unknown } = {}) {
    const headers = new Headers(init.headers);
    if(token) headers.set("authorization", `Bearer ${token}`);
    if(init.json !== undefined) headers.set("content-type", "application/json");
    const response = await vibe.handle(new Request(`https://site.test/_vibe${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body }), env, ctx as never);
    const body = await response.json() as any;
    await Promise.all(pending.splice(0));
    return { status: response.status, body };
  }
  async function action(name: string, input: unknown) {
    return api(`/api/actions/${name}`, { method: "POST", json: input });
  }
  return {
    env,
    vibe,
    api,
    action,
    client: () => vibe.client(env),
    async signIn() {
      token = (await api("/api/session", { method: "POST", json: { dev: true } })).body.token;
    }
  };
}

let t: ReturnType<typeof setup>;
beforeEach(async () => {
  t = setup();
  await t.signIn();
});

async function create(type: string, data: Record<string, unknown>, publish = true, locale?: string) {
  const created = await t.action("documents.create", { type, data, publish, ...(locale ? { locale } : {}) });
  expect(created.status).toBe(200);
  return created.body.id as string;
}

async function update(type: string, id: string, data: Record<string, unknown>, publish = true) {
  const read = (await t.action("documents.get", { type, id })).body;
  const updated = await t.action("documents.update", { type, id, data, baseUpdatedAt: read.updatedAt, baseVer: read.baseVer, publish });
  expect(updated.status).toBe(200);
}

async function saveSettings(data: Record<string, unknown>, publish = true) {
  return t.action("documents.update", { type: "settings", id: "settings", data, publish });
}

describe("writing links", () => {
  test("the linked document must exist, be of an allowed type, and have an address", async () => {
    const packing = await create("service", { name: "Packing", slug: "packing" });
    const note = await create("note", { text: "A note" });

    const missing = await saveSettings({ cta: { label: "Go", href: { to: { type: "service", id: "doc_nope" } } } });
    expect(missing.status).toBe(422);
    expect(missing.body.data.issues).toEqual([{ path: ["cta", "href", "to"], message: "The linked document does not exist" }]);

    // The stored type must be the document's.
    const mislabelled = await saveSettings({ cta: { label: "Go", href: { to: { type: "page", id: packing } } } });
    expect(mislabelled.body.data.issues[0].message).toBe("The linked document does not exist");

    // Without `to`, only collections whose documents have an address.
    const noAddress = await saveSettings({ any: { to: { type: "note", id: note } } });
    expect(noAddress.status).toBe(422);
    expect(noAddress.body.data.issues[0].message).toContain("no address");

    const ok = await saveSettings({ cta: { label: "Go", href: { to: { type: "service", id: packing }, anchor: "#pricing" } } });
    expect(ok.status).toBe(200);
    expect(ok.body.draft.cta.href).toEqual({ to: { type: "service", id: packing }, anchor: "pricing" });
  });

  test("a linked document can't be deleted while linked, from a field or from rich text", async () => {
    const packing = await create("service", { name: "Packing", slug: "packing" });
    const hello = await create("post", { title: "Hello", slug: "hello" });
    await saveSettings({
      cta: { label: "Go", href: { to: { type: "service", id: packing } } },
      body: [{ kind: "p", children: [{ kind: "link", to: { type: "post", id: hello }, children: [{ kind: "text", text: "read" }] }] }]
    });
    for(const [type, id] of [["service", packing], ["post", hello]] as const) {
      const refused = await t.action("documents.delete", { type, id });
      expect(refused.status).toBe(409);
      expect(refused.body.data.references).toEqual([{ id: "settings", type: "settings", locale: "en" }]);
    }
  });
});

describe("reading links", () => {
  test("queries return each link's address from its collection's url, and follow the document when it moves", async () => {
    const packing = await create("service", { name: "Packing", slug: "packing" });
    const about = await create("page", { title: "About", path: "/about", blocks: [] });
    const hello = await create("post", { title: "Hello", slug: "hello" });
    await saveSettings({
      cta: { label: "Get an estimate", href: { to: { type: "service", id: packing }, anchor: "pricing" } },
      any: { to: { type: "page", id: about } },
      menu: [{ to: { type: "post", id: hello } }, { href: "https://example.com" }, { href: "mailto:hi@example.com" }]
    });

    const cms = t.client();
    const live = await cms.query(settings).findFirst();
    expect(live?.cta?.href).toEqual({ to: { type: "service", id: packing }, anchor: "pricing", href: "/services/packing#pricing" });
    expect(live?.any).toEqual({ to: { type: "page", id: about }, href: "/about" });
    expect(live?.menu?.map(item => item.href)).toEqual(["/blog/hello", "https://example.com", "mailto:hi@example.com"]);

    // The service gets a new slug: the link follows it.
    await update("service", packing, { name: "Packing", slug: "packing-and-moving" });
    const moved = await cms.query(settings).findFirst();
    expect(moved?.cta?.href.href).toBe("/services/packing-and-moving#pricing");

    // A function `url` works out per locale; the French read falls back to the English documents.
    const french = await cms.query(settings).findFirst({ locale: "fr" });
    expect(french?.menu?.[0]?.href).toBe("/fr/blog/hello");
  });

  test("a link to an unpublished or deleted document has no href", async () => {
    const draftService = await create("service", { name: "Storage", slug: "storage" }, false);
    const packing = await create("service", { name: "Packing", slug: "packing" });
    await saveSettings({
      cta: { label: "Soon", href: { to: { type: "service", id: draftService } } },
      menu: [{ to: { type: "service", id: packing } }]
    });
    const cms = t.client();
    const live = await cms.query(settings).findFirst();
    expect(live?.cta?.href).toEqual({ to: { type: "service", id: draftService }, href: null });
    // Draft reads (the editor's preview) see where it will be.
    const drafts = await cms.query(settings, { drafts: true }).findFirst();
    expect(drafts?.cta?.href.href).toBe("/services/storage");

    // Unpublished: no address on the live site.
    expect((await t.action("documents.unpublish", { type: "service", id: packing })).status).toBe(200);
    expect((await cms.query(settings).findFirst())?.menu?.[0]?.href).toBeNull();
    // Deleted anyway (forced): the link stays, with no address.
    expect((await t.action("documents.delete", { type: "service", id: packing, force: true })).status).toBe(200);
    const after = await t.client().query(settings).findFirst();
    expect(after?.menu?.[0]).toEqual({ to: { type: "service", id: packing }, href: null });
  });

  test("rich text document links get their href, so renderRichText needs no linkTo", async () => {
    const hello = await create("post", { title: "Hello", slug: "hello" });
    const later = await create("post", { title: "Later", slug: "later" }, false);
    await saveSettings({
      body: [{
        kind: "p",
        children: [
          { kind: "link", to: { type: "post", id: hello }, anchor: "comments", children: [{ kind: "text", text: "Hello" }] },
          { kind: "text", text: ", " },
          { kind: "link", to: { type: "post", id: later }, children: [{ kind: "text", text: "Later" }] },
          { kind: "text", text: ", " },
          { kind: "link", href: "https://example.com", children: [{ kind: "text", text: "elsewhere" }] }
        ]
      }]
    });
    const live = await t.client().query(settings).findFirst();
    const body = live!.body as RichTextOutput;
    expect(renderRichText(body)).toBe("<p><a href=\"/blog/hello#comments\">Hello</a>, Later, <a href=\"https://example.com\" rel=\"noopener\">elsewhere</a></p>");
    // The editor's own copy keeps only what's stored.
    const stored = (await t.action("documents.get", { type: "settings", id: "settings" })).body.draft;
    expect(stored.body[0].children[0].href).toBeUndefined();
  });

  test("links inside documents expanded with `with` resolve too", async () => {
    const hello = await create("post", { title: "Hello", slug: "hello", body: [] });
    const other = await create("post", {
      title: "Other",
      slug: "other",
      body: [{ kind: "p", children: [{ kind: "link", to: { type: "post", id: hello }, children: [{ kind: "text", text: "x" }] }] }]
    });
    const read = await t.client().query(post).findById(other);
    expect((read!.body as RichTextOutput)[0]).toMatchObject({ children: [{ href: "/blog/hello" }] });
  });

  test("a URL that no longer reads as one gives no href: an unchecked draft, or a variable changed since", async () => {
    expect((await t.action("variables.set", { values: { site: "https://example.com" }, publish: true })).status).toBe(200);
    expect((await saveSettings({ menu: [{ href: "{{site}}" }] })).status).toBe(200);
    expect((await t.client().query(settings).findFirst())?.menu?.[0]).toEqual({ href: "https://example.com" });
    await t.action("variables.set", { values: { site: "javascript:alert(1)" }, publish: true });
    expect((await t.client().query(settings).findFirst())?.menu?.[0]).toEqual({ href: null });

    // Drafts may be saved invalid; a draft read still never hands out a javascript: URL.
    await saveSettings({ menu: [{ href: "javascript:alert(2)" }] }, false);
    const draft = await t.client().query(settings, { drafts: true }).findFirst();
    expect(draft?.menu?.[0]?.href ?? null).toBeNull();
  });

  test("tel: links fill in variables and lose their spaces", async () => {
    expect((await t.action("variables.set", { values: { phone: "+1 (555) 010-2030" }, publish: true })).status).toBe(200);
    const saved = await saveSettings({ menu: [{ href: "tel:{{phone}}" }] });
    expect(saved.status).toBe(200);
    const live = await t.client().query(settings).findFirst();
    expect(live?.menu?.[0]).toEqual({ href: "tel:+1(555)010-2030" });
  });
});

describe("cms.urlOf and cms.linkFor", () => {
  test("urlOf gives a document's address, or null", async () => {
    const packing = await create("service", { name: "Packing", slug: "packing" });
    const draft = await create("service", { name: "Storage", slug: "storage" }, false);
    const hello = await create("post", { title: "Hello", slug: "hello" });
    const note = await create("note", { text: "x" });
    const cms = t.client();
    expect(await cms.urlOf({ type: "service", id: packing })).toBe("/services/packing");
    expect(await cms.urlOf({ type: "post", id: hello }, { locale: "fr" })).toBe("/fr/blog/hello");
    expect(await cms.urlOf({ type: "service", id: draft })).toBeNull();
    expect(await cms.urlOf({ type: "service", id: draft }, { drafts: true })).toBe("/services/storage");
    expect(await cms.urlOf({ type: "note", id: note })).toBeNull();
    expect(await cms.urlOf({ type: "service", id: "doc_nope" })).toBeNull();
    // Batched with queries, in one round trip.
    const [url, services] = await cms.batch([cms.urlOf({ type: "service", id: packing }), cms.query(service).findMany()]);
    expect(url).toBe("/services/packing");
    expect(services).toHaveLength(1);
  });

  test("linkFor turns a path into a link to the document there", async () => {
    const packing = await create("service", { name: "Packing", slug: "packing" });
    const about = await create("page", { title: "About", path: "/about", blocks: [] });
    const hello = await create("post", { title: "Hello", slug: "hello" });
    const draft = await create("service", { name: "Storage", slug: "storage" }, false);
    const cms = t.client();
    expect(await cms.linkFor("/services/packing#pricing")).toEqual({ to: { type: "service", id: packing }, anchor: "pricing" });
    expect(await cms.linkFor("/services/packing/")).toEqual({ to: { type: "service", id: packing } });
    expect(await cms.linkFor("/about")).toEqual({ to: { type: "page", id: about } });
    // A `url` function is worked out for every document.
    expect(await cms.linkFor("/blog/hello")).toEqual({ to: { type: "post", id: hello } });
    expect(await cms.linkFor("/fr/blog/hello", { locale: "fr" })).toEqual({ to: { type: "post", id: hello } });
    // Nothing there, not a path, or with a query string: no document.
    expect(await cms.linkFor("/services/nope")).toBeNull();
    expect(await cms.linkFor("https://example.com/about")).toBeNull();
    expect(await cms.linkFor("/about?x=1")).toBeNull();
    // Unpublished documents only with drafts.
    expect(await cms.linkFor("/services/storage")).toBeNull();
    expect(await cms.linkFor("/services/storage", { drafts: true })).toEqual({ to: { type: "service", id: draft } });

    // An address typed with its characters unescaped finds the document too.
    const cafe = await create("post", { title: "Café", slug: "café" });
    expect(await cms.linkFor("/blog/café")).toEqual({ to: { type: "post", id: cafe } });
    expect(await cms.linkFor("/blog/caf%C3%A9")).toEqual({ to: { type: "post", id: cafe } });

    // What linkFor gives is what a link field stores.
    const saved = await saveSettings({ cta: { label: "Packing", href: await cms.linkFor("/services/packing#pricing") } });
    expect(saved.status).toBe(200);
  });

  test("over HTTP, linkFor takes full URLs on the site's own host", async () => {
    const packing = await create("service", { name: "Packing", slug: "packing" });
    const query = await t.api("/api/query", { method: "POST", json: { queries: [
      { type: "*", op: "linkFor", args: { path: "https://site.test/services/packing" } },
      { type: "service", op: "urlOf", args: { id: packing } }
    ] } });
    expect(query.body.results).toEqual([{ to: { type: "service", id: packing } }, "/services/packing"]);
  });
});

describe("the link picker's actions", () => {
  test("search finds documents across the collections a link may point at, with their addresses", async () => {
    await create("service", { name: "Packing", slug: "packing" });
    await create("service", { name: "Storage", slug: "storage" }, false);
    await create("post", { title: "Packing tips", slug: "packing-tips" });
    await create("note", { text: "Packing note" });

    const found = await t.action("links.search", { query: "pack" });
    expect(found.status).toBe(200);
    // Grouped by collection in the site's order; notes have no address, so they aren't offered.
    expect(found.body.results.map((r: any) => [r.type, r.title, r.url, r.status])).toEqual([
      ["service", "Packing", "/services/packing", "published"],
      ["post", "Packing tips", "/blog/packing-tips", "published"]
    ]);
    const onlyServices = await t.action("links.search", { query: "", types: ["service"] });
    expect(onlyServices.body.results.map((r: any) => [r.title, r.url, r.status]).sort()).toEqual([
      ["Packing", "/services/packing", "published"],
      ["Storage", "/services/storage", "draft"]
    ]);
  });

  test("match offers the document at a pasted address, and describe shows linked documents", async () => {
    const packing = await create("service", { name: "Packing", slug: "packing" });
    const matched = await t.action("links.match", { url: "https://site.test/services/packing#pricing" });
    expect(matched.body).toEqual({
      link: { to: { type: "service", id: packing }, anchor: "pricing" },
      document: { type: "service", id: packing, title: "Packing", url: "/services/packing", status: "published" }
    });
    expect((await t.action("links.match", { url: "https://example.com/services/packing" })).body).toEqual({ link: null, document: null });

    const described = await t.action("links.describe", { targets: [{ type: "service", id: packing }, { type: "service", id: "doc_nope" }] });
    expect(described.body.documents).toEqual([{ type: "service", id: packing, title: "Packing", url: "/services/packing", status: "published" }, null]);
  });

  test("schema.get describes link fields to agents", async () => {
    const schema = (await t.action("schema.get", { type: "settings" })).body;
    expect(schema.properties.any.required).toEqual(["to"]);
    expect(schema.properties.menu.items.anyOf).toHaveLength(2);
  });
});
