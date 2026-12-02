import { beforeEach, describe, expect, test } from "bun:test";
import { createHandler } from "../src/handler/index.ts";
import { isPositionKey, positionBetween, positionsAfter } from "../src/handler/position.ts";
import { defineConfig } from "../src/index.ts";
import { asc, desc } from "../src/query/index.ts";
import v from "../src/schema/index.ts";
import { createD1, createR2 } from "./helpers.ts";

const config = defineConfig({
  locales: ["en", "fr"],
  collections: {
    category: { ordered: true, schema: v.object({ name: v.text({ min: 1 }) }) },
    post: { schema: v.object({ title: v.text({ min: 1 }) }) }
  }
});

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
  function action(name: string, input: unknown) {
    return api(`/api/actions/${name}`, { method: "POST", json: input });
  }
  return {
    env,
    api,
    action,
    client: () => vibe.client(env as never),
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

async function create(name: string, publish = true): Promise<string> {
  const created = await t.action("documents.create", { type: "category", data: { name }, publish });
  expect(created.status).toBe(200);
  return created.body.id as string;
}

async function names(options: Parameters<ReturnType<ReturnType<typeof setup>["client"]>["query"]>[1] = {}) {
  const docs = await t.client().query(config.schemas.category, options).findMany();
  return docs.map(doc => doc.name);
}

describe("position keys", () => {
  test("append in order and stay short", () => {
    const keys = positionsAfter(null, 500);
    expect([...keys].sort()).toEqual(keys);
    expect(new Set(keys).size).toBe(500);
    expect(keys.every(isPositionKey)).toBe(true);
    expect(Math.max(...keys.map(k => k.length))).toBeLessThanOrEqual(10);
  });

  test("fit between any two, at the start and the end", () => {
    const [a, b] = positionsAfter(null, 2) as [string, string];
    const mid = positionBetween(a, b);
    expect(a < mid && mid < b).toBe(true);
    const first = positionBetween(null, a);
    expect(first < a && isPositionKey(first)).toBe(true);
    expect(positionBetween(b, null) > b).toBe(true);
    expect(() => positionBetween(b, a)).toThrow();
    expect(() => positionBetween(a, a)).toThrow();
  });

  test("many moves between the same two keep finding room", () => {
    let [low, high] = positionsAfter(null, 2) as [string, string];
    for(let i = 0; i < 200; i++) {
      // Alternate sides, the worst case for narrowing.
      const mid = positionBetween(low, high);
      expect(low < mid && mid < high && isPositionKey(mid)).toBe(true);
      if(i % 2) low = mid;
      else high = mid;
    }
    let start = positionsAfter(null, 1)[0]!;
    for(let i = 0; i < 200; i++) {
      const next = positionBetween(null, start);
      expect(next < start && isPositionKey(next)).toBe(true);
      start = next;
    }
  });
});

describe("ordered collections", () => {
  test("new documents go to the end, and that's the default order", async () => {
    await create("A");
    await create("B");
    await create("C");
    expect(await names()).toEqual(["A", "B", "C"]);
    // Updating doesn't move it, though it changes updatedAt.
    const listed = (await t.action("documents.list", { type: "category" })).body.docs;
    expect(listed.map((d: any) => d.name)).toEqual(["A", "B", "C"]);
  });

  test("moves before and after, writing one document", async () => {
    const a = await create("A");
    const b = await create("B");
    const c = await create("C");
    const before = t.env.DB.sqlite.query("SELECT id, locale, position FROM vibe_documents ORDER BY id").all();
    const moved = await t.action("documents.reorder", { type: "category", id: c, before: a });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ id: c, before: a, after: null });
    expect(await names()).toEqual(["C", "A", "B"]);
    const after = t.env.DB.sqlite.query("SELECT id, locale, position FROM vibe_documents ORDER BY id").all();
    expect(after.filter((row, i) => JSON.stringify(row) !== JSON.stringify(before[i])).map((row: any) => row.id)).toEqual([c]);

    await t.action("documents.reorder", { type: "category", id: c, after: b });
    expect(await names()).toEqual(["A", "B", "C"]);
    await t.action("documents.reorder", { type: "category", id: a, after: b });
    expect(await names()).toEqual(["B", "A", "C"]);
  });

  test("many moves between the same two documents", async () => {
    const a = await create("A");
    const b = await create("B");
    const c = await create("C");
    const d = await create("D");
    for(let i = 0; i < 40; i++) {
      // C and D take turns slotting in after A, always between A and whatever followed it.
      await t.action("documents.reorder", { type: "category", id: i % 2 ? c : d, after: a });
    }
    expect(await names()).toEqual(["A", "C", "D", "B"]);
    expect((await t.action("documents.reorder", { type: "category", id: b, before: a })).status).toBe(200);
    expect(await names()).toEqual(["B", "A", "C", "D"]);
  });

  test("asc and desc on $order, beside other sorts", async () => {
    await create("A");
    await create("B");
    const c = await create("C");
    await t.action("documents.reorder", { type: "category", id: c, before: (await t.client().query(config.schemas.category).findFirst())!.id });
    expect(await names({})).toEqual(["C", "A", "B"]);
    const q = t.client().query(config.schemas.category);
    expect((await q.findMany({ orderBy: [asc(config.schemas.category.$order)] })).map(d => d.name)).toEqual(["C", "A", "B"]);
    expect((await q.findMany({ orderBy: [desc(config.schemas.category.$order)] })).map(d => d.name)).toEqual(["B", "A", "C"]);
    expect((await q.findMany({ orderBy: [asc(config.schemas.category.name)] })).map(d => d.name)).toEqual(["A", "B", "C"]);
    // The editor's list sorts by it too.
    const listed = (await t.action("documents.list", { type: "category", sort: "-$order" })).body.docs;
    expect(listed.map((doc: any) => doc.name)).toEqual(["B", "A", "C"]);
  });

  test("a reorder leaves no unpublished changes and doesn't touch anyone's edits", async () => {
    const a = await create("A");
    const b = await create("B");
    const draft = await t.action("documents.get", { type: "category", id: a });
    await t.action("documents.update", { type: "category", id: a, data: { name: "A edited" }, baseUpdatedAt: draft.body.updatedAt, baseVer: draft.body.baseVer });
    const branches = t.env.DB.sqlite.query("SELECT * FROM vibe_branches").all();
    const versions = t.env.DB.sqlite.query("SELECT * FROM vibe_versions").all();
    const docs = t.env.DB.sqlite.query("SELECT id, updated_at, published, published_ver FROM vibe_documents ORDER BY id").all();

    expect((await t.action("documents.reorder", { type: "category", id: b, before: a })).status).toBe(200);

    expect(t.env.DB.sqlite.query("SELECT * FROM vibe_branches").all()).toEqual(branches);
    expect(t.env.DB.sqlite.query("SELECT * FROM vibe_versions").all()).toEqual(versions);
    expect(t.env.DB.sqlite.query("SELECT id, updated_at, published, published_ver FROM vibe_documents ORDER BY id").all()).toEqual(docs);
    const pendingDocs = (await t.action("documents.pending", {})).body.documents;
    expect(pendingDocs.map((d: any) => d.id)).toEqual([a]);
    // Live at once, with the live content.
    expect(await names()).toEqual(["B", "A"]);
    expect((await t.action("documents.get", { type: "category", id: b })).body.status).toBe("published");
  });

  test("translations share their document's place", async () => {
    const a = await create("A");
    const b = await create("B");
    await t.action("documents.update", { type: "category", id: a, locale: "fr", data: { name: "A fr" }, publish: true });
    await t.action("documents.reorder", { type: "category", id: a, after: b });
    expect(await names({})).toEqual(["B", "A"]);
    const fr = await t.client().query(config.schemas.category).findMany({ locale: "fr" });
    expect(fr.map(doc => doc.name)).toEqual(["B", "A fr"]);
  });

  test("restored documents go back where they were, else to the end", async () => {
    const a = await create("A");
    const b = await create("B");
    await create("C");
    await t.action("documents.delete", { type: "category", id: b });
    expect(await names()).toEqual(["A", "C"]);
    let trash = (await t.action("trash.list", {})).body.items;
    await t.action("trash.restore", { id: trash[0].id });
    expect(await names()).toEqual(["A", "B", "C"]);

    // Its place is taken meanwhile: a document moved into exactly that slot can't, so B goes last.
    await t.action("documents.delete", { type: "category", id: b });
    const position = JSON.parse((t.env.DB.sqlite.query("SELECT payload FROM vibe_trash").get() as { payload: string }).payload)[0].position;
    expect(typeof position).toBe("string");
    t.env.DB.sqlite.query("UPDATE vibe_documents SET position = ? WHERE id = ?").run(position, a);
    trash = (await t.action("trash.list", {})).body.items;
    await t.action("trash.restore", { id: trash[0].id });
    expect((await names()).at(-1)).toBe("B");
  });

  test("documents from before the collection was ordered come last, and the first move numbers them", async () => {
    await create("A");
    const b = await create("B");
    const c = await create("C");
    t.env.DB.sqlite.query("UPDATE vibe_documents SET position = NULL WHERE id IN (?, ?)").run(b, c);
    // Made in the same millisecond, as in a bulk import: they keep the order they were made in, not their random ids'.
    t.env.DB.sqlite.query("UPDATE vibe_documents SET created_at = 1000 WHERE id IN (?, ?)").run(b, c);
    expect(await names()).toEqual(["A", "B", "C"]);
    await t.action("documents.reorder", { type: "category", id: c, before: b });
    expect(await names()).toEqual(["A", "C", "B"]);
    const nulls = t.env.DB.sqlite.query("SELECT count(*) AS n FROM vibe_documents WHERE position IS NULL").get() as { n: number };
    expect(nulls.n).toBe(0);
  });

  test("the first move numbers documents made in the same millisecond in the order the list shows", async () => {
    const ids: string[] = [];
    for(const name of ["A", "B", "C", "D", "E", "F"]) ids.push(await create(name));
    // Translate the later ones first, so a per-locale created_at or rowid would disagree with the document's own.
    for(const id of [...ids].reverse()) {
      await t.action("documents.update", { type: "category", id, locale: "fr", data: { name: `${ids.indexOf(id)} fr` }, publish: true });
    }
    t.env.DB.sqlite.query("UPDATE vibe_documents SET position = NULL, created_at = 1000").run();
    t.env.DB.sqlite.query("UPDATE vibe_documents SET created_at = 900 WHERE locale = 'fr' AND id = ?").run(ids[5]!);
    // F's French row is oldest, so by MIN(created_at) F comes first in every locale; the rest keep insertion order.
    const expected = ["F", "A", "B", "C", "D", "E"];
    expect(await names()).toEqual(expected);
    const fr = await t.client().query(config.schemas.category).findMany({ locale: "fr" });
    expect(fr.map(doc => doc.name)).toEqual(["5 fr", "0 fr", "1 fr", "2 fr", "3 fr", "4 fr"]);
    // Moving F after A should only move F: the others keep the order the list showed.
    await t.action("documents.reorder", { type: "category", id: ids[5]!, after: ids[0]! });
    expect(await names()).toEqual(["A", "F", "B", "C", "D", "E"]);
  });

  test("refuses collections that aren't ordered, and bad targets", async () => {
    const post = (await t.action("documents.create", { type: "post", data: { title: "P" } })).body.id;
    const post2 = (await t.action("documents.create", { type: "post", data: { title: "Q" } })).body.id;
    expect((await t.action("documents.reorder", { type: "post", id: post, before: post2 })).status).toBe(400);
    expect(t.env.DB.sqlite.query("SELECT position FROM vibe_documents WHERE type = 'post'").all()).toEqual([{ position: null }, { position: null }]);
    const a = await create("A");
    const b = await create("B");
    expect((await t.action("documents.reorder", { type: "category", id: a })).status).toBe(400);
    expect((await t.action("documents.reorder", { type: "category", id: a, before: b, after: b })).status).toBe(400);
    expect((await t.action("documents.reorder", { type: "category", id: a, before: a })).status).toBe(400);
    expect((await t.action("documents.reorder", { type: "category", id: a, before: "nope" })).status).toBe(404);
  });

  test("unordered collections keep newest first", async () => {
    await t.action("documents.create", { type: "post", data: { title: "Old" }, publish: true });
    await t.action("documents.create", { type: "post", data: { title: "New" }, publish: true });
    expect((await t.client().query(config.schemas.post).findMany()).map(d => d.title)).toEqual(["New", "Old"]);
  });

  test("documents saved in the same millisecond list newest made first, not by their random ids", async () => {
    const titles = ["A", "B", "C", "D", "E", "F"];
    for(const title of titles) await t.action("documents.create", { type: "post", data: { title }, publish: true });
    t.env.DB.sqlite.query("UPDATE vibe_documents SET updated_at = 1000 WHERE type = 'post'").run();
    expect((await t.client().query(config.schemas.post).findMany()).map(d => d.title)).toEqual([...titles].reverse());
    const list = await t.action("documents.list", { type: "post", sort: "-$updatedAt" });
    expect(list.body.docs.map((d: { title: string }) => d.title)).toEqual([...titles].reverse());
    const oldest = await t.action("documents.list", { type: "post", sort: "$updatedAt" });
    expect(oldest.body.docs.map((d: { title: string }) => d.title)).toEqual(titles);
  });
});
