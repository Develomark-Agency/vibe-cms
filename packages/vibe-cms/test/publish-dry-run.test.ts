import { beforeEach, describe, expect, test } from "bun:test";
import { definePlugin } from "../src/descriptor.ts";
import { createHandler } from "../src/handler/index.ts";
import { defineConfig } from "../src/index.ts";
import v from "../src/schema/index.ts";
import { defineServer } from "../src/server/index.ts";
import { createD1, createR2 } from "./helpers.ts";

/** Every hook call, in order: `beforeWrite:publish:dry`, `afterWrite:publish`. */
const calls: string[] = [];

const RulesPlugin = definePlugin()(() => ({
  name: "rules",
  options: {},
  server: async () => ({
    default: defineServer(() => ({
      "content.beforeValidate": input => {
        calls.push(`beforeValidate:${input.action}${input.dryRun ? ":dry" : ""}`);
      },
      "content.beforeWrite": (input, output) => {
        calls.push(`beforeWrite:${input.action}${input.dryRun ? ":dry" : ""}`);
        if(input.action !== "publish" || !output.valid) return;
        const title = (output.doc as { title: string }).title;
        if(title.includes("draft")) throw new Error("Remove \"draft\" from the title before publishing");
      },
      "content.afterWrite": ({ action }) => {
        calls.push(`afterWrite:${action}`);
      }
    }))
  })
}));

const config = defineConfig({
  plugins: [RulesPlugin()],
  collections: {
    author: { schema: v.object({ name: v.text({ min: 1 }) }) },
    post: {
      schema: v.object({
        title: v.text({ min: 1 }),
        slug: v.text({ unique: true }),
        author: v.optional(v.ref("author"))
      })
    }
  }
});

/** Writes are awaited here, so a test can look at what they did straight after the request. */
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
  /** Every row of every table but the activity log, to check a request stored nothing. */
  function snapshot() {
    const tables = env.DB.sqlite.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT IN ('vibe_activity') ORDER BY name").all() as Array<{ name: string }>;
    return Object.fromEntries(tables.map(({ name }) => [name, env.DB.sqlite.query(`SELECT * FROM "${name}"`).all()]));
  }
  return {
    env,
    api,
    action,
    snapshot,
    async signIn() {
      token = (await api("/api/session", { method: "POST", json: { dev: true } })).body.token;
    }
  };
}

let t: ReturnType<typeof setup>;
beforeEach(async () => {
  t = setup();
  await t.signIn();
  calls.length = 0;
});

async function draft(data: Record<string, unknown>) {
  const created = await t.action("documents.create", { type: "post", data });
  expect(created.status).toBe(200);
  calls.length = 0;
  return created.body.id as string;
}

describe("documents.publish with dryRun", () => {
  test("answers ok, runs the hooks with dryRun, and stores nothing", async () => {
    const id = await draft({ title: "Hello", slug: "hello" });
    const before = t.snapshot();

    const checked = await t.action("documents.publish", { type: "post", id, dryRun: true });
    expect(checked.status).toBe(200);
    expect(checked.body).toEqual({ ok: true });
    expect(calls).toEqual(["beforeValidate:publish:dry", "beforeWrite:publish:dry"]);
    // No version, no live copy, the draft as it was: nothing but the activity entry.
    expect(t.snapshot()).toEqual(before);
    expect((await t.action("documents.versions", { type: "post", id })).body.versions).toEqual([]);
    expect((await t.action("documents.get", { type: "post", id })).body.published).toBeNull();

    // The activity entry says it was only a check.
    const entry = (await t.api("/api/activity")).body.entries[0];
    expect(entry).toMatchObject({ action: "documents.publish", ok: true, targetId: id, summary: { dryRun: true } });

    // Publishing for real still works afterwards, and hooks see no `dryRun`.
    calls.length = 0;
    const published = await t.action("documents.publish", { type: "post", id });
    expect(published.status).toBe(200);
    expect(calls).toEqual(["beforeValidate:publish", "beforeWrite:publish", "afterWrite:publish"]);
  });

  test("leaves a live document and its unpublished changes as they are", async () => {
    const id = await draft({ title: "Hello", slug: "hello" });
    await t.action("documents.publish", { type: "post", id });
    const read = (await t.action("documents.get", { type: "post", id })).body;
    await t.action("documents.update", { type: "post", id, data: { title: "Hello again", slug: "hello" }, baseUpdatedAt: read.updatedAt, baseVer: read.baseVer });
    calls.length = 0;
    const before = t.snapshot();

    expect((await t.action("documents.publish", { type: "post", id, dryRun: true })).body).toEqual({ ok: true });
    expect(t.snapshot()).toEqual(before);
    expect(calls).not.toContain("afterWrite:publish");
    const after = (await t.action("documents.get", { type: "post", id })).body;
    expect(after.published.title).toBe("Hello");
    expect(after.draft.title).toBe("Hello again");
  });

  test("gives a hook's refusal as publishing would", async () => {
    const id = await draft({ title: "A draft post", slug: "a-draft-post" });
    const before = t.snapshot();

    const checked = await t.action("documents.publish", { type: "post", id, dryRun: true });
    expect(checked.status).toBe(422);
    expect(checked.body).toMatchObject({ code: "UNPROCESSABLE_CONTENT", error: "Remove \"draft\" from the title before publishing" });
    expect(t.snapshot()).toEqual(before);
    expect(calls).toEqual(["beforeValidate:publish:dry", "beforeWrite:publish:dry"]);
    const entry = (await t.api("/api/activity")).body.entries[0];
    expect(entry).toMatchObject({ action: "documents.publish", ok: false, error: "UNPROCESSABLE_CONTENT", summary: { dryRun: true } });

    // The real publish gives the same answer.
    const real = await t.action("documents.publish", { type: "post", id });
    expect(real.status).toBe(422);
    expect(real.body.error).toBe(checked.body.error);
  });

  test("gives validation, unique and reference issues as publishing would", async () => {
    await t.action("documents.publish", { type: "post", id: await draft({ title: "First", slug: "taken" }) });
    const id = await draft({ title: "", slug: "taken", author: "missing" });
    const before = t.snapshot();

    const checked = await t.action("documents.publish", { type: "post", id, dryRun: true });
    expect(checked.status).toBe(422);
    expect(checked.body.code).toBe("UNPROCESSABLE_CONTENT");
    const paths = checked.body.data.issues.map((issue: { path: string[] }) => issue.path[0]).sort();
    expect(paths).toEqual(["author", "slug", "title"]);
    expect(t.snapshot()).toEqual(before);
    expect(calls).not.toContain("afterWrite:publish");

    const real = await t.action("documents.publish", { type: "post", id });
    expect(real.body.data.issues).toEqual(checked.body.data.issues);
  });

  test("works over the REST route and fails like publishing when there's nothing to publish", async () => {
    const id = await draft({ title: "Hello", slug: "hello" });
    const before = t.snapshot();
    const checked = await t.api(`/api/documents/post/${id}/publish`, { method: "POST", json: { dryRun: true } });
    expect(checked).toEqual({ status: 200, body: { ok: true } });
    expect(t.snapshot()).toEqual(before);

    const missing = await t.api("/api/documents/post/nope/publish", { method: "POST", json: { dryRun: true } });
    expect(missing.status).toBe(404);
  });
});
