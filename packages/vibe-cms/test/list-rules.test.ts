import { beforeEach, describe, expect, test } from "bun:test";
import { defineConfig } from "../src/config.ts";
import { issueSession } from "../src/handler/auth.ts";
import { createHandler } from "../src/handler/index.ts";
import type { D1, D1Statement } from "../src/handler/platform.ts";
import { matches } from "../src/schema/conditions.ts";
import v, { toJsonSchema, validate } from "../src/schema/index.ts";
import { listRuleErrors } from "../src/schema/lists.ts";
import { duplicates } from "../src/schema/validate/index.ts";
import { createD1, createR2 } from "./helpers.ts";

const town = v.object({
  name: v.text({ min: 1 }),
  state: v.enum(["CT", "FL", "VA"]),
  hasPage: v.optional(v.boolean())
});
const service = v.object({ name: v.text({ min: 1 }) });
const serviceCategory = v.object({
  name: v.text({ min: 1 }),
  services: v.array(v.ref("service"), { unique: true, exclusive: true })
});
const serviceMap = v.object({
  fl: v.object({
    name: v.text(),
    towns: v.array(v.ref("town", { where: { state: ["FL"] } }), { unique: true })
  }),
  featured: v.optional(v.ref("town", { where: { hasPage: true } })),
  plain: v.optional(v.ref("town", { where: { hasPage: false } }))
});
const post = v.object({ title: v.text(), tags: v.array(v.ref("service"), { unique: true }) });
const promo = v.object({
  showTown: v.optional(v.boolean()),
  town: v.optional(v.ref("town", { where: { hasPage: true }, when: { showTown: true } }))
});

const config = defineConfig({
  collections: {
    town: { schema: town },
    service: { schema: service },
    serviceCategory: { schema: serviceCategory },
    serviceMap: { schema: serviceMap, singleton: true },
    post: { schema: post },
    promo: { schema: promo }
  }
});

// --- unique ------------------------------------------------------------------------------

describe("unique", () => {
  test("a repeated item is an issue on the repeat, the first stays", () => {
    const tags = v.array(v.ref("tag"), { unique: true });
    expect(validate(tags, ["a", "b", "a", "c", "b"]).issues).toEqual([
      { path: [2], message: "Already in this list" },
      { path: [4], message: "Already in this list" }
    ]);
    expect(validate(tags, ["a", "b"]).issues).toEqual([]);
    // Without `unique`, repeats are fine.
    expect(validate(v.array(v.ref("tag")), ["a", "a"]).issues).toEqual([]);
  });

  test("items compare by what they point at: documents, files, links; other values by value", () => {
    expect(duplicates(v.ref(), [{ type: "a", id: "1" }, { type: "b", id: "1" }, { type: "a", id: "1" }])).toEqual([2]);
    const gallery = v.asset({ fields: { alt: v.text() } });
    expect(duplicates(gallery, [{ asset: "ast_1", alt: "One" }, { asset: "ast_1", alt: "Other words" }])).toEqual([1]);
    expect(duplicates(v.link({ external: true }), [{ to: { type: "page", id: "1" } }, { to: { type: "page", id: "1" }, anchor: "x" }, { href: "/a" }, { href: " /a " }])).toEqual([3]);
    // A block's `_key` doesn't make two equal blocks different.
    const card = v.object({ title: v.text() });
    expect(duplicates(card, [{ _key: "k1", title: "A" }, { _key: "k2", title: "A" }, { _key: "k3", title: "B" }])).toEqual([1]);
    expect(duplicates(v.text(), ["a", "b", "a"])).toEqual([2]);
    // Empty items are left for "Required".
    expect(duplicates(v.ref("tag"), [null, null, ""])).toEqual([]);
  });

  test("described for agents", () => {
    const json = toJsonSchema(v.array(v.ref("tag"), { unique: true }));
    expect(json.uniqueItems).toBe(true);
    expect(json.description).toContain("No item may be in the list twice");
  });
});

// --- where on its own ----------------------------------------------------------------------

describe("matching", () => {
  test("a field without a value counts as false, for when and where alike", () => {
    expect(matches({ hasPage: false }, {})).toBe(true);
    expect(matches({ hasPage: false }, { hasPage: null })).toBe(true);
    expect(matches({ hasPage: [false] }, {})).toBe(true);
    expect(matches({ hasPage: true }, {})).toBe(false);
    expect(matches({ hasPage: false }, { hasPage: true })).toBe(false);
    // Still null too.
    expect(matches({ hasPage: null }, {})).toBe(true);
    const schema = v.object({ hasPage: v.optional(v.boolean()), note: v.text({ min: 1, when: { hasPage: false } }) });
    expect(validate(schema, {}).issues.map(issue => issue.path)).toEqual([["note"]]);
  });

  test("where and exclusive are described for agents", () => {
    const json = toJsonSchema(serviceMap) as any;
    const towns = json.properties.fl.properties.towns;
    expect(towns.items["x-where"]).toEqual({ state: ["FL"] });
    expect(towns.items.description).toBe("ID of a document of type \"town\". Only a \"town\" whose state is one of \"FL\"; others can't be published here.");
    const services = (toJsonSchema(serviceCategory) as any).properties.services;
    expect(services["x-exclusive"]).toBe(true);
    expect(services.uniqueItems).toBe(true);
    expect(services.description).toContain("only one document of this type");
  });
});

// --- defineConfig ----------------------------------------------------------------------------

describe("config errors", () => {
  function errors(collections: Record<string, any>) {
    return listRuleErrors(Object.fromEntries(Object.entries(collections).map(([name, schema]) => [name, { schema }])));
  }

  test("exclusive is for top-level lists of references to one type", () => {
    expect(errors({ a: v.object({ tags: v.array(v.text(), { exclusive: true }) }) })[0]).toContain("\"tags\" has `exclusive`, which is for lists of references");
    expect(errors({ a: v.object({ any: v.array(v.ref(), { exclusive: true }) }) })[0]).toContain("is for lists of references to one content type");
    expect(errors({ b: v.object({}), a: v.object({ group: v.object({ items: v.array(v.ref("b"), { exclusive: true }) }) }) })).toEqual([
      "content type \"a\": \"group.items\" has `exclusive`, which only works on a top-level field"
    ]);
    expect(errors({ b: v.object({}), a: v.object({ items: v.optional(v.array(v.ref("b"), { exclusive: true })) }) })).toEqual([]);
  });

  test("where names fields of the target, with values they can hold", () => {
    const target = v.object({ state: v.enum(["CT", "FL"]), on: v.boolean(), tags: v.array(v.text()), name: v.text() });
    expect(errors({ t: target, a: v.object({ x: v.ref("t", { where: { state: ["FL"], on: true, name: "x" } }) }) })).toEqual([]);
    expect(errors({ t: target, a: v.object({ x: v.ref("t", { where: { nope: 1 } }) }) })).toEqual([
      "content type \"a\": \"x\" has `where` on \"nope\", which isn't a field of \"t\" (only its top-level fields can be used)"
    ]);
    expect(errors({ t: target, a: v.object({ x: v.ref("t", { where: { state: ["TX"] } }) }) })).toEqual([
      "content type \"a\": \"x\" has `where` on \"state\" = \"TX\", which \"t.state\" can't hold (it holds \"CT\", \"FL\")"
    ]);
    expect(errors({ t: target, a: v.object({ x: v.ref("t", { where: { tags: "a" } }) }) })[0]).toContain("a array field of \"t\"");
    expect(errors({ t: target, a: v.object({ x: v.ref(undefined, { where: { state: "FL" } }) }) })[0]).toContain("which needs a target");
    expect(errors({ t: target, a: v.object({ x: v.ref("t", { where: {} }) }) })[0]).toContain("with no fields");
    // Nested refs are checked too, with their path.
    expect(errors({ t: target, a: v.object({ list: v.array(v.object({ x: v.ref("t", { where: { on: "yes" } }) })) }) })[0]).toContain("\"list[].x\" has `where`");
  });

  test("defineConfig refuses them", () => {
    expect(() => defineConfig({ collections: { a: { schema: v.object({ tags: v.array(v.text(), { exclusive: true }) }) } } }))
      .toThrow("See `vibe-cms docs references` (Rules for lists)");
  });
});

// --- The engine ----------------------------------------------------------------------------

const pending: Array<Promise<unknown>> = [];
const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p.catch(() => {})), passThroughOnException() {} };

function setup() {
  const env = { DB: createD1({ roles: { serviceReader: { service: ["read"] } } }), MEDIA: createR2() };
  const vibe = createHandler(config, { dev: true, bindings: (e: typeof env) => ({ db: e.DB as D1, storage: e.MEDIA }) });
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
    vibe,
    action,
    client: () => vibe.client(env),
    async signInAs(session: { sub: string, roles: string[] }) {
      await vibe.handle(new Request("https://site.test/_vibe/api/info"), env, ctx as never);
      const siteId = (env.DB.sqlite.query("SELECT value FROM vibe_meta WHERE key = 'site_id'").get() as { value: string }).value;
      token = (await issueSession(env.DB as never, session, siteId, "https://site.test")).token;
    },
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

async function create(type: string, data: Record<string, unknown>, publish = true): Promise<string> {
  const created = await t.action("documents.create", { type, data, publish });
  if(created.status !== 200) throw new Error(JSON.stringify(created.body));
  return created.body.id;
}

describe("unique, saved and published", () => {
  test("a duplicate saves as a draft with an issue, and can't be published", async () => {
    const packing = await create("service", { name: "Packing" });
    const draft = await t.action("documents.create", { type: "post", data: { title: "Hi", tags: [packing, packing] } });
    expect(draft.status).toBe(200);
    expect(draft.body.issues).toEqual([{ path: ["tags", 1], message: "Already in this list" }]);
    const published = await t.action("documents.publish", { type: "post", id: draft.body.id });
    expect(published.status).toBe(422);
    expect(published.body.data.issues).toEqual([{ path: ["tags", 1], message: "Already in this list" }]);
  });
});

describe("where", () => {
  async function towns() {
    return {
      miami: await create("town", { name: "Miami", state: "FL", hasPage: true }),
      tampa: await create("town", { name: "Tampa", state: "FL" }),
      hartford: await create("town", { name: "Hartford", state: "CT", hasPage: true })
    };
  }

  test("a reference to a document that doesn't match is an issue: saved as a draft, not published", async () => {
    const { miami, hartford } = await towns();
    const saved = await t.action("documents.create", { type: "serviceMap", id: "map", data: { fl: { name: "Florida", towns: [miami, hartford] } } });
    expect(saved.status).toBe(200);
    expect(saved.body.issues).toEqual([{ path: ["fl", "towns", 1], message: "“Hartford” can't go here: only town documents where state is one of \"FL\"" }]);
    const published = await t.action("documents.publish", { type: "serviceMap", id: "map" });
    expect(published.status).toBe(422);
    expect(published.body.data.issues.map((issue: { path: unknown[] }) => issue.path)).toEqual([["fl", "towns", 1]]);
    const fixed = await t.action("documents.update", { type: "serviceMap", id: "map", data: { fl: { name: "Florida", towns: [miami] } }, publish: true });
    expect(fixed.status).toBe(200);
  });

  test("a document that stops matching flags the documents pointing at it, until it matches again", async () => {
    const { miami } = await towns();
    await t.action("documents.create", { type: "serviceMap", id: "map", data: { fl: { name: "Florida", towns: [miami] }, featured: miami }, publish: true });
    expect((await t.action("documents.get", { type: "serviceMap", id: "map" })).body.issues).toEqual([]);
    // Miami moves to Connecticut and loses its page.
    expect((await t.action("documents.update", { type: "town", id: miami, data: { name: "Miami", state: "CT", hasPage: false }, publish: true })).status).toBe(200);
    const flagged = await t.action("documents.get", { type: "serviceMap", id: "map" });
    expect(flagged.body.issues).toEqual([
      { path: ["fl", "towns", 0], message: "“Miami” can't go here: only town documents where state is one of \"FL\"" },
      { path: ["featured"], message: "“Miami” can't go here: only town documents where hasPage is true" }
    ]);
    // The live map stays as it is; publishing it again is refused until the list is fixed.
    expect((await t.action("documents.update", { type: "serviceMap", id: "map", data: { fl: { name: "Florida 2", towns: [miami] }, featured: miami } })).body.issues).toHaveLength(2);
    expect((await t.action("documents.publish", { type: "serviceMap", id: "map" })).status).toBe(422);
    // Unpublished changes to the town don't count while it has a live copy.
    await t.action("documents.update", { type: "town", id: miami, data: { name: "Miami", state: "FL", hasPage: true } });
    expect((await t.action("documents.get", { type: "serviceMap", id: "map" })).body.issues).toHaveLength(2);
    await t.action("documents.publish", { type: "town", id: miami });
    expect((await t.action("documents.get", { type: "serviceMap", id: "map" })).body.issues).toEqual([]);
  });

  test("a document never published is checked as its unpublished changes", async () => {
    const draft = await create("town", { name: "Orlando", state: "VA" }, false);
    expect((await t.action("documents.create", { type: "serviceMap", id: "map", data: { fl: { name: "Florida", towns: [draft] } } })).body.issues).toHaveLength(1);
    await t.action("documents.update", { type: "town", id: draft, data: { name: "Orlando", state: "FL" } });
    expect((await t.action("documents.get", { type: "serviceMap", id: "map" })).body.issues).toEqual([]);
  });

  test("a switch never turned on matches false", async () => {
    const { tampa, miami } = await towns();
    const saved = await t.action("documents.create", { type: "serviceMap", id: "map", data: { fl: { name: "Florida", towns: [] }, plain: tampa } });
    expect(saved.body.issues).toEqual([]);
    expect((await t.action("documents.update", { type: "serviceMap", id: "map", data: { fl: { name: "Florida", towns: [] }, plain: miami } })).body.issues).toHaveLength(1);
  });

  test("a reference in a field whose when doesn't hold isn't checked", async () => {
    const { tampa } = await towns();
    const hidden = await t.action("documents.create", { type: "promo", data: { showTown: false, town: tampa }, publish: true });
    expect(hidden.status).toBe(200);
    const shown = await t.action("documents.update", { type: "promo", id: hidden.body.id, data: { showTown: true, town: tampa } });
    expect(shown.body.issues).toHaveLength(1);
  });

  test("the picker offers only matching documents", async () => {
    const { miami, tampa } = await towns();
    const choices = await t.action("documents.choices", { type: "serviceMap", field: "fl.towns", id: "map" });
    expect(choices.status).toBe(200);
    expect(choices.body.results.map((r: { id: string }) => r.id).sort()).toEqual([miami, tampa].sort());
    expect(choices.body.results.find((r: { id: string }) => r.id === miami)).toEqual({ id: miami, type: "town", title: "Miami", status: "published", owner: null });
    // Searching narrows it; a switch never set counts as off.
    expect((await t.action("documents.choices", { type: "serviceMap", field: "fl.towns", search: "tam" })).body.results.map((r: { id: string }) => r.id)).toEqual([tampa]);
    expect((await t.action("documents.choices", { type: "serviceMap", field: "plain" })).body.results.map((r: { id: string }) => r.id)).toEqual([tampa]);
    expect((await t.action("documents.choices", { type: "serviceMap", field: "featured" })).body.results).toHaveLength(2);
    // Item paths with indexes work as well.
    expect((await t.action("documents.choices", { type: "serviceMap", field: "fl.towns.3" })).body.results).toHaveLength(2);
    expect((await t.action("documents.choices", { type: "serviceMap", field: "fl.name" })).status).toBe(400);
  });

  test("the picker needs read access to the type with the field too, not only the documents offered", async () => {
    const packing = await create("service", { name: "Packing" });
    await create("serviceCategory", { name: "Secret plans", services: [packing] });
    await t.signInAs({ sub: "reader", roles: ["serviceReader"] });
    expect((await t.action("documents.choices", { type: "serviceCategory", field: "services" })).status).toBe(403);
  });
});

describe("exclusive", () => {
  async function services() {
    return {
      packing: await create("service", { name: "Packing" }),
      storage: await create("service", { name: "Storage" }),
      cleaning: await create("service", { name: "Cleaning" })
    };
  }

  test("an item in another document's live list is an issue, named by where it is", async () => {
    const { packing, storage } = await services();
    const moving = await create("serviceCategory", { name: "Moving", services: [packing] });
    const saved = await t.action("documents.create", { type: "serviceCategory", data: { name: "Extras", services: [storage, packing] } });
    expect(saved.status).toBe(200);
    expect(saved.body.issues).toEqual([{ path: ["services", 1], message: "Already in “Moving”: it can only be in one. Remove it there first" }]);
    const extras = saved.body.id;
    expect((await t.action("documents.publish", { type: "serviceCategory", id: extras })).status).toBe(422);
    // The document opened later shows it too; the owner doesn't.
    expect((await t.action("documents.get", { type: "serviceCategory", id: extras })).body.issues).toHaveLength(1);
    expect((await t.action("documents.get", { type: "serviceCategory", id: moving })).body.issues).toEqual([]);
    // Saving the owner again is fine: its own copy doesn't count.
    expect((await t.action("documents.update", { type: "serviceCategory", id: moving, data: { name: "Moving!", services: [packing] }, publish: true })).status).toBe(200);
    // Once Moving lets go, Extras can have it.
    await t.action("documents.update", { type: "serviceCategory", id: moving, data: { name: "Moving", services: [] }, publish: true });
    expect((await t.action("documents.publish", { type: "serviceCategory", id: extras })).status).toBe(200);
  });

  test("unpublished changes don't take an item", async () => {
    const { packing } = await services();
    await create("serviceCategory", { name: "Moving", services: [packing] }, false);
    const other = await t.action("documents.create", { type: "serviceCategory", data: { name: "Extras", services: [packing] }, publish: true });
    expect(other.status).toBe(200);
  });

  test("the picker shows where an item already is", async () => {
    const { packing, storage } = await services();
    const moving = await create("serviceCategory", { name: "Moving", services: [packing] });
    const extras = await create("serviceCategory", { name: "Extras", services: [] });
    const choices = await t.action("documents.choices", { type: "serviceCategory", field: "services", id: extras });
    const byId = Object.fromEntries(choices.body.results.map((r: { id: string, owner: unknown }) => [r.id, r.owner]));
    expect(byId[packing]).toEqual({ id: moving, title: "Moving" });
    expect(byId[storage]).toBeNull();
    // Not in its own list.
    const own = await t.action("documents.choices", { type: "serviceCategory", field: "services", id: moving });
    expect(own.body.results.find((r: { id: string }) => r.id === packing).owner).toBeNull();
  });

  test("two documents published at once can't both take an item", async () => {
    const { packing, storage } = await services();
    const a = await create("serviceCategory", { name: "Moving", services: [packing] }, false);
    const b = await create("serviceCategory", { name: "Extras", services: [storage, packing] }, false);
    // Hold both publishes at their write, after every check has passed for both, then let them go together.
    const db = t.env.DB as D1 & { sqlite: unknown };
    const prepare = db.prepare.bind(db);
    const guarded = new WeakSet<D1Statement>();
    function tag(statement: D1Statement): D1Statement {
      const bind = statement.bind.bind(statement);
      const out = { ...statement, bind: (...values: unknown[]) => tag(bind(...values)) };
      guarded.add(out);
      return out;
    }
    db.prepare = sql => (sql.includes("exclusive_conflict") ? tag(prepare(sql)) : prepare(sql));
    const batch = db.batch.bind(db);
    const arrived: Array<() => void> = [];
    db.batch = async statements => {
      if(statements.some(statement => guarded.has(statement))) {
        await new Promise<void>(resolve => {
          arrived.push(resolve);
          if(arrived.length === 2) arrived.forEach(go => go());
        });
      }
      return batch(statements);
    };
    const [first, second] = await Promise.all([
      t.action("documents.publish", { type: "serviceCategory", id: a }),
      t.action("documents.publish", { type: "serviceCategory", id: b })
    ]);
    expect(arrived).toHaveLength(2);
    expect([first.status, second.status].sort()).toEqual([200, 422]);
    const lost = first.status === 422 ? first : second;
    const [lostId, wonName] = first.status === 422 ? [a, "Extras"] : [b, "Moving"];
    expect(lost.body.data.issues).toEqual([{ path: ["services", lostId === a ? 0 : 1], message: `Already in “${wonName}”: it can only be in one. Remove it there first` }]);
    // Nothing of the refused publish stays: no live copy, no version.
    const loser = await t.action("documents.get", { type: "serviceCategory", id: lostId });
    expect(loser.body.published).toBeNull();
    expect((await t.action("documents.versions", { type: "serviceCategory", id: lostId })).body.versions).toEqual([]);
  });

  test("a scheduled publish whose item was taken meanwhile is dropped", async () => {
    const { packing } = await services();
    const extras = await create("serviceCategory", { name: "Extras", services: [packing] }, false);
    const runAt = new Date(Date.now() + 60_000);
    expect((await t.action("documents.schedule", { type: "serviceCategory", id: extras, action: "publish", runAt: runAt.toISOString() })).status).toBe(200);
    await create("serviceCategory", { name: "Moving", services: [packing] });
    await t.vibe.scheduled({ scheduledTime: runAt.getTime() + 1000, cron: "* * * * *" } as never, t.env, ctx as never);
    await Promise.all(pending.splice(0));
    const after = await t.action("documents.get", { type: "serviceCategory", id: extras });
    expect(after.body.published).toBeNull();
    expect(after.body.schedules).toEqual([]);
    expect(after.body.issues).toHaveLength(1);
  });

  test("a scheduled publish that fails for another reason stays scheduled", async () => {
    const { packing } = await services();
    const extras = await create("serviceCategory", { name: "Extras", services: [packing] }, false);
    const runAt = new Date(Date.now() + 60_000);
    await t.action("documents.schedule", { type: "serviceCategory", id: extras, action: "publish", runAt: runAt.toISOString() });
    const db = t.env.DB as D1;
    const batch = db.batch.bind(db);
    // The publish's batch fails once; later ones go through.
    db.batch = async () => {
      db.batch = batch;
      throw new Error("D1 is having a moment");
    };
    await t.vibe.scheduled({ scheduledTime: runAt.getTime() + 1000, cron: "* * * * *" } as never, t.env, ctx as never).catch(() => {});
    await Promise.all(pending.splice(0));
    const after = await t.action("documents.get", { type: "serviceCategory", id: extras });
    expect(after.body.published).toBeNull();
    expect(after.body.schedules).toHaveLength(1);
  });

  test("a document restored from the trash can't bring back an item another document took meanwhile", async () => {
    const { packing } = await services();
    const moving = await create("serviceCategory", { name: "Moving", services: [packing] });
    expect((await t.action("documents.delete", { type: "serviceCategory", id: moving })).status).toBe(200);
    await create("serviceCategory", { name: "Extras", services: [packing] });
    const item = (await t.action("trash.list", {})).body.items[0];
    const restored = await t.action("trash.restore", { id: item.id });
    expect(restored.status).toBe(409);
    expect(restored.body.error).toContain("“Extras”");
    // Still in the trash, and nothing came back.
    expect((await t.action("trash.list", {})).body.items).toHaveLength(1);
    expect((await t.action("documents.get", { type: "serviceCategory", id: moving })).status).toBe(404);
  });

  test("with: the one document whose list has this one", async () => {
    const { packing, storage, cleaning } = await services();
    const moving = await create("serviceCategory", { name: "Moving", services: [packing, storage] });
    const cms = t.client();
    const found = await cms.query(config.schemas.service).findById(packing, { with: { serviceCategory: true } });
    expect(found?.serviceCategory?.id).toBe(moving);
    expect(found?.serviceCategory?.name).toBe("Moving");
    const none = await cms.query(config.schemas.service).findById(cleaning, { with: { serviceCategory: true } });
    expect(none?.serviceCategory).toBeNull();
    // The plural still lists.
    const listed = await cms.query(config.schemas.service).findById(storage, { with: { serviceCategorys: true } });
    expect(listed?.serviceCategorys.map(c => c.id)).toEqual([moving]);
    // Lists that aren't exclusive find many, by either name.
    const post = await create("post", { title: "Hi", tags: [packing] });
    const tagged = await cms.query(config.schemas.service).findById(packing, { with: { posts: true } });
    expect(tagged?.posts.map(p => p.id)).toEqual([post]);
    // `post` lists aren't exclusive, so even by its singular name it's a list.
    const byType = await cms.query(config.schemas.service).findById(packing, { with: { post: true } });
    const posts: unknown[] | undefined = byType?.post;
    expect(posts).toHaveLength(1);
    // And the single one is typed as one document.
    const category: { id: string, name: string } | null | undefined = found?.serviceCategory;
    expect(category?.name).toBe("Moving");
  });
});
