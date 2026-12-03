import { beforeEach, describe, expect, test } from "bun:test";
import { createHandler } from "../src/handler/index.ts";
import { calls, config } from "./fixture.ts";
import { resetHandler, t } from "./handler-fixtures.ts";
import { ctx, png } from "./helpers.ts";

beforeEach(resetHandler);

describe("plugin actions", () => {
  test("run by name over REST, namespaced, for signed-in users only", async () => {
    const echoed = await t.api("/api/actions/audit.echo", { method: "POST", json: { text: "hi" } });
    expect(echoed.body).toEqual({ text: "hi", tag: "t" });
    expect((await t.api("/api/actions/audit.touch", { method: "POST", json: {} })).body).toEqual({ touched: true });
    expect(calls).toContain("touch");
    expect((await t.api("/api/actions/echo", { method: "POST", json: { text: "hi" } })).status).toBe(404);
    expect((await t.api("/api/actions/audit.echo", { method: "POST", json: { text: 1 } })).status).toBe(400);

    t.setToken("");
    expect((await t.api("/api/actions/audit.echo", { method: "POST", json: { text: "hi" } })).status).toBe(401);
  });

  test("an action reads an uploaded file through the engine", async () => {
    const form = new FormData();
    form.set("file", new File(["one two  three\nfour"], "notes.txt", { type: "text/plain" }));
    const asset = (await t.api("/api/assets", { method: "POST", body: form })).body;
    const counted = await t.api("/api/actions/audit.words", { method: "POST", json: { asset: asset.id } });
    expect(counted.body).toMatchObject({ name: "notes.txt", words: 4 });
    expect(counted.body.type).toStartWith("text/plain");

    expect((await t.api("/api/actions/audit.words", { method: "POST", json: { asset: asset.id, maxBytes: 5 } })).status).toBe(413);
    expect((await t.api("/api/actions/audit.words", { method: "POST", json: { asset: "nope" } })).status).toBe(404);

    // Streaming has no limit to trip over: the chunks add up to the whole file.
    const streamed = await t.api("/api/actions/audit.streamedBytes", { method: "POST", json: { asset: asset.id } });
    expect(streamed.body).toMatchObject({ bytes: 19, size: 19 });
    expect(streamed.body.chunks).toBeGreaterThan(0);
    expect((await t.api("/api/actions/audit.streamedBytes", { method: "POST", json: { asset: "nope" } })).status).toBe(404);
  });

  test("inputs from other schema libraries work", async () => {
    expect((await t.api("/api/actions/audit.shout", { method: "POST", json: { word: "hi" } })).body).toEqual({ shouted: "HI" });
    expect((await t.api("/api/actions/audit.shout", { method: "POST", json: { word: 1 } })).status).toBe(400);
  });

  test("the listing says which are tools for agents", async () => {
    const { body } = await t.api("/api/actions");
    const byName = Object.fromEntries(body.actions.map((action: { name: string }) => [action.name, action]));
    expect(byName["audit.echo"]).toMatchObject({ mcp: true, plugin: "audit", annotations: { readOnly: true } });
    expect(byName["audit.touch"]).toMatchObject({ mcp: false, plugin: "audit" });
    expect(byName["documents.list"].mcp).toBe(true);
    expect(byName["documents.list"].plugin).toBeUndefined();
    expect(body.instructions).toEqual({ audit: "Use echo to check the connection." });
    expect(byName["audit.shout"].input.properties.word).toEqual({ type: "string" });

    t.setToken("");
    const anonymous = await t.api("/api/actions");
    expect(anonymous.body.actions.some((action: { plugin?: string }) => action.plugin)).toBe(false);
    expect(anonymous.body.instructions).toBeUndefined();
  });
});

describe("actions", () => {
  test("every action is listed with its input schema", async () => {
    const { body } = await t.api("/api/actions");
    const names = body.actions.map((a: { name: string }) => a.name);
    expect(names).toContain("documents.create");
    const upload = body.actions.find((a: { name: string }) => a.name === "assets.upload");
    expect(upload.input.properties.file).toEqual({ type: "string", format: "binary", contentEncoding: "binary" });
    expect(upload.input.required).toEqual(["file"]);
  });

  test("any action runs by name, with the same results as its REST route", async () => {
    const created = await t.api("/api/actions/documents.create", { method: "POST", json: { type: "author", data: { name: "Ada" } } });
    expect(created.status).toBe(200);
    expect(created.body.status).toBe("draft");
    const fetched = await t.api(`/api/documents/author/${created.body.id}`);
    expect(fetched.body.draft).toEqual({ name: "Ada" });
    expect((await t.api("/api/actions/documents.nope", { method: "POST", json: {} })).status).toBe(404);
  });

  test("input is validated before the action runs, and errors carry a code", async () => {
    const missing = await t.api("/api/actions/documents.create", { method: "POST", json: { data: {} } });
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe("BAD_REQUEST");
    expect(missing.body.data.issues[0].path).toEqual(["type"]);
    const unknown = await t.api("/api/documents/nope/x");
    expect(unknown.body).toEqual({ error: "Document not found", code: "NOT_FOUND", defined: true });
    expect(missing.body.defined).toBe(true);
  });

  test("failures an action declares arrive as defined oRPC errors, platform failures don't", async () => {
    const { createActionClient, httpCaller } = await import("../src/actions/client.ts");
    const { isActionError } = await import("../src/actions/errors.ts");
    const { isDefinedError, safe } = await import("@orpc/client");
    const token = (await t.api("/api/session", { method: "POST", json: { dev: true } })).body.token as string;
    const actions = createActionClient<import("../src/actions/core.ts").CoreActions>(httpCaller({
      url: "https://site.test",
      token,
      fetch: ((input: RequestInfo | URL, init?: RequestInit) => t.vibe.handle(new Request(input, init), t.env, ctx)) as typeof fetch
    }));
    const { error, definedError } = await safe(actions.documents.get({ type: "author", id: "nope" }));
    expect(isDefinedError(error)).toBe(true);
    expect(definedError?.code).toBe("NOT_FOUND");
    expect(isActionError(error)).toBe(true);

    const gateway = createActionClient<import("../src/actions/core.ts").CoreActions>(httpCaller({ url: "https://site.test", token, fetch: (async () => new Response("Bad gateway", { status: 502 })) as unknown as typeof fetch }));
    const failed = await safe(gateway.schema.list());
    expect(failed.error).toMatchObject({ code: "SERVICE_UNAVAILABLE", data: { retry: true } });
    expect(isDefinedError(failed.error)).toBe(false);
  });

  test("action routes are never cached, and query strings are converted by the action's schema", async () => {
    const token = (await t.api("/api/session", { method: "POST", json: { dev: true } })).body.token as string;
    const response = await t.vibe.handle(new Request("https://site.test/_vibe/api/documents/author?limit=1&offset=0", { headers: { authorization: `Bearer ${token}` } }), t.env, ctx);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toContain("application/json");
    expect((await t.api("/api/documents/author?limit=abc")).status).toBe(400);
  });

  test("reference checks work for long IDs and treat wildcard characters literally", async () => {
    const { createActionClient, httpCaller } = await import("../src/actions/client.ts");
    const { safe } = await import("@orpc/client");
    const token = (await t.api("/api/session", { method: "POST", json: { dev: true } })).body.token as string;
    const actions = createActionClient<import("../src/actions/core.ts").CoreActions>(httpCaller({
      url: "https://site.test",
      token,
      fetch: ((input: RequestInfo | URL, init?: RequestInit) => t.vibe.handle(new Request(input, init), t.env, ctx)) as typeof fetch
    }));

    // D1 caps LIKE patterns at 50 bytes; an ID this long used to fail the check and block deleting.
    const longId = "author-how-far-in-advance-should-i-book-my-move-with-us";
    const long = await actions.documents.create({ type: "author", id: longId, data: { name: "Long" }, publish: true });
    const post = await actions.documents.create({ type: "post", data: { title: "One", slug: "one", tags: [], layout: "default", author: long.id } });
    expect(await actions.documents.references({ type: "author", id: longId })).toEqual({ references: [{ id: post.id, type: "post", locale: "en" }] });
    const blocked = await safe(actions.documents.delete({ type: "author", id: longId }));
    expect(blocked.definedError?.code).toBe("CONFLICT");

    // `_` is a literal: a document pointing at "ab-c" doesn't reference "ab_c".
    await actions.documents.create({ type: "author", id: "ab-c", data: { name: "Dash" }, publish: true });
    await actions.documents.create({ type: "post", data: { title: "Two", slug: "two", tags: [], layout: "default", author: "ab-c" } });
    await actions.documents.create({ type: "author", id: "ab_c", data: { name: "Underscore" }, publish: true });
    expect((await actions.documents.references({ type: "author", id: "ab_c" })).references).toEqual([]);
    await actions.documents.delete({ type: "author", id: "ab_c" });
  });

  test("declared errors carry typed data", async () => {
    const { createActionClient, httpCaller } = await import("../src/actions/client.ts");
    const { safe } = await import("@orpc/client");
    const token = (await t.api("/api/session", { method: "POST", json: { dev: true } })).body.token as string;
    const actions = createActionClient<import("../src/actions/core.ts").CoreActions>(httpCaller({
      url: "https://site.test",
      token,
      fetch: ((input: RequestInfo | URL, init?: RequestInit) => t.vibe.handle(new Request(input, init), t.env, ctx)) as typeof fetch
    }));
    const author = await actions.documents.create({ type: "author", data: { name: "Ada" }, publish: true });
    const post = await actions.documents.create({ type: "post", data: { title: "One", slug: "one", tags: [], layout: "default", author: author.id } });

    // Someone else saved since: the conflict says when.
    const stale = await safe(actions.documents.update({ type: "author", id: author.id, data: { name: "Grace" }, baseUpdatedAt: 1 }));
    expect(stale.definedError?.code).toBe("CONFLICT");
    if(stale.definedError?.code === "CONFLICT") expect(stale.definedError.data?.updatedAt).toBeNumber();

    // A document others point at can't be deleted: the conflict lists who.
    const referenced = await safe(actions.documents.delete({ type: "author", id: author.id }));
    expect(referenced.definedError?.code).toBe("CONFLICT");
    if(referenced.definedError?.code === "CONFLICT") expect(referenced.definedError.data?.references).toEqual([{ id: post.id, type: "post", locale: "en" }]);

    // Publishing an invalid draft is refused with the issues.
    const draft = await actions.documents.create({ type: "post", data: { title: "", slug: "Bad Slug", tags: [], layout: "default" } });
    const invalid = await safe(actions.documents.publish({ type: "post", id: draft.id }));
    expect(invalid.definedError?.code).toBe("UNPROCESSABLE_CONTENT");
    if(invalid.definedError?.code === "UNPROCESSABLE_CONTENT") expect(invalid.definedError.data?.issues?.map(issue => issue.path[0])).toContain("title");

    // Input that fails its schema is a BAD_REQUEST with the issues.
    const bad = await safe(actions.documents.get({ type: 5 as never, id: "x" }));
    expect(bad.definedError?.code).toBe("BAD_REQUEST");
    if(bad.definedError?.code === "BAD_REQUEST") expect(bad.definedError.data?.issues?.[0]?.path).toEqual(["type"]);
  });

  test("content types are described as JSON Schema", async () => {
    const list = await t.api("/api/schema");
    expect(list.body.types.map((x: { type: string }) => x.type)).toEqual(["author", "post"]);
    const post = await t.api("/api/schema/post");
    expect(post.body.title).toBe("post");
    expect(post.body.properties.layout.enum).toEqual(["default", "wide"]);
  });
});

describe("mcp", () => {
  let id = 0;
  async function mcp(method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
    const response = await t.vibe.handle(
      new Request("https://site.test/_vibe/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params })
      }),
      t.env,
      ctx
    );
    return { status: response.status, body: response.status === 202 ? null : await response.json() as any };
  }

  test("initializes and lists every action as a tool", async () => {
    const init = await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.body.result.protocolVersion).toBe("2025-06-18");
    expect(init.body.result.capabilities.tools).toBeDefined();
    const { body } = await mcp("tools/list");
    const tools = Object.fromEntries(body.result.tools.map((tool: { name: string }) => [tool.name, tool]));
    expect(tools.documents_create.inputSchema.type).toBe("object");
    expect(tools.trash_purge.annotations.destructiveHint).toBe(true);
    expect(tools.documents_list.annotations.readOnlyHint).toBe(true);
    expect(tools.assets_upload.inputSchema.properties.file.required).toEqual(["name", "base64"]);
  });

  test("plugin actions are tools only when they opt in", async () => {
    const init = await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.body.result.instructions).toContain("audit plugin:\nUse echo to check the connection.");
    const names = (await mcp("tools/list")).body.result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toContain("audit_echo");
    expect(names).not.toContain("audit_touch");
    const echoed = await mcp("tools/call", { name: "audit_echo", arguments: { text: "hi" } });
    expect(echoed.body.result.structuredContent).toEqual({ text: "hi", tag: "t" });
    expect((await mcp("tools/call", { name: "audit_touch", arguments: {} })).body.error.code).toBe(-32602);
  });

  test("a plugin action with another schema library is a tool with its schema", async () => {
    const tools = Object.fromEntries((await mcp("tools/list")).body.result.tools.map((tool: { name: string }) => [tool.name, tool]));
    expect(tools.audit_shout.inputSchema.properties.word).toEqual({ type: "string" });
    const shouted = await mcp("tools/call", { name: "audit_shout", arguments: { word: "hi" } });
    expect(shouted.body.result.structuredContent).toEqual({ shouted: "HI" });
    expect((await mcp("tools/call", { name: "audit_shout", arguments: { word: 1 } })).body.result.content[0].text).toStartWith("[BAD_REQUEST]");
  });

  test("tools run actions and report failures as tool errors", async () => {
    const schema = await mcp("tools/call", { name: "schema_get", arguments: { type: "post" } });
    expect(schema.body.result.structuredContent.properties.title.maxLength).toBe(120);

    const created = await mcp("tools/call", { name: "documents_create", arguments: { type: "post", data: { title: "From an agent", slug: "agent", tags: [], layout: "default" } } });
    const doc = created.body.result.structuredContent;
    expect(doc.status).toBe("draft");

    const bad = await mcp("tools/call", { name: "documents_update", arguments: { type: "post", id: doc.id, data: { title: "" }, publish: true } });
    expect(bad.body.result.isError).toBe(true);
    expect(bad.body.result.content[0].text).toStartWith("[UNPROCESSABLE_CONTENT]");

    const invalid = await mcp("tools/call", { name: "documents_get", arguments: { id: doc.id } });
    expect(invalid.body.result.content[0].text).toStartWith("[BAD_REQUEST] type:");

    expect((await mcp("tools/call", { name: "nope" })).body.error.code).toBe(-32602);
  });

  test("files arrive base64-encoded", async () => {
    const base64 = btoa(String.fromCharCode(...png(20, 10)));
    const { body } = await mcp("tools/call", { name: "assets_upload", arguments: { file: { name: "tiny.png", base64 } } });
    const asset = body.result.structuredContent;
    expect(asset.mime).toBe("image/png");
    expect(asset.meta).toEqual({ width: 20, height: 10 });
  });

  test("notifications get no reply; other origins and anonymous production requests are refused", async () => {
    const note = await t.vibe.handle(
      new Request("https://site.test/_vibe/api/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) }),
      t.env,
      ctx
    );
    expect(note.status).toBe(202);
    expect((await mcp("ping", {}, { origin: "https://evil.test" })).status).toBe(403);

    const production = createHandler(config, { dev: false, bindings: (e: typeof t.env) => ({ db: e.DB, storage: e.MEDIA }) });
    const anonymous = await production.handle(
      new Request("https://site.test/_vibe/api/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) }),
      t.env,
      ctx
    );
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("www-authenticate")).toBe("Bearer");
  });
});
