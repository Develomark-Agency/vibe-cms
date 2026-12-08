import { describe, expect, test } from "bun:test";
import { createHandler } from "../src/handler/index.ts";
import { migrate } from "../src/handler/db.ts";
import { RedirectStore } from "../src/handler/redirects.ts";
import { RoleStore } from "../src/handler/roles.ts";
import type { D1 } from "../src/handler/platform.ts";
import { config } from "./fixture.ts";
import { createD1, ctx } from "./helpers.ts";

/**
 * On Workers a promise settles only in the request that created it: when that request ends first, anything
 * another request awaited on it fails. These tests model the stranded request as one whose database calls
 * never answer, and check that a later request doesn't wait on its work.
 */

/** A D1 whose calls hang while `stalled`, like I/O belonging to a request that has ended. */
function stallable(db: D1) {
  const control = { stalled: false };
  const targets = new WeakMap<object, object>();
  function hang() {
    return new Promise<never>(() => {});
  }
  function wrap<T extends object>(target: T): T {
    const proxy = new Proxy(target, {
      get(object, prop) {
        const value = Reflect.get(object, prop);
        if(typeof value !== "function") return value;
        return (...args: unknown[]) => {
          if(prop === "prepare" || prop === "bind") return wrap(value.apply(object, args));
          if(control.stalled) return hang();
          // A batch takes statements: hand the real ones over.
          if(prop === "batch") return value.call(object, (args[0] as object[]).map(s => targets.get(s) ?? s));
          return value.apply(object, args);
        };
      }
    });
    targets.set(proxy, target);
    return proxy;
  }
  return { db: wrap(db as object) as D1, control };
}

/** Whether a promise settles within a moment. */
async function settles(promise: Promise<unknown>): Promise<boolean> {
  return Promise.race([promise.then(() => true, () => true), new Promise<boolean>(resolve => setTimeout(() => resolve(false), 500))]);
}

describe("work started by a request that never finishes", () => {
  test("a later request inits for itself instead of waiting on the stranded init", async () => {
    const { db, control } = stallable(createD1());
    const env = { DB: db, VIBE_ORG: "https://hub.test" };
    const vibe = createHandler(config, { dev: true, bindings: (e: typeof env) => ({ db: e.DB }) });
    function get() {
      return vibe.handle(new Request("https://site.test/_vibe/api/config"), env, ctx as never);
    }

    control.stalled = true;
    const stranded = get();
    await new Promise(resolve => setTimeout(resolve, 10));
    control.stalled = false;

    const later = get();
    expect(await settles(later)).toBe(true);
    expect((await later).status).toBeLessThan(500);
    expect(await settles(stranded)).toBe(false);
  });

  test("redirect rules reload for a later request", async () => {
    const { db, control } = stallable(createD1());
    await migrate(db, config);
    const store = new RedirectStore(db, "/_vibe");

    control.stalled = true;
    void store.current(1);
    control.stalled = false;
    expect(await settles(store.current(2))).toBe(true);
  });

  test("an older reload finishing late doesn't replace a newer one", async () => {
    const d1 = createD1();
    await migrate(d1, config);
    const store = new RedirectStore(d1, "/_vibe");
    const newer = await store.current(2);
    await store.current(1);
    expect(await store.current(3)).toBe(newer);
  });

  test("roles reload for a later request", async () => {
    const { db, control } = stallable(createD1());
    await migrate(db, config);
    const roles = new RoleStore(db);

    control.stalled = true;
    void roles.refresh(true);
    // Drizzle sends its query a tick later.
    await new Promise(resolve => setTimeout(resolve, 10));
    control.stalled = false;
    expect(await settles(roles.refresh())).toBe(true);
  });
});
