import { beforeEach, describe, expect, test } from "bun:test";
import { blocks, defineBlock, Faq, pageSchema, type BlockProps } from "../src/blocks/index.ts";
import { renderBlocks } from "../src/blocks/html.ts";
import { defineConfig, serializeConfig } from "../src/config.ts";
import { createHandler } from "../src/handler/index.ts";
import { findPage } from "../src/blocks/index.ts";
import v, { link, validate, type InferOutput } from "../src/schema/index.ts";
import { richText } from "../src/rich-text/index.ts";
import { findSections, hasSections, labelAt, resolveSections, sectionIssues } from "../src/sections.ts";
import { createD1, createR2 } from "./helpers.ts";

const Estimate = defineBlock({
  type: "estimate",
  label: "Estimate request",
  anchor: "estimate",
  fields: { heading: v.text() }
});
const Reviews = defineBlock({ type: "reviews", label: "Reviews", anchor: "reviews", fields: { heading: v.optional(v.text()) } });
const Panel = defineBlock({ type: "panel", label: "Panel", anchor: true, fields: { title: v.text(), inner: blocks([Estimate, Reviews]) } });
const Plain = defineBlock({ type: "plain", label: "Plain", fields: { text: v.text() } });
// A site that gave its blocks IDs itself, before `defineBlock({ anchor })`.
const Legacy = defineBlock({ type: "legacy", label: "Legacy", fields: { heading: v.text(), anchor: v.optional(v.text({ format: "slug" })) } });

// --- Defining blocks with IDs --------------------------------------------------------------

describe("defineBlock({ anchor })", () => {
  test("adds an optional Section ID field, a slug, carrying the default", () => {
    const field = Estimate.schema.shape.anchor;
    expect(field.type).toBe("optional");
    expect(field.inner).toMatchObject({ type: "text", format: "slug", label: "Section ID", section: "estimate", variables: false });
    expect(field.inner.description).toContain("“estimate”");
    expect(Panel.schema.shape.anchor.inner.section).toBe(true);
    expect("anchor" in Plain.schema.shape).toBe(false);
    // It survives the trip to the editor as JSON.
    const config = defineConfig({ collections: { page: { schema: pageSchema({ blocks: [Estimate] }) } } });
    expect(JSON.stringify(serializeConfig(config))).toContain("\"section\":\"estimate\"");
  });

  test("checks the default and the field name", () => {
    expect(() => defineBlock({ type: "x", label: "X", anchor: "Two Words", fields: {} })).toThrow("anchor must be true or a section ID");
    expect(() => defineBlock({ type: "x", label: "X", anchor: "ok", fields: { anchor: v.text() } })).toThrow("can't have its own field called \"anchor\"");
    // Without `anchor`, a field called anchor is the block's own.
    expect(defineBlock({ type: "x", label: "X", fields: { anchor: v.text() } }).schema.shape.anchor.type).toBe("text");
  });

  test("validates typed IDs as slugs; empty is fine", () => {
    expect(validate(Estimate.schema, { type: "estimate", heading: "Hi" }).issues).toEqual([]);
    expect(validate(Estimate.schema, { type: "estimate", heading: "Hi", anchor: "get-a-quote" }).issues).toEqual([]);
    expect(validate(Estimate.schema, { type: "estimate", heading: "Hi", anchor: "Get a quote" }).issues[0]?.path).toEqual(["anchor"]);
  });

  test("types: queries return the ID, always set when there's a default", () => {
    type E = BlockProps<typeof Estimate>;
    type P = BlockProps<typeof Panel>;
    const e: E = { type: "estimate", heading: "Hi", anchor: "estimate" };
    // @ts-expect-error a block with a default always has its ID
    const missing: E = { type: "estimate", heading: "Hi" };
    const p: P = { type: "panel", title: "T", inner: [] };
    const stored: v.Infer<typeof Estimate.schema> = { type: "estimate", heading: "Hi" };
    expect([e, missing, p, stored]).toHaveLength(4);
  });

  test("built-in blocks take an ID with no default, and render it", () => {
    expect(Faq.schema.shape.anchor.inner.section).toBe(true);
    const html = renderBlocks([
      { type: "faq", items: [{ question: "Q", answer: "A" }], anchor: "questions" },
      { type: "cta", heading: "Go", buttons: [] },
      { type: "text", body: [], anchor: "intro\"x" }
    ] as never);
    expect(html).toContain("<section class=\"vb-block vb-faq\" id=\"questions\">");
    expect(html).toContain("<section class=\"vb-block vb-cta\">");
    expect(html).toContain("id=\"intro&#34;x\"");
  });
});

// --- Finding sections ----------------------------------------------------------------------

const schema = v.object({
  title: v.text(),
  blocks: blocks([Estimate, Reviews, Panel, Plain]),
  sidebar: v.optional(blocks([Reviews]))
});

describe("sections in a document", () => {
  const doc = {
    title: "Packing",
    blocks: [
      { type: "estimate", heading: "Get an estimate" },
      { type: "plain", text: "x" },
      { type: "panel", title: "Inside", inner: [{ type: "reviews", anchor: "what-people-say" }, { type: "estimate", heading: "Another" }] },
      { type: "panel", title: "No ID" }
    ],
    sidebar: [{ type: "reviews" }]
  };

  test("are listed in page order, nested blocks after their parent, across every block list", () => {
    expect(hasSections(schema)).toBe(true);
    expect(hasSections(v.object({ blocks: blocks([Plain]) }))).toBe(false);
    expect(findSections(schema, doc).map(s => [s.id, s.typed, s.block, s.label, s.title, s.path.join(".")])).toEqual([
      ["estimate", false, "estimate", "Estimate request", "Get an estimate", "blocks.0"],
      ["what-people-say", true, "reviews", "Reviews", undefined, "blocks.2.inner.0"],
      ["estimate", false, "estimate", "Estimate request", "Another", "blocks.2.inner.1"],
      ["reviews", false, "reviews", "Reviews", undefined, "sidebar.0"]
    ]);
  });

  test("two with one ID: the later one's Section ID field gets the issue", () => {
    expect(sectionIssues(schema, doc)).toEqual([{
      path: ["blocks", 2, "inner", 1, "anchor"],
      message: "Another Estimate request block above already has the ID “estimate”, so links to #estimate would go there. Give this one its own Section ID."
    }]);
    // A typed ID clashes with another block's default too.
    const clash = { title: "x", blocks: [{ type: "panel", title: "P", anchor: "reviews" }], sidebar: [{ type: "reviews" }] };
    expect(sectionIssues(schema, clash)[0]?.path).toEqual(["sidebar", 0, "anchor"]);
    expect(sectionIssues(schema, clash)[0]?.message).toStartWith("The Panel block above");
    // Blocks with `anchor: true` and nothing typed have no ID, so never clash.
    expect(sectionIssues(schema, { title: "x", blocks: [{ type: "panel", title: "a" }, { type: "panel", title: "b" }] })).toEqual([]);
  });

  test("blocks in a field whose `when` doesn't hold aren't sections, so they never clash", () => {
    const conditional = v.object({
      title: v.text(),
      blocks: blocks([Reviews]),
      extra: v.object({ show: v.boolean(), more: v.object({ list: blocks([Reviews]) }, { when: { show: true } }) })
    });
    const value = { title: "x", blocks: [{ type: "reviews" }], extra: { show: false, more: { list: [{ type: "reviews" }] } } };
    expect(findSections(conditional, value).map(s => s.path.join("."))).toEqual(["blocks.0"]);
    expect(sectionIssues(conditional, value)).toEqual([]);
    // Once it applies, they count.
    const shown = { ...value, extra: { ...value.extra, show: true } };
    expect(sectionIssues(conditional, shown)[0]?.path).toEqual(["extra", "more", "list", 0, "anchor"]);
  });

  test("resolveSections fills each block's ID in", () => {
    const resolved = resolveSections(schema, doc);
    expect(resolved.blocks[0]).toMatchObject({ anchor: "estimate" });
    expect((resolved.blocks[2] as { inner: Array<{ anchor?: string }> }).inner.map(b => b.anchor)).toEqual(["what-people-say", "estimate"]);
    expect("anchor" in resolved.blocks[3]!).toBe(false);
    expect(resolved.sidebar?.[0]).toMatchObject({ anchor: "reviews" });
    // The original is left alone.
    expect("anchor" in doc.blocks[0]!).toBe(false);
  });

  test("labelAt names a field by its blocks' labels", () => {
    const s = v.object({ blocks: blocks([defineBlock({ type: "cta", label: "Call to action", fields: { link: link() } })]) });
    expect(labelAt(s, { blocks: [{ type: "cta", link: {} }] }, ["blocks", 0, "link"])).toBe("Blocks › Call to action › Link");
  });
});

// --- Through the engine --------------------------------------------------------------------

const config = defineConfig({
  collections: {
    page: { title: "title", schema: pageSchema({ blocks: [Estimate, Reviews, Panel, Legacy] }) },
    service: { title: "name", url: "/services/{slug}", schema: v.object({ name: v.text(), slug: v.text() }) },
    settings: {
      singleton: true,
      schema: v.object({
        cta: v.optional(link({ external: true })),
        more: v.optional(link()),
        body: v.optional(richText())
      })
    }
  }
});

const pending: Array<Promise<unknown>> = [];
const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p.catch(() => {})), passThroughOnException() {} };

function setup() {
  const env = { DB: createD1(), MEDIA: createR2() };
  const vibe = createHandler(config, { dev: true, bindings: (e: typeof env) => ({ db: e.DB, storage: e.MEDIA }) });
  let token = "";
  async function action(name: string, input: unknown) {
    const headers = new Headers({ "content-type": "application/json" });
    if(token) headers.set("authorization", `Bearer ${token}`);
    const response = await vibe.handle(new Request(`https://site.test/_vibe/api/actions/${name}`, { method: "POST", headers, body: JSON.stringify(input) }), env, ctx as never);
    const body = await response.json() as any;
    await Promise.all(pending.splice(0));
    return { status: response.status, body };
  }
  return {
    action,
    client: () => vibe.client(env),
    async signIn() {
      const response = await vibe.handle(new Request("https://site.test/_vibe/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dev: true }) }), env, ctx as never);
      token = ((await response.json()) as { token: string }).token;
    }
  };
}

let t: ReturnType<typeof setup>;
beforeEach(async () => {
  t = setup();
  await t.signIn();
});

async function create(type: string, data: Record<string, unknown>, publish = true) {
  const created = await t.action("documents.create", { type, data, publish });
  expect(created.status).toBe(200);
  return created.body.id as string;
}

async function update(type: string, id: string, data: Record<string, unknown>, publish = true) {
  const read = (await t.action("documents.get", { type, id })).body;
  return t.action("documents.update", { type, id, data, baseUpdatedAt: read.updatedAt, baseVer: read.baseVer, publish });
}

const packing = {
  title: "Packing",
  path: "/packing",
  blocks: [
    { type: "estimate", heading: "Get an estimate" },
    { type: "faq", heading: "Questions", items: [{ question: "Q", answer: "A" }], anchor: "faq" },
    { type: "panel", title: "Inside", inner: [{ type: "reviews" }] }
  ]
};

describe("queries", () => {
  test("give each block its ID as `anchor`, typed or default, nested blocks too", async () => {
    await create("page", packing);
    const cms = t.client();
    const page = await findPage(cms, config.pages!, "/packing");
    expect(page!.blocks.map(b => ("anchor" in b ? b.anchor : undefined))).toEqual(["estimate", "faq", undefined]);
    const panel = page!.blocks[2] as InferOutput<typeof Panel.schema>;
    expect(panel.inner[0]!.anchor).toBe("reviews");
    // The stored copy keeps only what was typed.
    const stored = (await t.action("documents.get", { type: "page", id: page!.id })).body.published;
    expect(stored.blocks[0].anchor).toBeUndefined();
    expect(stored.blocks[1].anchor).toBe("faq");
  });
});

describe("duplicate IDs", () => {
  test("save as a draft with the issue, and refuse to publish", async () => {
    const data = { ...packing, blocks: [...packing.blocks, { type: "estimate", heading: "Again" }] };
    const draft = await t.action("documents.create", { type: "page", data });
    expect(draft.status).toBe(200);
    expect(draft.body.issues).toContainEqual(expect.objectContaining({ path: ["blocks", 3, "anchor"] }));
    const refused = await t.action("documents.publish", { type: "page", id: draft.body.id });
    expect(refused.status).toBe(422);
    expect(refused.body.data.issues).toEqual([expect.objectContaining({ path: ["blocks", 3, "anchor"], message: expect.stringContaining("“estimate”") })]);
    // Giving the second its own ID fixes it.
    data.blocks[3] = { type: "estimate", heading: "Again", anchor: "estimate-2" } as never;
    expect((await update("page", draft.body.id, data)).status).toBe(200);
  });

  test("count nested blocks too", async () => {
    const data = { ...packing, blocks: [...packing.blocks, { type: "panel", title: "Two", inner: [{ type: "reviews" }] }] };
    const draft = await t.action("documents.create", { type: "page", data, publish: true });
    expect(draft.status).toBe(422);
    expect(draft.body.data.issues[0].path).toEqual(["blocks", 3, "inner", 0, "anchor"]);
  });
});

describe("links to sections", () => {
  test("must name one of the page's sections, live or in anyone's changes", async () => {
    const page = await create("page", packing);
    const ok = await t.action("documents.update", { type: "settings", id: "settings", data: { cta: { to: { type: "page", id: page }, anchor: "estimate" } }, publish: true });
    expect(ok.status).toBe(200);
    const bad = await t.action("documents.update", { type: "settings", id: "settings", data: { cta: { to: { type: "page", id: page }, anchor: "pricing" } }, publish: true });
    expect(bad.status).toBe(422);
    expect(bad.body.data.issues).toEqual([{ path: ["cta", "anchor"], message: "That page has no section #pricing. Its sections: #estimate, #faq, #reviews" }]);
    // A section only in unpublished changes counts: the link and the section can go live together.
    await update("page", page, { ...packing, blocks: [...packing.blocks, { type: "reviews", anchor: "pricing" }] }, false);
    expect((await t.action("documents.update", { type: "settings", id: "settings", data: { cta: { to: { type: "page", id: page }, anchor: "pricing" } } })).body.issues).toEqual([]);
  });

  test("blocks with their own `anchor` field count as sections to link to, without duplicate checks", async () => {
    const data = { ...packing, blocks: [...packing.blocks, { type: "legacy", heading: "Old", anchor: "quote" }, { type: "legacy", heading: "Again", anchor: "quote" }] };
    // Two of them with one ID was the site's own business before, and still publishes.
    const page = await create("page", data);
    const saved = await t.action("documents.update", { type: "settings", id: "settings", data: { cta: { to: { type: "page", id: page }, anchor: "quote" } }, publish: true });
    expect(saved.status).toBe(200);
    const described = await t.action("links.describe", { targets: [{ type: "page", id: page }], sections: true });
    expect(described.body.documents[0].sections.map((s: { id: string }) => s.id)).toEqual(["estimate", "faq", "reviews", "quote", "quote"]);
    // Their values come back as stored: nothing is filled in.
    const found = await findPage(t.client(), config.pages!, "/packing");
    expect(found!.blocks.slice(3).map(b => ("anchor" in b ? b.anchor : undefined))).toEqual(["quote", "quote"]);
  });

  test("documents without sections take any section ID", async () => {
    const service = await create("service", { name: "Packing", slug: "packing" });
    const saved = await t.action("documents.update", { type: "settings", id: "settings", data: { cta: { to: { type: "service", id: service }, anchor: "anything" } }, publish: true });
    expect(saved.status).toBe(200);
  });

  test("a section ID the document's links already had stays accepted after it's renamed", async () => {
    const page = await create("page", packing);
    await t.action("documents.update", { type: "settings", id: "settings", data: { cta: { to: { type: "page", id: page }, anchor: "faq" } }, publish: true });
    await update("page", page, { ...packing, blocks: packing.blocks.map(b => (b.type === "faq" ? { ...b, anchor: "questions" } : b)) });
    // Editing something else on the settings keeps the old link rather than refusing the save.
    const saved = await t.action("documents.update", { type: "settings", id: "settings", data: { cta: { to: { type: "page", id: page }, anchor: "faq" }, more: { to: { type: "page", id: page } } }, publish: true });
    expect(saved.status).toBe(200);
    // A new link to it is refused.
    const added = await t.action("documents.update", { type: "settings", id: "settings", data: { cta: { to: { type: "page", id: page }, anchor: "faq" }, more: { to: { type: "page", id: page }, anchor: "gone" } } });
    expect(added.body.issues).toEqual([expect.objectContaining({ path: ["more", "anchor"] })]);
  });

  // A paragraph whose second child is a rich text link node to `id`.
  function prose(id: string, anchor?: string) {
    return [{ kind: "p", children: [{ kind: "text", text: "See " }, { kind: "link", to: { type: "page", id }, ...(anchor ? { anchor } : {}), children: [{ kind: "text", text: "this" }] }] }];
  }

  test("rich text links are checked like link fields", async () => {
    const page = await create("page", packing);
    const save = (body: unknown, publish = true) => t.action("documents.update", { type: "settings", id: "settings", data: { body }, publish });
    expect((await save(prose(page, "estimate"))).status).toBe(200);
    expect((await save(prose(page))).status).toBe(200);
    const bad = await save(prose(page, "no-such-section"));
    expect(bad.status).toBe(422);
    expect(bad.body.data.issues).toEqual([{ path: ["body", 0, "children", 1, "anchor"], message: "That page has no section #no-such-section. Its sections: #estimate, #faq, #reviews" }]);
    // As a draft it saves with the same issue.
    expect((await save(prose(page, "no-such-section"), false)).body.issues).toEqual([expect.objectContaining({ path: ["body", 0, "children", 1, "anchor"] })]);
    // A section only in unpublished changes counts.
    await update("page", page, { ...packing, blocks: [...packing.blocks, { type: "reviews", anchor: "pricing" }] }, false);
    expect((await save(prose(page, "pricing"), false)).body.issues).toEqual([]);
  });

  test("a rich text link's section ID stays accepted after it's renamed", async () => {
    const page = await create("page", packing);
    const save = (data: Record<string, unknown>) => t.action("documents.update", { type: "settings", id: "settings", data, publish: true });
    await save({ body: prose(page, "faq") });
    await update("page", page, { ...packing, blocks: packing.blocks.map(b => (b.type === "faq" ? { ...b, anchor: "questions" } : b)) });
    // The same link survives an unrelated edit; a new one to a missing section doesn't.
    expect((await save({ body: prose(page, "faq"), more: { to: { type: "page", id: page } } })).status).toBe(200);
    const added = await save({ body: prose(page, "faq").concat(prose(page, "gone")) });
    expect(added.body.data.issues).toEqual([expect.objectContaining({ path: ["body", 1, "children", 1, "anchor"] })]);
  });

  test("publishing a page that drops a section a rich text link names warns", async () => {
    const page = await create("page", packing);
    await t.action("documents.update", { type: "settings", id: "settings", data: { body: prose(page, "faq") }, publish: true });
    const incoming = await t.action("links.incoming", { type: "page", id: page, anchored: true });
    expect(incoming.body.links).toEqual([expect.objectContaining({ path: ["body", 0, "children", 1], anchor: "faq", live: true })]);
    await update("page", page, { ...packing, blocks: packing.blocks.map(b => (b.type === "faq" ? { ...b, anchor: "questions" } : b)) }, false);
    const dry = await t.action("documents.publish", { type: "page", id: page, dryRun: true });
    expect(dry.body.warnings).toEqual([expect.stringContaining("no longer has a section #faq")]);
  });

  test("links.describe lists sections; links.incoming lists links with their sections", async () => {
    const page = await create("page", packing);
    const described = await t.action("links.describe", { targets: [{ type: "page", id: page }], sections: true });
    expect(described.body.documents[0].sections).toEqual([
      { id: "estimate", block: "estimate", label: "Estimate request", title: "Get an estimate", default: true, live: true },
      { id: "faq", block: "faq", label: "FAQ", title: "Questions", default: false, live: true },
      { id: "reviews", block: "reviews", label: "Reviews", default: true, live: true }
    ]);
    // Without `sections`, none are listed.
    expect((await t.action("links.describe", { targets: [{ type: "page", id: page }] })).body.documents[0].sections).toBeUndefined();
    await t.action("documents.update", { type: "settings", id: "settings", data: { cta: { to: { type: "page", id: page }, anchor: "faq" }, more: { to: { type: "page", id: page } } }, publish: true });
    const incoming = await t.action("links.incoming", { type: "page", id: page });
    expect(incoming.body.links).toEqual([
      expect.objectContaining({ from: expect.objectContaining({ type: "settings", id: "settings" }), path: ["cta"], field: "Cta", anchor: "faq", live: true }),
      expect.objectContaining({ path: ["more"], field: "More", live: true })
    ]);
  });

  test("publishing a page that drops a linked section warns, naming the links", async () => {
    const page = await create("page", packing);
    await t.action("documents.update", { type: "settings", id: "settings", data: { cta: { to: { type: "page", id: page }, anchor: "faq" } }, publish: true });
    const renamed = { ...packing, blocks: packing.blocks.map(b => (b.type === "faq" ? { ...b, anchor: "questions" } : b)) };
    await update("page", page, renamed, false);
    const dry = await t.action("documents.publish", { type: "page", id: page, dryRun: true });
    expect(dry.body.warnings).toEqual([expect.stringContaining("no longer has a section #faq")]);
    const published = await t.action("documents.publish", { type: "page", id: page });
    expect(published.status).toBe(200);
    expect(published.body.warnings).toHaveLength(1);
    expect(published.body.warnings[0]).toContain("Settings (Cta)");
    // Publishing again warns no more: the section was already gone.
    await update("page", page, { ...renamed, title: "Packing services" }, false);
    expect((await t.action("documents.publish", { type: "page", id: page })).body.warnings).toBeUndefined();
  });
});
