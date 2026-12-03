import { HttpError, serializeConfig } from "../../config.ts";
import pkg from "../../../package.json" with { type: "json" };
import { count } from "drizzle-orm";
import { createDb } from "../../db/client.ts";
import { documents as documentsTable } from "../../db/schema.ts";
import { all, first, sha256 } from "../db.ts";
import type { Engine } from "../engine/index.ts";
import type { D1 } from "../platform.ts";
import { guard } from "./guard.ts";
import { signedLink } from "./signed-links.ts";
import { BACKUP_FORMAT, BACKUP_TABLES, counts, type BackupTable, type TableSpec } from "./tables.ts";

export interface BackupManifest {
  format: number,
  siteId: string,
  name: string | null,
  takenAt: number,
  engine: string,
  locales: string[],
  /** Per content type: its schema's hash and how many documents (one per locale) it has. */
  types: Record<string, { hash: string, documents: number }>,
  tables: Record<BackupTable, number>,
  files: { count: number, bytes: number }
}

export interface BackupFile {
  key: string,
  mime: string,
  size: number,
  /** R2's etag, when the binding can read it without the body. Unchanged etag, unchanged bytes. */
  etag: string | null,
  /** False when the database lists the file but the bucket doesn't have it. */
  exists: boolean,
  /** A signed link to the bytes, good for an hour. */
  url: string | null
}

export function typeHashes(engine: Engine): Promise<Record<string, string>> {
  const { schemas } = serializeConfig(engine.config);
  return Promise.all(Object.entries(schemas).map(async ([type, schema]) => [type, (await sha256(JSON.stringify(schema))).slice(0, 16)] as const))
    .then(Object.fromEntries);
}

function encodeCursor(values: unknown[]): string {
  return btoa(JSON.stringify(values)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeCursor(cursor: string, length: number): unknown[] {
  try {
    const values = JSON.parse(atob(cursor.replace(/-/g, "+").replace(/_/g, "/"))) as unknown;
    if(Array.isArray(values) && values.length === length) return values;
  } catch {}
  throw new HttpError(400, "Invalid cursor: pass back `next` from the previous page");
}

/** Every file the backup needs: the library's, and trashed ones, which can still be restored. */
const FILES_SQL = `SELECT key, mime, size FROM (
  SELECT key, mime, size FROM vibe_assets
  UNION SELECT json_extract(payload, '$.key'), json_extract(payload, '$.mime'), json_extract(payload, '$.size') FROM vibe_trash WHERE kind = 'asset'
)`;

export async function fileTotals(db: D1): Promise<{ count: number, bytes: number }> {
  const row = await first<{ count: number, bytes: number | null }>(db, `SELECT count(*) AS count, sum(size) AS bytes FROM (${FILES_SQL})`);
  return { count: row?.count ?? 0, bytes: row?.bytes ?? 0 };
}

export async function manifest(engine: Engine): Promise<BackupManifest> {
  guard(engine, "read");
  const { db } = engine;
  const [tables, files, hashes, site, perType] = await Promise.all([
    counts(db, name => BACKUP_TABLES[name].table),
    fileTotals(db),
    typeHashes(engine),
    engine.site(),
    createDb(db).select({ type: documentsTable.type, n: count() }).from(documentsTable).groupBy(documentsTable.type)
  ]);
  const documents = new Map(perType.map(row => [row.type, row.n]));
  const types: BackupManifest["types"] = {};
  for(const [type, hash] of Object.entries(hashes)) types[type] = { hash, documents: documents.get(type) ?? 0 };
  // Documents of types the config no longer has still belong to the backup.
  for(const [type, n] of documents) types[type] ??= { hash: "", documents: n };
  return {
    format: BACKUP_FORMAT,
    siteId: engine.state.siteId,
    // As the editor shows it: the saved name, else the host.
    name: site.name,
    takenAt: Date.now(),
    engine: pkg.version,
    locales: [...(engine.config.locales ?? [engine.config.defaultLocale ?? "en"])],
    types,
    tables,
    files
  };
}

/** One page of a table, in key order. `next` is null on the last page. */
export async function exportRows(engine: Engine, input: { table: BackupTable, after?: string, limit: number }) {
  guard(engine, "read");
  const spec: TableSpec = BACKUP_TABLES[input.table];
  const conditions = spec.where ? [spec.where] : [];
  const params: unknown[] = [];
  if(input.after) {
    conditions.push(`(${spec.key.join(", ")}) > (${spec.key.map(() => "?").join(", ")})`);
    params.push(...decodeCursor(input.after, spec.key.length));
  }
  const rows = await all<Record<string, unknown>>(
    engine.db,
    `SELECT ${spec.columns.join(", ")} FROM ${spec.table}${conditions.length ? ` WHERE ${conditions.join(" AND ")}` : ""} ORDER BY ${spec.key.join(", ")} LIMIT ?`,
    [...params, input.limit + 1]
  );
  const more = rows.length > input.limit;
  const page = more ? rows.slice(0, input.limit) : rows;
  const last = page.at(-1);
  return { rows: page, next: more && last ? encodeCursor(spec.key.map(column => last[column])) : null };
}

/** One page of files, in key order, each with a signed download link. */
export async function listFiles(engine: Engine, input: { after?: string, limit: number }) {
  guard(engine, "read");
  const rows = await all<{ key: string, mime: string, size: number }>(
    engine.db,
    `${FILES_SQL} WHERE key > ? ORDER BY key LIMIT ?`,
    [input.after ?? "", input.limit + 1]
  );
  const more = rows.length > input.limit;
  const page = more ? rows.slice(0, input.limit) : rows;
  const storage = engine.state.storage;
  const files: BackupFile[] = await Promise.all(page.map(async row => {
    const head = storage?.head ? await storage.head(row.key) : undefined;
    const exists = head !== null && storage !== undefined;
    return {
      key: row.key,
      mime: row.mime,
      size: head?.size ?? row.size,
      etag: head?.httpEtag ?? null,
      exists,
      url: exists ? await signedLink(engine, row.key, { op: "get" }) : null
    };
  }));
  return { files, next: more ? page.at(-1)!.key : null };
}
