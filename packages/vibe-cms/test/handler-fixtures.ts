import { createHandler } from "../src/handler/index.ts";
import { calls, config, roles } from "./fixture.ts";
import { createD1, createR2, ctx } from "./helpers.ts";

/** A dev-mode handler over in-memory D1 and R2, with an `api` helper that sends the signed-in token. */
export function setup() {
  const env = { DB: createD1({ roles }), MEDIA: createR2(), VIBE_ORG: "https://hub.test" };
  const vibe = createHandler(config, {
    dev: true,
    bindings: (e: typeof env) => ({ db: e.DB, storage: e.MEDIA })
  });
  let token = "";
  async function api(path: string, init: RequestInit & { json?: unknown } = {}) {
    const headers = new Headers(init.headers);
    if(token) headers.set("authorization", `Bearer ${token}`);
    if(init.json !== undefined) headers.set("content-type", "application/json");
    const response = await vibe.handle(
      new Request(`https://site.test/_vibe${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body }),
      env,
      ctx
    );
    return { status: response.status, body: await response.json() as any };
  }
  async function signIn() {
    const { body } = await api("/api/session", { method: "POST", json: { dev: true } });
    token = body.token;
  }
  return { env, vibe, api, signIn, setToken: (t: string) => (token = t) };
}

/** The current test's handler; `resetHandler` (a `beforeEach`) replaces it with a fresh, signed-in one. */
export let t: ReturnType<typeof setup>;

export async function resetHandler() {
  calls.length = 0;
  t = setup();
  await t.signIn();
}

export async function createAuthor(name = "Ada") {
  const { body } = await t.api("/api/documents/author", { method: "POST", json: { data: { name }, publish: true } });
  return body.id as string;
}

export async function createPost(data: Record<string, unknown>, publish = true) {
  const { status, body } = await t.api("/api/documents/post", {
    method: "POST",
    json: { data: { tags: [], layout: "default", ...data }, publish }
  });
  if(status >= 400) throw new Error(JSON.stringify(body));
  return body;
}
