import { getSchema, HttpError } from "../../config.ts";
import type { AssetMeta, AssetSchema } from "../../schema/types.ts";
import { schemaAt } from "../../schema/validate/index.ts";
import { analyzeImage, mimeFor, mimeMatches } from "../analyze.ts";
import { require } from "../auth.ts";
import { and, count, desc, eq, isNotNull, isNull, like, or, sql, type SQL } from "drizzle-orm";
import { assets, folders, type AssetRow } from "../../db/schema.ts";
import { newId } from "../db.ts";
import { serveTransformed } from "../images.ts";
import { hasMetadataSupport, stripMetadata } from "../../media/metadata.ts";
import { MAX_TEXT_EDIT_BYTES, textKind } from "../../text-files.ts";
import { checkAsset } from "./asset-fields.ts";
import { unwrapOptional } from "../../schema/builders.ts";
import type { Engine } from "./index.ts";

/** What `readAsset` reads without being told a larger limit. */
const READ_ASSET_MAX_BYTES = 10 * 1024 * 1024;

/** A file in the media library, as the API returns it. */
export interface Asset {
  id: string,
  url: string,
  filename: string,
  folder: string | null,
  mime: string,
  size: number,
  meta: AssetMeta,
  createdAt: string,
  createdBy: string
}

export interface MediaFolder {
  /** `"posts/covers"`; segments are separated by `/`. */
  path: string,
  /** Files directly in this folder, not in subfolders. */
  files: number
}

/** A focal point coordinate: 0–1, to three decimals. */
function clampUnit(n: number): number {
  return Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
}

/** `" /posts//covers/ "` → `"posts/covers"`; empty → null (the root). Rejects names a directory couldn't have. */
export function normalizeFolder(input: string | null | undefined): string | null {
  if(input === null || input === undefined) return null;
  const segments = input.split("/").map(s => s.trim()).filter(Boolean);
  if(segments.length === 0) return null;
  for(const segment of segments) {
    if(segment === "." || segment === ".." || segment.length > 64 || segment.includes("\\") || [...segment].some(char => char.charCodeAt(0) < 32)) {
      throw new HttpError(400, `"${segment}" isn't a valid folder name`);
    }
  }
  if(segments.length > 12) throw new HttpError(400, "Folders nest at most 12 deep");
  return segments.join("/");
}

/** `mime LIKE` for a list of accepted types (`image/*`, `application/pdf`); undefined when any type will do. */
function mimeCondition(accept: string[] | undefined): SQL | undefined {
  const types = (accept ?? []).filter(a => a && a !== "*/*" && a !== "*");
  return types.length ? or(...types.map(a => like(assets.mime, a.replace("*", "%")))) : undefined;
}

/** `"a/b/c"` → `["a", "a/b", "a/b/c"]`. */
function withAncestors(path: string): string[] {
  const parts = path.split("/");
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

/** The media library: uploading, folders, moving and replacing files, and serving them. */
export const mediaMethods = {
  async upload(this: Engine, file: File, options: { folder?: string | null, type?: string, field?: string, stripMetadata?: boolean }) {
    const session = this.writer({ action: "write", scope: "media" });
    // Browsers send unknown types (often .md, .yaml, .csv) as octet-stream in multipart bodies.
    const sent = file.type && file.type !== "application/octet-stream" ? file.type : null;
    const mime = sent ?? mimeFor(file.name) ?? "application/octet-stream";
    let schema: AssetSchema | undefined;
    if(options.type && options.field) {
      const found = schemaAt(getSchema(this.config, options.type), options.field.split("."));
      const inner = found && unwrapOptional(found);
      if(inner?.type !== "asset") throw new HttpError(400, `"${options.field}" is not an asset field`);
      schema = inner as AssetSchema;
    }
    const output = {
      filename: (file.name || "upload").replace(/[/\\]/g, "_").slice(0, 200),
      folder: normalizeFolder(options.folder ?? schema?.folder)
    } as { filename: string, folder: string | null, reject?: string };
    await this.state.plugins.transform("media.beforeUpload", { mime, size: file.size, session: session ?? undefined }, output);
    if(output.reject) throw new HttpError(422, output.reject);
    let metadataRemoved = false;
    if(hasMetadataSupport(mime) && (options.stripMetadata ?? (await this.storedSite()).stripMetadata ?? true)) {
      const stripped = stripMetadata(new Uint8Array(await file.arrayBuffer()), mime);
      if(stripped) {
        file = new File([stripped], file.name, { type: file.type });
        metadataRemoved = true;
      }
    }
    const head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
    const meta: AssetMeta = mime.startsWith("image/") ? analyzeImage(head, mime) : {};
    if(metadataRemoved) meta.metadataRemoved = true;
    for(const [pattern, analyze] of this.state.plugins.analyzers()) {
      if(mimeMatches(mime, [pattern])) Object.assign(meta, await analyze(head, mime));
    }
    if(schema) {
      const message = checkAsset(schema, mime, file.size, meta);
      if(message) throw new HttpError(422, message);
    }
    const id = newId("ast");
    const key = `assets/${id}`;
    await this.storage.put(key, file, { httpMetadata: { contentType: mime } });
    const row: AssetRow = {
      id,
      key,
      folder: normalizeFolder(output.folder),
      filename: output.filename,
      mime,
      size: file.size,
      meta: JSON.stringify(meta),
      created_at: Date.now(),
      created_by: session?.sub ?? "system"
    };
    await this.orm.insert(assets).values(row);
    await this.touchFolder(row.folder);
    return this.toAsset(row);
  },

  async listAssets(this: Engine, options: { folder?: string, search?: string, accept?: string[], limit?: number, offset?: number }) {
    require(this.state, this.scope.session, { action: "read", scope: "media" });
    const conditions: SQL[] = [];
    if(options.folder !== undefined) conditions.push(options.folder === "" ? isNull(assets.folder) : eq(assets.folder, options.folder));
    if(options.search) conditions.push(like(assets.filename, `%${options.search}%`));
    const accept = mimeCondition(options.accept);
    if(accept) conditions.push(accept);
    const where = conditions.length ? and(...conditions) : undefined;
    const rows = await this.orm.select().from(assets).where(where)
      .orderBy(desc(assets.created_at))
      .limit(Math.min(options.limit ?? 60, 200))
      .offset(options.offset ?? 0);
    const total = (await this.orm.select({ n: count() }).from(assets).where(where))[0];
    const folderList = await this.listFolders();
    return { assets: rows.map(r => this.toAsset(r)), total: total?.n ?? 0, folders: folderList.map(f => f.path) };
  },

  async touchFolder(this: Engine, path: string | null) {
    if(path) await this.orm.insert(folders).values({ path, created_at: Date.now() }).onConflictDoNothing();
  },

  /** Every folder: stored ones, ones files are in, and all their parents. `accept` counts only files of those types. */
  async listFolders(this: Engine, options: { accept?: string[] } = {}): Promise<MediaFolder[]> {
    require(this.state, this.scope.session, { action: "read", scope: "media" });
    const types = mimeCondition(options.accept);
    const [stored, counts, holding] = await Promise.all([
      this.orm.select({ path: folders.path }).from(folders),
      this.orm.select({ folder: assets.folder, n: count() }).from(assets).where(types ? and(isNotNull(assets.folder), types) : isNotNull(assets.folder)).groupBy(assets.folder),
      // Folders with files of other types still exist, with a count of 0.
      types ? this.orm.selectDistinct({ folder: assets.folder }).from(assets).where(isNotNull(assets.folder)) : Promise.resolve([])
    ]);
    const files = new Map(counts.map(c => [c.folder!, c.n]));
    const paths = new Set<string>();
    for(const path of [...stored.map(s => s.path), ...files.keys(), ...holding.map(h => h.folder!)]) withAncestors(path).forEach(p => paths.add(p));
    return [...paths].sort((a, b) => a.localeCompare(b)).map(path => ({ path, files: files.get(path) ?? 0 }));
  },

  async createFolder(this: Engine, input: string): Promise<MediaFolder> {
    this.writer({ action: "write", scope: "media" });
    const path = normalizeFolder(input);
    if(!path) throw new HttpError(400, "Name the folder");
    await this.touchFolder(path);
    return { path, files: 0 };
  },

  /** Renames or moves a folder with everything in it. */
  async moveFolder(this: Engine, fromInput: string, toInput: string): Promise<{ path: string }> {
    this.writer({ action: "write", scope: "media" });
    const from = normalizeFolder(fromInput);
    const to = normalizeFolder(toInput);
    if(!from || !to) throw new HttpError(400, "Both folders need a name");
    if(from === to) return { path: to };
    if(to.startsWith(`${from}/`)) throw new HttpError(400, "A folder can't move into itself");
    const existing = await this.listFolders();
    if(!existing.some(f => f.path === from)) throw new HttpError(404, "Folder not found");
    if(existing.some(f => f.path === to)) throw new HttpError(409, `There's already a folder called "${to}"`);
    // Prefix compare rather than LIKE, so `%` and `_` in names stay literal.
    const prefix = `${from}/`;
    await this.orm.update(assets)
      .set({ folder: sql`${to} || substr(${assets.folder}, ${from.length + 1})` })
      .where(or(eq(assets.folder, from), sql`substr(${assets.folder}, 1, ${prefix.length}) = ${prefix}`));
    await this.orm.update(folders)
      .set({ path: sql`${to} || substr(${folders.path}, ${from.length + 1})` })
      .where(or(eq(folders.path, from), sql`substr(${folders.path}, 1, ${prefix.length}) = ${prefix}`));
    await this.touchFolder(to);
    return { path: to };
  },

  /** Only empty folders: files have to be moved or deleted first, so nothing disappears by surprise. */
  async deleteFolder(this: Engine, input: string): Promise<{ deleted: true }> {
    this.writer({ action: "delete", scope: "media" });
    const path = normalizeFolder(input);
    if(!path) throw new HttpError(400, "Name the folder");
    const prefix = `${path}/`;
    const used = (await this.orm.select({ id: assets.id }).from(assets)
      .where(or(eq(assets.folder, path), sql`substr(${assets.folder}, 1, ${prefix.length}) = ${prefix}`)).limit(1))[0];
    if(used) throw new HttpError(409, "This folder still has files in it");
    await this.orm.delete(folders).where(or(eq(folders.path, path), sql`substr(${folders.path}, 1, ${prefix.length}) = ${prefix}`));
    return { deleted: true };
  },

  async getAsset(this: Engine, id: string) {
    require(this.state, this.scope.session, { action: "read", scope: "media" });
    const row = await this.assetRow(id);
    if(!row) throw new HttpError(404, "Asset not found");
    const usage = await this.pointingAt(id, "asset", 50);
    return { ...this.toAsset(row), usage };
  },

  /**
   * A file's content, as a `File` named and typed like the asset. For plugin actions and hooks that
   * process an uploaded file. It reads the whole file into memory, so `maxBytes` (10 MB unless you raise it)
   * refuses bigger ones: `streamAsset` is for large files. Needs read access to media.
   */
  async readAsset(this: Engine, id: string, options: { maxBytes?: number } = {}): Promise<File> {
    require(this.state, this.scope.session, { action: "read", scope: "media" });
    const row = await this.assetRow(id);
    if(!row) throw new HttpError(404, "Asset not found");
    const maxBytes = options.maxBytes ?? READ_ASSET_MAX_BYTES;
    if(row.size > maxBytes) throw new HttpError(413, `The file is ${row.size} bytes; reading is limited to ${maxBytes}`);
    const object = await this.storage.get(row.key);
    if(!object) throw new HttpError(404, "The file's content is gone");
    return new File([await new Response(object.body).arrayBuffer()], row.filename, { type: row.mime });
  },

  /**
   * A file's content as a stream, for files too large to hold in memory (a Worker has little of it): read
   * it in chunks, or pipe it on. Needs read access to media. `readAsset` is the simpler way for small files.
   */
  async streamAsset(this: Engine, id: string): Promise<{ stream: ReadableStream<Uint8Array>, name: string, type: string, size: number }> {
    require(this.state, this.scope.session, { action: "read", scope: "media" });
    const row = await this.assetRow(id);
    if(!row) throw new HttpError(404, "Asset not found");
    const object = await this.storage.get(row.key);
    if(!object) throw new HttpError(404, "The file's content is gone");
    return { stream: object.body as ReadableStream<Uint8Array>, name: row.filename, type: row.mime, size: row.size };
  },

  /**
   * Renames or moves a file, or sets an image's default focal point: the one every use gets unless it
   * sets its own. `focal: null` removes it, so uses without their own center the image again.
   */
  async updateAsset(this: Engine, id: string, patch: { folder?: string | null, filename?: string, focal?: { x: number, y: number } | null }) {
    this.writer({ action: "write", scope: "media" });
    const row = await this.assetRow(id);
    if(!row) throw new HttpError(404, "Asset not found");
    const folder = patch.folder === undefined ? row.folder : normalizeFolder(patch.folder);
    const filename = patch.filename?.trim().replace(/[/\\]/g, "_").slice(0, 200) || row.filename;
    let meta = row.meta;
    if(patch.focal !== undefined) {
      if(!row.mime.startsWith("image/")) throw new HttpError(415, "Only images have a focal point");
      const { focal: _, ...rest } = JSON.parse(row.meta) as AssetMeta;
      meta = JSON.stringify(patch.focal ? { ...rest, focal: { x: clampUnit(patch.focal.x), y: clampUnit(patch.focal.y) } } : rest);
    }
    await this.touchFolder(folder);
    await this.orm.update(assets).set({ folder, filename, meta }).where(eq(assets.id, id));
    return this.toAsset({ ...row, folder, filename, meta });
  },

  /** Replaces a text file's content in place; the asset keeps its ID, so documents still point at it. */
  async replaceContent(this: Engine, id: string, content: ArrayBuffer) {
    this.writer({ action: "write", scope: "media" });
    const row = await this.assetRow(id);
    if(!row) throw new HttpError(404, "Asset not found");
    if(!textKind(row.filename, row.mime)) throw new HttpError(415, "Only text files can be edited");
    if(content.byteLength > MAX_TEXT_EDIT_BYTES) throw new HttpError(413, "Text files can be edited up to 1 MB");
    await this.storage.put(row.key, content, { httpMetadata: { contentType: row.mime } });
    const meta = JSON.parse(row.meta) as AssetMeta;
    const next = JSON.stringify({ ...meta, version: (typeof meta.version === "number" ? meta.version : 0) + 1, editedAt: new Date().toISOString() });
    await this.orm.update(assets).set({ size: content.byteLength, meta: next }).where(eq(assets.id, id));
    return this.toAsset({ ...row, size: content.byteLength, meta: next });
  },

  /**
   * Removes an uploaded photo's location and camera details in place, keeping orientation. The asset
   * keeps its ID; its URL gets a new `?v=`, since media is cached as immutable.
   */
  async stripAssetMetadata(this: Engine, id: string) {
    this.writer({ action: "write", scope: "media" });
    const row = await this.assetRow(id);
    if(!row) throw new HttpError(404, "Asset not found");
    if(!hasMetadataSupport(row.mime)) throw new HttpError(415, "Only JPEG, PNG and WebP images can have their details removed");
    const object = await this.storage.get(row.key);
    if(!object) throw new HttpError(404, "The file's content is gone");
    const stripped = stripMetadata(new Uint8Array(await new Response(object.body).arrayBuffer()), row.mime);
    const meta = JSON.parse(row.meta) as AssetMeta;
    if(!stripped) {
      // Nothing to remove: record that, so the editor stops offering.
      if(meta.metadataRemoved) return this.toAsset(row);
      const next = JSON.stringify({ ...meta, metadataRemoved: true });
      await this.orm.update(assets).set({ meta: next }).where(eq(assets.id, id));
      return this.toAsset({ ...row, meta: next });
    }
    await this.storage.put(row.key, stripped, { httpMetadata: { contentType: row.mime } });
    const next = JSON.stringify({ ...meta, metadataRemoved: true, version: (typeof meta.version === "number" ? meta.version : 0) + 1, editedAt: new Date().toISOString() });
    await this.orm.update(assets).set({ size: stripped.byteLength, meta: next }).where(eq(assets.id, id));
    return this.toAsset({ ...row, size: stripped.byteLength, meta: next });
  },

  async deleteAsset(this: Engine, id: string) {
    const session = this.writer({ action: "delete", scope: "media" });
    const row = await this.assetRow(id);
    if(!row) throw new HttpError(404, "Asset not found");
    const used = await this.pointingAt(id, "asset", 1);
    if(used.length) throw new HttpError(409, "This file is used by a document");
    if((await this.storedSite()).icon === id) throw new HttpError(409, "This file is the site's icon");
    // The R2 object stays until the trash is purged, so restoring brings back the same URL.
    const trash = this.trashStatement({ kind: "asset", type: null, itemId: id, locale: null, label: this.noteLabel(row.filename), payload: row, session });
    await this.batch([trash.statement, this.orm.delete(assets).where(eq(assets.id, id))]);
    return { deleted: true, trash: trash.id };
  },

  async serveAsset(this: Engine, file: string, request: Request): Promise<Response> {
    const id = file.replace(/\.[a-z0-9]+$/i, "");
    // Trashed files keep their bytes in R2 but aren't served.
    const row = await this.assetRow(id);
    if(!row) return new Response("Not found", { status: 404 });
    if(this.state.imageHealth) {
      const transformed = await serveTransformed({
        request,
        storage: this.storage,
        key: `assets/${id}`,
        mime: row.mime,
        meta: JSON.parse(row.meta) as AssetMeta,
        images: this.state.images,
        health: this.state.imageHealth,
        ctx: this.scope.ctx
      });
      if(transformed) return transformed;
    }
    const object = await this.storage.get(`assets/${id}`);
    if(!object) return new Response("Not found", { status: 404 });
    const headers = new Headers({
      "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
      etag: object.httpEtag,
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff"
    });
    if(headers.get("content-type") === "image/svg+xml") headers.set("content-security-policy", "script-src 'none'");
    if(request.headers.get("if-none-match") === object.httpEtag) return new Response(null, { status: 304, headers });
    return new Response(object.body, { headers });
  }
};
