import { beforeEach, describe, expect, test } from "bun:test";
import { config } from "./fixture.ts";
import { createPost, resetHandler, t } from "./handler-fixtures.ts";
import { ctx, png } from "./helpers.ts";

const { post } = config.schemas;

beforeEach(resetHandler);

describe("media", () => {
  test("upload, validation against the field, and resolution in queries", async () => {
    async function upload(bytes: Uint8Array<ArrayBuffer>, field?: string) {
      const form = new FormData();
      form.set("file", new File([bytes], "cover.png", { type: "image/png" }));
      if(field) {
        form.set("type", "post");
        form.set("field", field);
      }
      return t.api("/api/assets", { method: "POST", body: form });
    }
    const small = await upload(png(50, 50), "cover");
    expect(small.status).toBe(422);
    expect(small.body.error).toMatch(/at least 100px/);

    const big = await upload(png(1200, 600), "cover");
    expect(big.status).toBe(201);
    expect(big.body.meta).toEqual({ width: 1200, height: 600 });

    await createPost({ title: "Pic", slug: "pic", cover: { asset: big.body.id, alt: "A picture" } });
    const live = await t.vibe.client(t.env).query(post).findFirst();
    expect(live?.cover?.url).toBe(`/_vibe/media/${big.body.id}.png`);
    expect(live?.cover?.width).toBe(1200);
    expect(live?.cover?.alt).toBe("A picture");

    const served = await t.vibe.handle(new Request(`https://site.test${live!.cover!.url}`), t.env, ctx);
    expect(served.headers.get("content-type")).toBe("image/png");

    const inUse = await t.api(`/api/assets/${big.body.id}`, { method: "DELETE" });
    expect(inUse.status).toBe(409);
  });

  test("an image's default focal point reaches every use without its own", async () => {
    const form = new FormData();
    form.set("file", new File([png(1200, 600)], "cover.png", { type: "image/png" }));
    const { body: asset } = await t.api("/api/assets", { method: "POST", body: form });
    await createPost({ title: "Default", slug: "default", cover: { asset: asset.id, alt: "A" } });
    await createPost({ title: "Own", slug: "own", cover: { asset: asset.id, alt: "B", focal: { x: 0.1, y: 0.2 } } });
    async function covers() {
      return Object.fromEntries((await t.vibe.client(t.env).query(post).findMany()).map(p => [p.slug, p.cover?.focal]));
    }
    expect(await covers()).toEqual({ default: undefined, own: { x: 0.1, y: 0.2 } });

    const set = await t.api(`/api/assets/${asset.id}`, { method: "PATCH", json: { focal: { x: 0.3, y: 0.7 } } });
    expect(set.body.meta).toEqual({ width: 1200, height: 600, focal: { x: 0.3, y: 0.7 } });
    expect(await covers()).toEqual({ default: { x: 0.3, y: 0.7 }, own: { x: 0.1, y: 0.2 } });

    // Renaming leaves it alone; null resets it to the center.
    await t.api(`/api/assets/${asset.id}`, { method: "PATCH", json: { filename: "hero.png" } });
    expect((await t.api(`/api/assets/${asset.id}`)).body.meta.focal).toEqual({ x: 0.3, y: 0.7 });
    const reset = await t.api(`/api/assets/${asset.id}`, { method: "PATCH", json: { focal: null } });
    expect(reset.body.meta).toEqual({ width: 1200, height: 600 });
    expect(await covers()).toEqual({ default: undefined, own: { x: 0.1, y: 0.2 } });

    expect((await t.api(`/api/assets/${asset.id}`, { method: "PATCH", json: { focal: { x: 2, y: 0 } } })).status).toBe(400);
    const text = new FormData();
    text.set("file", new File(["hi"], "notes.txt", { type: "text/plain" }));
    const { body: notes } = await t.api("/api/assets", { method: "POST", body: text });
    expect((await t.api(`/api/assets/${notes.id}`, { method: "PATCH", json: { focal: { x: 0.5, y: 0.5 } } })).status).toBe(415);
  });
});

describe("folders", () => {
  async function upload(name: string, folder?: string) {
    const form = new FormData();
    form.set("file", new File([png(10, 10)], name, { type: "image/png" }));
    if(folder) form.set("folder", folder);
    return (await t.api("/api/assets", { method: "POST", body: form })).body;
  }

  test("folders nest, persist when empty, and move with their files", async () => {
    const a = await upload("a.png", "/posts//covers/");
    expect(a.folder).toBe("posts/covers");
    await t.api("/api/folders", { method: "POST", json: { path: "drafts" } });
    expect((await t.api("/api/folders")).body.folders).toEqual([
      { path: "drafts", files: 0 },
      { path: "posts", files: 0 },
      { path: "posts/covers", files: 1 }
    ]);

    // Moving a file out leaves its folder in place.
    await t.api(`/api/assets/${a.id}`, { method: "PATCH", json: { folder: "drafts" } });
    expect((await t.api("/api/folders")).body.folders.map((f: any) => f.path)).toContain("posts/covers");

    // Renaming a folder carries its subfolders and files.
    await t.api(`/api/assets/${a.id}`, { method: "PATCH", json: { folder: "posts/covers" } });
    const moved = await t.api("/api/folders", { method: "PATCH", json: { from: "posts", to: "archive/2026" } });
    expect(moved.body.path).toBe("archive/2026");
    expect((await t.api(`/api/assets/${a.id}`)).body.folder).toBe("archive/2026/covers");
    expect((await t.api("/api/assets?folder=archive/2026/covers")).body.total).toBe(1);

    expect((await t.api("/api/folders", { method: "PATCH", json: { from: "archive", to: "archive/inner" } })).status).toBe(400);
    expect((await t.api("/api/folders", { method: "PATCH", json: { from: "drafts", to: "archive" } })).status).toBe(409);
    expect((await t.api("/api/folders", { method: "POST", json: { path: "../up" } })).status).toBe(400);

    // Only empty folders can be deleted.
    expect((await t.api("/api/folders?path=archive", { method: "DELETE" })).status).toBe(409);
    expect((await t.api("/api/folders?path=drafts", { method: "DELETE" })).status).toBe(200);
    expect((await t.api("/api/folders")).body.folders.map((f: any) => f.path)).toEqual(["archive", "archive/2026", "archive/2026/covers"]);
  });
});

describe("text files", () => {
  test("edits replace content in place and bump the URL", async () => {
    const form = new FormData();
    // Browsers often send .md as octet-stream; the engine infers the type.
    form.set("file", new File(["# Hello"], "notes.md", { type: "application/octet-stream" }));
    const notes = (await t.api("/api/assets", { method: "POST", body: form })).body;
    expect(notes.mime).toBe("text/markdown");
    expect(notes.url).not.toContain("?v=");

    const edited = await t.api(`/api/assets/${notes.id}/content`, { method: "PUT", body: "# Hello, world" });
    expect(edited.status).toBe(200);
    expect(edited.body.url).toMatch(/\.md\?v=1$/);
    expect(edited.body.size).toBe(14);
    const served = await t.vibe.handle(new Request(edited.body.url), t.env, ctx);
    expect(await served.text()).toBe("# Hello, world");

    const image = new FormData();
    image.set("file", new File([png(10, 10)], "a.png", { type: "image/png" }));
    const png1 = (await t.api("/api/assets", { method: "POST", body: image })).body;
    expect((await t.api(`/api/assets/${png1.id}/content`, { method: "PUT", body: "nope" })).status).toBe(415);
  });
});

describe("folder counts", () => {
  test("count only the accepted types, and keep folders holding other types", async () => {
    function form(name: string, type: string, data: BlobPart, folder: string) {
      const f = new FormData();
      f.set("file", new File([data], name, { type }));
      f.set("folder", folder);
      return f;
    }
    await t.api("/api/assets", { method: "POST", body: form("a.png", "image/png", png(10, 10), "pics") });
    await t.api("/api/assets", { method: "POST", body: form("b.txt", "text/plain", "hi", "pics") });
    await t.api("/api/assets", { method: "POST", body: form("c.txt", "text/plain", "hi", "docs") });
    const all = (await t.api("/api/actions/folders.list", { method: "POST", json: {} })).body.folders;
    expect(all).toEqual([{ path: "docs", files: 1 }, { path: "pics", files: 2 }]);
    const images = (await t.api("/api/actions/folders.list", { method: "POST", json: { accept: ["image/*"] } })).body.folders;
    expect(images).toEqual([{ path: "docs", files: 0 }, { path: "pics", files: 1 }]);
  });
});
