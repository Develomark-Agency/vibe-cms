import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { httpCaller } from "../src/actions/index.ts";
import { folderStore } from "../src/backups/fs.ts";
import { restoreSnapshot, takeSnapshot } from "../src/backups/index.ts";
import { can } from "../src/handler/auth.ts";
import { createHandler } from "../src/handler/index.ts";
import { defineConfig, type RoleRules } from "../src/index.ts";
import { definePlugin } from "../src/descriptor.ts";
import { image } from "../src/media/index.ts";
import { richText, renderRichText } from "../src/rich-text/index.ts";
import { beyondReach } from "../src/roles.ts";
import v from "../src/schema/index.ts";
import {
  defineFormatter,
  fitsField,
  formatterRegistry,
  parseTemplate,
  serializeTemplate,
  serializeUse,
  VARIABLES_TYPE,
  VariableResolver
} from "../src/variables/index.ts";
import { roleSchema } from "../src/handler/roles.ts";
import { migrate } from "../src/handler/db.ts";
import { defineServer, type VariablesPublished } from "../src/server/index.ts";
import { createD1, createR2, ctx } from "./helpers.ts";

const PhonePlugin = definePlugin()(() => ({
  name: "phone",
  options: {},
  formatters: [
    defineFormatter({
      name: "intl",
      label: "International",
      input: "text",
      output: "text",
      args: v.object({ country: v.optional(v.text()) }),
      format: (value: string, args) => `${args.country ? `+${args.country} ` : ""}${value.replace(/\D/g, "")}`
    })
  ],
  server: async () => ({
    default: defineServer(({ variables }) => ({
      "variables.afterPublish": input => {
        published.push(input);
      },
      // A derived field, from the text as it reads.
      "content.beforeWrite": async (input, output) => {
        if(input.type !== "page") return;
        const resolved = await variables.document(input.type, output.doc, { locale: input.locale, drafts: input.action !== "publish" });
        output.doc.excerpt = typeof resolved.title === "string" ? resolved.title.slice(0, 20) : undefined;
      }
    }))
  })
}));

/** What `variables.afterPublish` was told, in order. */
const published: VariablesPublished[] = [];

const input = {
  locales: ["en", "fr"],
  plugins: [PhonePlugin()],
  formatting: { currency: "USD" },
  variables: {
    phone: v.text({ label: "Phone" }),
    foundedYear: v.number(),
    pricingFrom: v.number({ label: "Starting price" }),
    site: v.text({ format: "url" }),
    logo: image(),
    office: v.object({
      address: v.object({ line1: v.text(), city: v.text() })
    })
  },
  collections: {
    page: {
      url: "/{slug}",
      schema: v.object({
        title: v.text({ min: 1 }),
        slug: v.text({ indexed: true }),
        link: v.optional(v.text({ format: "url" })),
        code: v.optional(v.text({ variables: false })),
        excerpt: v.optional(v.text({ variables: false })),
        since: v.optional(v.number()),
        cover: v.optional(image()),
        body: v.optional(richText())
      })
    }
  }
};
const config = defineConfig(input);

const roles: Record<string, RoleRules> = {
  editor: { "*": ["read", "write", "publish"] },
  pricer: { variables: true },
  reader: { page: ["read"] },
  nobody: { media: ["read"] }
};

function setup(site: Parameters<typeof createHandler>[0] = config, env = { DB: createD1({ roles }), MEDIA: createR2() }) {
  const vibe = createHandler(site, { dev: true, bindings: (e: typeof env) => ({ db: e.DB, storage: e.MEDIA }) });
  let token = "";
  async function api(path: string, init: RequestInit & { json?: unknown } = {}) {
    const headers = new Headers(init.headers);
    if(token) headers.set("authorization", `Bearer ${token}`);
    if(init.json !== undefined) headers.set("content-type", "application/json");
    const response = await vibe.handle(new Request(`https://site.test/_vibe${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body }), env, ctx);
    return { status: response.status, body: await response.json() as any };
  }
  async function action(name: string, input: unknown) {
    return api(`/api/actions/${name}`, { method: "POST", json: input });
  }
  return {
    env,
    vibe,
    api,
    action,
    async signIn() {
      token = (await api("/api/session", { method: "POST", json: { dev: true } })).body.token;
    }
  };
}

/** Lets `waitUntil` work finish. */
function settle() {
  return new Promise(resolve => setTimeout(resolve, 20));
}

let t: ReturnType<typeof setup>;
beforeEach(async () => {
  t = setup();
  await t.signIn();
});

async function setVariables(values: Record<string, unknown>, options: { locale?: string, publish?: boolean } = { publish: true }) {
  const result = await t.action("variables.set", { values, ...options });
  if(result.status >= 400) throw new Error(JSON.stringify(result.body));
  return result.body;
}

async function createPage(data: Record<string, unknown>, publish = true) {
  const { status, body } = await t.api("/api/documents/page", { method: "POST", json: { data: { slug: "p", ...data }, publish } });
  if(status >= 400) throw new Error(JSON.stringify(body));
  return body;
}

const { page } = config.schemas;

describe("the token syntax", () => {
  const registry = formatterRegistry(config);

  test("parses keys, formatter chains, positional and named arguments, and fallbacks", () => {
    const parts = parseTemplate("Call {{phone}} or from {{pricingFrom | currency:EUR,0 | upper ?? \"soon\"}}.", registry);
    expect(parts).toEqual([
      "Call ",
      { use: { key: "phone" }, raw: "{{phone}}" },
      " or from ",
      { use: { key: "pricingFrom", format: [{ name: "currency", args: { currency: "EUR", decimals: 0 } }, { name: "upper" }], fallback: "soon" }, raw: "{{pricingFrom | currency:EUR,0 | upper ?? \"soon\"}}" },
      "."
    ]);
    expect(parseTemplate("{{ office.address.city|truncate:length=5 }}", registry)).toEqual([
      { use: { key: "office.address.city", format: [{ name: "truncate", args: { length: 5 } }] }, raw: "{{ office.address.city|truncate:length=5 }}" }
    ]);
  });

  test("plugin formatters are named <plugin>:<name>", () => {
    expect(parseTemplate("{{phone | phone:intl:44}}", registry)).toEqual([
      { use: { key: "phone", format: [{ name: "phone:intl", args: { country: "44" } }] }, raw: "{{phone | phone:intl:44}}" }
    ]);
  });

  test("escapes, unclosed braces and non-keys stay text", () => {
    expect(parseTemplate("a \\{{phone}} b {{ not a key }} {{phone", registry)).toEqual(["a {{phone}} b {{ not a key }} {{phone"]);
  });

  test("serializes back, positionally where it can", () => {
    expect(serializeUse({ key: "pricingFrom", format: [{ name: "currency", args: { currency: "USD", decimals: 0 } }] }, registry)).toBe("{{pricingFrom | currency:USD,0}}");
    expect(serializeUse({ key: "pricingFrom", format: [{ name: "currency", args: { decimals: 2 } }], fallback: "a, b" }, registry)).toBe("{{pricingFrom | currency:decimals=2 ?? \"a, b\"}}");
    const text = "Literal \\{{x}} and {{phone | truncate:4,\"a, b\"}}";
    expect(serializeTemplate(parseTemplate(text, registry), registry)).toBe(text);
  });
});

describe("formatters", () => {
  function resolve(text: string, values: Record<string, unknown>, locale = "en") {
    return new VariableResolver(config, values as never, { locale, currency: "USD", siteName: "Acme", now: new Date("2026-06-01T12:00:00Z") }).text(text);
  }

  test("built-ins follow the locale", () => {
    expect(resolve("{{pricingFrom | currency:USD,2}}", { pricingFrom: 1234.5 })).toBe("$1,234.50");
    expect(resolve("{{pricingFrom | currency:USD,2}}", { pricingFrom: 1234.5 }, "fr")).toBe("1 234,50 $US".replace(/ /g, " ").replace(" $", " $"));
    expect(resolve("{{pricingFrom | currency}}", { pricingFrom: 89 })).toBe("$89.00");
    expect(resolve("{{foundedYear | plural:\"# year\",\"# years\"}}", { foundedYear: 1 })).toBe("1 year");
    expect(resolve("{{phone | upper | truncate:5}}", { phone: "abcdefgh" })).toBe("ABCD…");
    expect(resolve("{{global.year}} {{global.site.name}} {{global.locale}}", {})).toBe("2026 Acme en");
  });

  test("a chain only offers what fits, and checks arguments", () => {
    const registry = formatterRegistry(config);
    expect(registry.check([{ name: "upper" }], "number")).toEqual(["\"upper\" can't format a number"]);
    expect(registry.check([{ name: "currency" }, { name: "upper" }], "number")).toEqual([]);
    expect(registry.check([{ name: "truncate", args: {} }], "text")[0]).toMatch(/length/);
    expect(registry.check([{ name: "nope" }], "text")).toEqual(["Unknown formatter \"nope\""]);
    expect(registry.following("number").map(f => f.id)).toContain("currency");
  });

  test("empty values show the fallback, and reads never fail", () => {
    expect(resolve("from {{pricingFrom ?? \"$79\"}}", {})).toBe("from $79");
    expect(resolve("[{{missing ?? \"x\"}}]", {})).toBe("[x]");
    expect(resolve("{{phone | nope}}", { phone: "1" })).toBe("1");
    expect(resolve("{{pricingFrom | currency:ZZZZ}}", { pricingFrom: 3 })).toBe("3");
  });
});

describe("variables in content", () => {
  test("text fields, rich text and bound fields read the live values", async () => {
    await setVariables({ phone: "+1 555 0142", pricingFrom: 89, foundedYear: 1998 });
    const created = await createPage({
      title: "Call {{phone}}",
      since: { $var: "foundedYear" },
      code: "{{phone}}",
      body: [{ kind: "p", children: [
        { kind: "text", text: "From " },
        { kind: "var", key: "pricingFrom", format: [{ name: "currency", args: { currency: "USD", decimals: 0 } }], marks: ["bold"] },
        { kind: "text", text: " {{not a variable here}}" }
      ] }]
    });
    expect(created.issues ?? []).toEqual([]);
    // The editor works on what's stored.
    expect(created.draft.title).toBe("Call {{phone}}");

    const client = t.vibe.client(t.env);
    const doc = (await client.query(page).findById(created.id))!;
    expect(doc.title).toBe("Call +1 555 0142");
    expect(doc.since).toBe(1998);
    expect(doc.code).toBe("{{phone}}");
    expect(doc.body![0]).toEqual({ kind: "p", children: [
      { kind: "text", text: "From " },
      { kind: "text", text: "$89", marks: ["bold"] },
      { kind: "text", text: " {{not a variable here}}" }
    ] } as never);
    expect(renderRichText(doc.body)).toBe("<p>From <strong>$89</strong> {{not a variable here}}</p>");

    // Publishing a variable changes every use, with nothing else to publish.
    await setVariables({ phone: "+1 555 9999" }, {});
    expect((await client.query(page).findById(created.id))!.title).toBe("Call +1 555 0142");
    // Draft reads are the reader's: the editor sees their own unpublished values.
    const drafts = await t.api("/api/query", { method: "POST", json: { queries: [{ type: "page", op: "findById", args: { id: created.id }, drafts: true }] } });
    expect(drafts.body.results[0].title).toBe("Call +1 555 9999");
    await t.api(`/api/documents/${VARIABLES_TYPE}/variables/publish`, { method: "POST", json: {} });
    expect((await client.query(page).findById(created.id))!.title).toBe("Call +1 555 9999");
  });

  test("bound images resolve like any image", async () => {
    const upload = new FormData();
    upload.set("file", new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83, 222])], "logo.png", { type: "image/png" }));
    const asset = await t.api("/api/assets", { method: "POST", body: upload });
    expect(asset.status).toBe(201);
    await setVariables({ logo: { asset: asset.body.id, alt: "Acme" } });
    const created = await createPage({ title: "Logo", cover: { $var: "logo" } });
    const doc = (await t.vibe.client(t.env).query(page).findById(created.id))!;
    expect(doc.cover?.url).toContain(`/media/${asset.body.id}`);
  });

  test("translations share the default locale's values until they set their own", async () => {
    await setVariables({ phone: "111", office: { address: { line1: "1 Main St", city: "Springfield" } } });
    await setVariables({ "office.address.city": "Paris" }, { locale: "fr", publish: true });
    const created = await createPage({ title: "{{phone}} {{office.address.city}} {{office.address.line1}}" });
    const client = t.vibe.client(t.env);
    expect((await client.query(page).findById(created.id, { locale: "fr" }))!.title).toBe("111 Paris 1 Main St");
    expect((await client.query(page).findById(created.id))!.title).toBe("111 Springfield 1 Main St");
  });

  test("writes check keys, formatters, bindings and formats on the resolved value", async () => {
    await setVariables({ site: "https://acme.test", pricingFrom: 10, phone: "x" });
    const ok = await createPage({ title: "x", link: "{{site}}/contact" }, false);
    expect(ok.issues).toEqual([]);
    const bad = await createPage({
      title: "{{phnoe}}",
      link: "{{phone}}/contact",
      since: { $var: "phone" },
      slug: { $var: "phone" },
      body: [{ kind: "p", children: [{ kind: "var", key: "pricingFrom", format: [{ name: "upper" }] }, { kind: "var", key: "office" }] }]
    }, false);
    expect(bad.issues.map((i: any) => `${i.path.join(".")}: ${i.message}`).sort()).toEqual([
      "body.0.children.0: \"upper\" can't format a number",
      "body.0.children.1: “office” is an object, which can only be bound to a whole field",
      "link: Must be a URL",
      "since: “phone” is text, which doesn't fit this field",
      "slug: Fields that are indexed or unique can't be bound to a variable, since filtering would see the binding",
      // An unknown variable reads as nothing, which leaves the title empty.
      "title: Required",
      "title: Unknown variable “phnoe”. Did you mean “phone”?"
    ]);
    const publish = await t.api(`/api/documents/page/${bad.id}/publish`, { method: "POST", json: {} });
    expect(publish.status).toBe(422);
  });

  test("usage counts, blast radius and unknown variables", async () => {
    await setVariables({ phone: "1", pricingFrom: 5 });
    await createPage({ title: "{{phone}}", since: { $var: "pricingFrom" } });
    await createPage({ title: "Price {{pricingFrom | currency}}" });
    await createPage({ title: "Oops {{phnoe}}" }, false);
    const usage = await t.action("variables.usage", { keys: ["pricingFrom"] });
    expect(usage.status).toBe(200);
    expect(usage.body.variables).toEqual({ phone: { documents: 1, live: 1 }, pricingFrom: { documents: 2, live: 2 } });
    expect(usage.body.affected).toHaveLength(2);
    expect(usage.body.unknown).toEqual([expect.objectContaining({ key: "phnoe", suggestion: "phone", path: "title", live: false })]);
  });

  test("the usage index follows edits, deletes and config changes", async () => {
    await setVariables({ phone: "1", pricingFrom: 5 });
    const first = await createPage({ title: "{{phone}}" });
    const second = await createPage({ title: "{{pricingFrom}}" });
    expect((await t.action("variables.usage", {})).body.variables).toEqual({ phone: { documents: 1, live: 1 }, pricingFrom: { documents: 1, live: 1 } });

    // An unpublished edit counts, but not as live; publishing it drops the old use.
    await t.api(`/api/documents/page/${first.id}`, { method: "PUT", json: { data: { slug: "p", title: "{{pricingFrom}} now" } } });
    expect((await t.action("variables.usage", {})).body.variables).toEqual({
      phone: { documents: 1, live: 1 },
      pricingFrom: { documents: 2, live: 1 }
    });
    await t.api(`/api/documents/page/${first.id}/publish`, { method: "POST", json: {} });
    await t.api(`/api/documents/page/${second.id}`, { method: "DELETE" });
    expect((await t.action("variables.usage", {})).body.variables).toEqual({ pricingFrom: { documents: 1, live: 1 } });

    // Taking a variable out of the config turns its uses into unknown ones, without anything being written.
    const { phone: _phone, ...rest } = input.variables;
    const changed = defineConfig({ ...input, variables: rest });
    await createPage({ title: "Call {{pricingFrom}}" });
    const later = createHandler(changed, { dev: true, bindings: (e: typeof t.env) => ({ db: e.DB, storage: e.MEDIA }) });
    const token = (await (await later.handle(new Request("https://site.test/_vibe/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dev: true }) }), t.env, ctx)).json() as { token: string }).token;
    await t.api(`/api/documents/page/${first.id}`, { method: "PUT", json: { data: { slug: "p", title: "{{phone}} again" } } });
    const response = await later.handle(new Request("https://site.test/_vibe/api/actions/variables.usage", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: "{}" }), t.env, ctx);
    const usage = await response.json() as any;
    expect(usage.unknown).toEqual([expect.objectContaining({ key: "phone", path: "title", live: false, id: first.id })]);
    expect(usage.variables.pricingFrom).toEqual({ documents: 2, live: 2 });
  });

  test("the usage index gets through sites bigger than one round", async () => {
    await setVariables({ phone: "1" });
    for(let i = 0; i < 120; i++) await createPage({ title: i % 2 ? "{{phone}}" : "Plain", slug: `p${i}` });
    expect((await t.action("variables.usage", {})).body.variables.phone).toEqual({ documents: 60, live: 60 });
    // Nothing is left marked for re-indexing afterwards.
    const { results } = await t.env.DB.prepare("SELECT count(*) AS n FROM vibe_variable_stale").all();
    expect((results[0] as { n: number }).n).toBe(0);
  });

  test("a live field a variable's new value breaks is reported, and still reads", async () => {
    await setVariables({ phone: "https://acme.test" });
    const created = await createPage({ title: "x", link: "{{phone}}/contact" });
    expect((await t.action("variables.usage", {})).body.problems).toEqual([]);
    await setVariables({ phone: "not a url" });
    const usage = await t.action("variables.usage", {});
    expect(usage.body.problems).toEqual([expect.objectContaining({ id: created.id, path: "link", message: "Must be a URL", live: true })]);
    const read = await t.api("/api/query", { method: "POST", json: { queries: [{ type: "page", op: "findById", args: { id: created.id } }] } });
    expect(read.body.results[0].link).toBe("not a url/contact");
  });

  test("publishing variables tells plugins which keys changed and which live pages show them", async () => {
    await setVariables({ phone: "1", pricingFrom: 5, office: { address: { city: "Lyon" } } });
    await createPage({ title: "{{phone}}", slug: "contact" });
    await createPage({ title: "{{office.address.city}}", slug: "about" });
    await createPage({ title: "{{phone}} draft", slug: "draft" }, false);
    await settle();
    published.length = 0;

    await setVariables({ phone: "2" });
    await settle();
    expect(published).toEqual([{
      changed: ["phone"],
      affected: [{ type: "page", id: expect.any(String), locale: "en", url: "/contact", keys: ["phone"] }]
    }]);

    // A draft change isn't live: nothing to tell.
    published.length = 0;
    await setVariables({ phone: "3" }, {});
    await settle();
    expect(published).toEqual([]);

    // Publishing takes the earlier draft value along with the new one.
    await setVariables({ office: { address: { city: "Paris" } } });
    await settle();
    expect(published[0]!.changed).toEqual(["office.address.city", "phone"]);
    expect(published[0]!.affected.map(entry => entry.url).sort()).toEqual(["/about", "/contact"]);
  });

  test("hooks can read a document's variables filled in", async () => {
    await setVariables({ phone: "+1 555 0142" });
    const created = await createPage({ title: "Call {{phone}} today" });
    const stored = await t.api(`/api/documents/page/${created.id}`);
    expect(stored.body.draft.excerpt).toBe("Call +1 555 0142 tod");
  });

  test("a renamed key's uses and value move to the new name", async () => {
    // Written while the config called it `phoneNumber`.
    const before = setup(defineConfig({ ...input, variables: { ...input.variables, phoneNumber: v.text() } }), t.env);
    await before.signIn();
    await before.action("variables.set", { values: { phoneNumber: "+1 555 0142" }, publish: true });
    const live = (await before.api("/api/documents/page", { method: "POST", json: { data: { slug: "a", title: "Call {{phoneNumber | upper}} now" }, publish: true } })).body;
    const draft = (await before.api("/api/documents/page", { method: "POST", json: { data: { slug: "b", title: "Draft", body: [{ kind: "p", children: [{ kind: "var", key: "phoneNumber" }] }] } } })).body;
    expect((await t.action("variables.usage", {})).body.unknown.map((use: any) => use.key)).toEqual(["phoneNumber", "phoneNumber"]);

    const dry = await t.action("variables.rename", { from: "phoneNumber", to: "phone", dryRun: true });
    expect(dry.body.changed.map((doc: any) => [doc.id, doc.published])).toEqual(expect.arrayContaining([[live.id, true], [draft.id, false]]));
    expect((await t.action("variables.usage", {})).body.unknown).toHaveLength(2);

    const done = await t.action("variables.rename", { from: "phoneNumber", to: "phone" });
    expect(done.status).toBe(200);
    expect(done.body.changed).toHaveLength(2);
    expect(done.body.skipped).toEqual([]);
    expect(done.body.values).toEqual([{ locale: "en", published: true }]);
    const usage = (await t.action("variables.usage", {})).body;
    expect(usage.unknown).toEqual([]);
    expect(usage.variables.phone).toEqual({ documents: 2, live: 1 });
    const read = await t.api("/api/query", { method: "POST", json: { queries: [{ type: "page", op: "findById", args: { id: live.id } }] } });
    expect(read.body.results[0].title).toBe("Call +1 555 0142 now");
    expect((await t.api(`/api/documents/page/${draft.id}`)).body.draft.body[0].children[0].key).toBe("phone");
    expect((await t.action("variables.rename", { from: "phoneNumber", to: "nope" })).status).toBe(400);
  });

  test("list, get and resolve", async () => {
    await setVariables({ pricingFrom: 89, office: { address: { city: "Lyon" } } });
    const list = await t.action("variables.list", {});
    expect(list.status).toBe(200);
    const keys = list.body.variables.map((row: any) => row.key);
    expect(keys).toContain("office.address.city");
    expect(keys).toContain("global.year");
    expect(list.body.variables.find((row: any) => row.key === "office").kind).toBeNull();
    expect(list.body.formatters.map((f: any) => f.name)).toContain("phone:intl");
    const city = await t.action("variables.get", { key: "office.address.city" });
    expect(city.body.value).toBe("Lyon");
    const missing = await t.action("variables.get", { key: "ofice" });
    expect(missing.status).toBe(404);
    const resolved = await t.action("variables.resolve", { text: "From {{pricingFrom | currency:USD,0}}" });
    expect(resolved.body.text).toBe("From $89");
    expect((await t.action("variables.set", { values: { "global.year": 1 } })).status).toBe(400);
  });
});

describe("binding", () => {
  test("a file variable fits only fields that take its kind of file", () => {
    expect(fitsField(image(), image())).toBe(true);
    expect(fitsField(v.asset(), image())).toBe(true);
    expect(fitsField(v.asset({ accept: ["application/pdf"] }), image())).toBe(false);
    expect(fitsField(image(), v.asset())).toBe(false);
  });
});

describe("permissions", () => {
  const access = { config, roles: { map: roles } };
  function as(...names: string[]) {
    return { sub: "u", roles: names };
  }

  test("a separate rule sets variables; anyone who reads content can read them", () => {
    expect(can(access, as("pricer"), { action: "write", type: VARIABLES_TYPE })).toBe(true);
    expect(can(access, as("pricer"), { action: "publish", type: VARIABLES_TYPE })).toBe(true);
    expect(can(access, as("pricer"), { action: "write", type: "page" })).toBe(false);
    expect(can(access, as("editor"), { action: "write", type: VARIABLES_TYPE })).toBe(false);
    expect(can(access, as("reader"), { action: "read", type: VARIABLES_TYPE })).toBe(true);
    expect(can(access, as("nobody"), { action: "read", type: VARIABLES_TYPE })).toBe(false);
  });

  test("the variables type isn't a content type on the Roles page", () => {
    expect(roleSchema(config).types.map(type => type.name)).toEqual(["page"]);
    expect(beyondReach({ variables: true }, [{ "*": ["read"] }], roleSchema(config))).toEqual(["setting variables"]);
  });

  test("names are checked", () => {
    expect(() => defineConfig({ collections: {}, variables: { global: v.text() } })).toThrow("reserved");
    expect(() => defineConfig({ collections: {}, variables: { "bad-name": v.text() } })).toThrow("letters");
  });
});

describe("the variables document", () => {
  test("is always one document, under a fixed ID, and stays out of search and the type list", async () => {
    const created = await t.api(`/api/documents/${VARIABLES_TYPE}`, { method: "POST", json: { data: { phone: "1" } } });
    expect(created.status).toBe(201);
    expect(created.body.id).toBe("variables");
    const other = await t.api(`/api/documents/${VARIABLES_TYPE}`, { method: "POST", json: { id: "other", data: { phone: "2" } } });
    expect(other.status).toBe(400);
    const types = await t.action("schema.list", {});
    expect(types.body.types.map((type: any) => type.type)).toEqual(["page"]);
    expect((await t.action("schema.get", { type: VARIABLES_TYPE })).status).toBe(200);
  });
});

describe("the usage triggers", () => {
  test("are installed once, not on every boot, and come back if one is lost", async () => {
    const db = createD1();
    const written: string[] = [];
    const prepare = db.prepare.bind(db);
    db.prepare = ((sql: string) => {
      if(/^\s*(CREATE|DROP) TRIGGER/i.test(sql) && sql.includes("vibe_variable_stale")) written.push(sql);
      return prepare(sql);
    }) as typeof db.prepare;
    await migrate(db, config);
    expect(written.filter(sql => sql.startsWith("CREATE"))).toHaveLength(6);
    written.length = 0;
    await migrate(db, config);
    expect(written).toEqual([]);
    await prepare("DROP TRIGGER vibe_variable_stale_branches_update").run();
    await migrate(db, config);
    expect(written.filter(sql => sql.startsWith("CREATE"))).toHaveLength(6);
    const { results } = await prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'vibe_variable_stale_%'").all();
    expect((results[0] as { n: number }).n).toBe(6);
  });
});

describe("backups", () => {
  test("a snapshot carries the variables, and restored content reads them", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "vibe-variables-"));
    try {
      await setVariables({ phone: "+1 555 0142" });
      await createPage({ title: "Call {{phone}}" });
      const target = setup();
      const sites = [{ origin: "https://site.test", env: t.env, vibe: t.vibe }, { origin: "https://copy.test", env: target.env, vibe: target.vibe }];
      const network = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        const site = sites.find(s => request.url.startsWith(s.origin))!;
        return site.vibe.handle(request, site.env, ctx);
      }) as typeof fetch;
      async function connect(origin: string) {
        const response = await network(`${origin}/_vibe/api/session`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dev: true }) });
        const { token } = await response.json() as { token: string };
        return httpCaller({ url: origin, token, fetch: network });
      }
      const store = folderStore(dir);
      const taken = await takeSnapshot({ call: await connect("https://site.test"), store, fetch: network });
      expect(taken.manifest.types[VARIABLES_TYPE]?.documents).toBe(1);
      await restoreSnapshot({ call: await connect("https://copy.test"), store, fetch: network, path: taken.path });
      await target.signIn();
      expect((await target.action("variables.get", { key: "phone" })).body.published).toBe("+1 555 0142");
      const read = await target.api("/api/query", { method: "POST", json: { queries: [{ type: "page", op: "findMany", args: {} }] } });
      expect(read.body.results[0].map((doc: any) => doc.title)).toEqual(["Call +1 555 0142"]);
      expect((await target.action("variables.usage", {})).body.variables).toEqual({ phone: { documents: 1, live: 1 } });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
