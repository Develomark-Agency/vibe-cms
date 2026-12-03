import { beforeEach, describe, expect, test } from "bun:test";
import { findPage, pageSchema } from "../src/blocks/index.ts";
import { renderBlocks } from "../src/blocks/html.ts";
import { defineConfig } from "../src/config.ts";
import { createHandler } from "../src/handler/index.ts";
import v, { link, validate } from "../src/schema/index.ts";
import { readTextLinks, shapeMismatches } from "../src/schema/validate/index.ts";
import { createD1, createR2 } from "./helpers.ts";

// The built-in blocks' buttons stored their link as text before it was a link field (`fromText`).

describe("a link field that reads text", () => {
  const field = link({ external: true, fromText: true });

  test("stored text reads as a URL, and isn't a type mismatch", () => {
    const schema = v.object({ buttons: v.array(v.object({ href: field })) });
    expect(readTextLinks(schema, { buttons: [{ href: " /contact " }, { href: { href: "https://x.test" } }, { href: "" }] }))
      .toEqual({ buttons: [{ href: { href: "/contact" } }, { href: { href: "https://x.test" } }, {}] });
    expect(shapeMismatches(schema, { buttons: [{ href: "/contact" }] })).toEqual([]);
    expect(shapeMismatches(v.object({ href: link({ external: true }) }), { href: "/contact" })).toHaveLength(1);
  });

  test("writes take text as a URL, checked as one", () => {
    expect(validate(field, "https://example.com")).toEqual({ value: { href: "https://example.com" }, issues: [] });
    expect(validate(field, "javascript:alert(1)").issues.map(i => i.path)).toEqual([["href"]]);
    expect(validate(link({ external: true }), "https://example.com").issues).toHaveLength(1);
  });
});

const config = defineConfig({
  collections: {
    page: { title: "title", schema: pageSchema() },
    service: { title: "name", url: "/services/{slug}", schema: v.object({ name: v.text({ min: 1 }), slug: v.text({ format: "slug" }) }) }
  }
});
const { page } = config.schemas;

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
    env,
    action,
    client: () => vibe.client(env),
    async signIn() {
      const response = await vibe.handle(new Request("https://site.test/_vibe/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dev: true }) }), env, ctx as never);
      token = ((await response.json()) as any).token;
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

function button(href: unknown) {
  return { label: "Go", href, style: "primary" };
}

/** A page whose hero buttons were saved as text, before buttons were links. */
async function legacyPage(hrefs: string[], publish = true) {
  const id = await create("page", { title: "Home", path: "/", blocks: [{ type: "hero", heading: "Hi", align: "left", buttons: [] }] }, publish);
  const text = JSON.stringify(hrefs.map(button));
  // Straight into the stored copies, as content written under the old schema.
  for(const sql of [
    "UPDATE vibe_documents SET published = json_set(published, '$.blocks[0].buttons', json(?)) WHERE id = ? AND published IS NOT NULL",
    "UPDATE vibe_branches SET data = json_set(data, '$.blocks[0].buttons', json(?)) WHERE id = ?"
  ]) await t.env.DB.prepare(sql).bind(text, id).run();
  return id;
}

describe("built-in block buttons saved as text", () => {
  test("published content reads as links: paths a document lives at link to it, the rest are URLs", async () => {
    const contact = await create("page", { title: "Contact", path: "/contact", blocks: [] });
    const packing = await create("service", { name: "Packing", slug: "packing" });
    await legacyPage(["/contact", "/services/packing#pricing", "https://example.com", "/search", "javascript:alert(1)"]);

    const home = await findPage(t.client(), page, "/");
    const hero = home!.blocks[0] as Extract<NonNullable<typeof home>["blocks"][number], { type: "hero" }>;
    expect(hero.buttons.map(b => b.href)).toEqual([
      { to: { type: "page", id: contact }, href: "/contact" },
      { to: { type: "service", id: packing }, anchor: "pricing", href: "/services/packing#pricing" },
      { href: "https://example.com" },
      { href: "/search" },
      // Unsafe text never becomes an address.
      { href: null }
    ]);
    const html = renderBlocks(home!.blocks);
    expect(html).toContain("href=\"/contact\"");
    expect(html).toContain("href=\"https://example.com\"");
    expect(html).not.toContain("javascript:");
  });

  test("drafts read the same way, and the editor gets links it saves as links", async () => {
    const contact = await create("page", { title: "Contact", path: "/contact", blocks: [] });
    const id = await legacyPage(["/contact", "https://example.com"], false);

    const draft = await t.client().query(page, { drafts: true }).findById(id);
    expect((draft!.blocks[0] as any).buttons.map((b: any) => b.href.href)).toEqual(["/contact", "https://example.com"]);

    const read = (await t.action("documents.get", { type: "page", id })).body;
    expect(read.draft.blocks[0].buttons.map((b: any) => b.href)).toEqual([{ to: { type: "page", id: contact } }, { href: "https://example.com" }]);

    // Saving stores what the editor read: the button now follows the page.
    const saved = await t.action("documents.update", { type: "page", id, data: read.draft, baseUpdatedAt: read.updatedAt, baseVer: read.baseVer, publish: true });
    expect(saved.status).toBe(200);
    const row = await t.env.DB.prepare("SELECT published FROM vibe_documents WHERE id = ?").bind(id).first() as { published: string } | null;
    expect(JSON.parse(row!.published).blocks[0].buttons[0].href).toEqual({ to: { type: "page", id: contact } });

    const before = (await t.action("documents.get", { type: "page", id: contact })).body;
    const moved = await t.action("documents.update", { type: "page", id: contact, data: { ...before.draft, path: "/get-in-touch" }, baseUpdatedAt: before.updatedAt, baseVer: before.baseVer, publish: true });
    expect(moved.status).toBe(200);
    const home = await t.client().query(page).findById(id);
    expect((home!.blocks[0] as any).buttons[0].href.href).toBe("/get-in-touch");
  });

  test("new link values work as for any link field", async () => {
    const contact = await create("page", { title: "Contact", path: "/contact", blocks: [] });
    const id = await create("page", {
      title: "Home",
      path: "/",
      blocks: [{ type: "cta", heading: "Talk", buttons: [button({ to: { type: "page", id: contact } }), button({ href: "tel:+1 555 0100" })] }]
    });
    const home = await t.client().query(page).findById(id);
    expect((home!.blocks[0] as any).buttons.map((b: any) => b.href.href)).toEqual(["/contact", "tel:+15550100"]);
    const bad = await t.action("documents.create", { type: "page", data: { title: "X", path: "/x", blocks: [{ type: "cta", heading: "X", buttons: [button({ href: "javascript:x" })] }] }, publish: true });
    expect(bad.status).toBe(422);
  });
});
