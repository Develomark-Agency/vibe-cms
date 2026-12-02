import { beforeEach, describe, expect, test } from "bun:test";
import { createHandler } from "../src/handler/index.ts";
import { defineConfig, type Infer, type InferOutput } from "../src/index.ts";
import { richText } from "../src/rich-text/index.ts";
import { conditionErrors, inactiveFields, matches, stripInactive } from "../src/schema/conditions.ts";
import v, { validate } from "../src/schema/index.ts";
import { toJsonSchema } from "../src/schema/standard.ts";
import { createD1, createR2 } from "./helpers.ts";

const area = v.object({
  name: v.text({ min: 1 }),
  hasPage: v.boolean(),
  kind: v.enum(["map", "video", "embed"]),
  heading: v.optional(v.text({ when: { hasPage: true } })),
  body: richText({ min: 1, when: { hasPage: true } }),
  url: v.text({ min: 1, when: { kind: ["video", "embed"] } })
});

const paragraph = [{ kind: "p", children: [{ text: "Hi" }] }];

describe("matches", () => {
  test("equality, one of, and every key", () => {
    expect(matches({ hasPage: true }, { hasPage: true })).toBe(true);
    expect(matches({ hasPage: true }, { hasPage: false })).toBe(false);
    expect(matches({ kind: ["video", "embed"] }, { kind: "embed" })).toBe(true);
    expect(matches({ kind: ["video", "embed"] }, { kind: "map" })).toBe(false);
    expect(matches({ a: 1, b: "x" }, { a: 1, b: "y" })).toBe(false);
    expect(matches({ a: null }, {})).toBe(true);
    expect(matches({ a: true }, undefined)).toBe(false);
  });
});

describe("validation", () => {
  test("a field whose condition doesn't hold isn't validated, and keeps its value", () => {
    const result = validate(area, { name: "Leeds", hasPage: false, kind: "map", body: [], url: 3 });
    expect(result.issues).toEqual([]);
    expect(result.value).toEqual({ name: "Leeds", hasPage: false, kind: "map", body: [], url: 3 });
  });
  test("it is validated when the condition holds", () => {
    const result = validate(area, { name: "Leeds", hasPage: true, kind: "video", body: [] });
    expect(result.issues.map(issue => issue.path.join("."))).toEqual(["body", "url"]);
  });
  test("conditions apply inside nested objects and lists", () => {
    const schema = v.object({ items: v.array(v.object({ on: v.boolean(), text: v.text({ min: 1, when: { on: true } }) })) });
    expect(validate(schema, { items: [{ on: false, text: "" }, { on: true, text: "" }] }).issues.map(i => i.path)).toEqual([["items", 1, "text"]]);
  });
});

describe("publishing copy", () => {
  test("stripInactive leaves out hidden fields, nested too", () => {
    expect(stripInactive<unknown>(area, { name: "Leeds", hasPage: false, kind: "map", heading: "x", body: paragraph, url: "u" }))
      .toEqual({ name: "Leeds", hasPage: false, kind: "map" });
    const schema = v.object({ items: v.array(v.object({ on: v.boolean(), text: v.text({ when: { on: true } }) })) });
    expect(stripInactive<unknown>(schema, { items: [{ on: false, text: "a" }, { on: true, text: "b" }] })).toEqual({ items: [{ on: false }, { on: true, text: "b" }] });
  });
  test("inactiveFields lists hidden fields with values", () => {
    expect(inactiveFields(area, { name: "x", hasPage: false, kind: "map", heading: "h" }).map(f => f.path)).toEqual([["heading"]]);
  });
});

describe("config checks", () => {
  test("a condition on a missing field, a conditional field, or an impossible value", () => {
    const schema = v.object({
      on: v.boolean(),
      kind: v.enum(["a", "b"]),
      sub: v.text({ when: { on: true } }),
      missing: v.text({ when: { nope: true } }),
      chained: v.text({ when: { sub: "x" } }),
      wrong: v.text({ when: { kind: ["a", "c"] } }),
      notBool: v.text({ when: { on: "yes" } })
    });
    const errors = conditionErrors(schema, "content type \"t\"");
    expect(errors).toHaveLength(4);
    expect(errors[0]).toContain("\"missing\" has `when` on \"nope\"");
    expect(errors[1]).toContain("\"chained\" has `when` on \"sub\", which has `when` itself");
    expect(errors[2]).toContain("\"c\"");
    expect(errors[3]).toContain("\"yes\"");
  });
  test("defineConfig throws naming the fields", () => {
    expect(() => defineConfig({ collections: { t: { schema: v.object({ a: v.text({ when: { b: true } }) }) } } }))
      .toThrow(/content type "t": "a" has `when` on "b"/);
  });
  test("a valid config passes", () => {
    expect(() => defineConfig({ collections: { area: { schema: area } } })).not.toThrow();
  });
});

describe("JSON Schema", () => {
  test("describes the condition and doesn't require the field", () => {
    const json = toJsonSchema(area) as { required: string[], properties: Record<string, { description?: string, "x-when"?: unknown }> };
    expect(json.required).toEqual(["name", "hasPage", "kind"]);
    expect(json.properties.body!["x-when"]).toEqual({ hasPage: true });
    expect(json.properties.url!.description).toContain("Only applies when kind is one of \"video\", \"embed\"");
  });
});

test("types: a field with when is optional", () => {
  type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
  const schema = v.object({ on: v.boolean(), text: v.text({ when: { on: true } }), always: v.text() });
  const ok: Equal<Infer<typeof schema>, { on: boolean, always: string, text?: string }> = true;
  const out: Equal<InferOutput<typeof schema>, { on: boolean, always: string, text?: string }> = true;
  type Body = InferOutput<typeof area>["body"];
  const body: undefined extends Body ? true : false = true;
  expect([ok, out, body]).toEqual([true, true, true]);
});

describe("engine", () => {
  const config = defineConfig({ collections: { area: { schema: area } } });
  const ctx = { waitUntil: (p: Promise<unknown>) => void p.catch(() => {}), passThroughOnException() {} };
  let action: (name: string, input: unknown) => Promise<{ status: number, body: any }>;
  beforeEach(async () => {
    const env = { DB: createD1(), MEDIA: createR2() };
    const vibe = createHandler(config, { dev: true, bindings: (e: typeof env) => ({ db: e.DB, storage: e.MEDIA }) });
    let token = "";
    async function api(path: string, json: unknown) {
      const headers = new Headers({ "content-type": "application/json" });
      if(token) headers.set("authorization", `Bearer ${token}`);
      const response = await vibe.handle(new Request(`https://site.test/_vibe${path}`, { method: "POST", headers, body: JSON.stringify(json) }), env, ctx as never);
      return { status: response.status, body: await response.json() as any };
    }
    token = (await api("/api/session", { dev: true })).body.token;
    action = (name, input) => api(`/api/actions/${name}`, input);
  });

  test("publishes with a hidden required field, leaving its value out of the live copy but in the draft", async () => {
    const created = await action("documents.create", { type: "area", data: { name: "Leeds", hasPage: false, kind: "map", heading: "Old", body: [] } });
    expect(created.status).toBe(200);
    const id = created.body.id;
    expect(created.body.draft.heading).toBe("Old");
    const published = await action("documents.publish", { type: "area", id });
    expect(published.status).toBe(200);
    expect(published.body.published).toEqual({ name: "Leeds", hasPage: false, kind: "map" });
    const query = await action("documents.get", { type: "area", id });
    expect(query.body.published.heading).toBeUndefined();
  });

  test("refuses to publish when the condition holds and the field is invalid", async () => {
    const created = await action("documents.create", { type: "area", data: { name: "Leeds", hasPage: true, kind: "map", body: [] } });
    expect(created.body.issues.map((i: { path: string[] }) => i.path.join("."))).toEqual(["body"]);
    expect((await action("documents.publish", { type: "area", id: created.body.id })).status).toBe(422);
  });

  test("a write that sets a hidden field gets an issues note", async () => {
    const created = await action("documents.create", { type: "area", data: { name: "Leeds", hasPage: false, kind: "map", heading: "Set" } });
    const note = created.body.issues.find((i: { path: string[] }) => i.path[0] === "heading");
    expect(note.message).toContain("Ignored");
    expect(note.message).toContain("hasPage is true");
    // Saving again without changing it doesn't repeat the note.
    const again = await action("documents.update", { type: "area", id: created.body.id, data: created.body.draft });
    expect(again.body.issues).toEqual([]);
  });
});
