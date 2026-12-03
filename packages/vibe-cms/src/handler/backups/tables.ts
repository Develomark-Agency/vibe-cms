import type { D1 } from "../platform.ts";

export const BACKUP_FORMAT = 2;

export interface TableSpec {
  table: string,
  columns: readonly string[],
  key: readonly string[],
  /** Only these rows of the table belong to a backup. */
  where?: string
}

/** What a backup holds. Sessions, codes, the session secret, the site ID and the derived indexes (search, links, variable uses) stay with the site. */
export const BACKUP_TABLES = {
  documents: {
    table: "vibe_documents",
    columns: ["id", "type", "locale", "published", "published_ver", "schema_hash", "created_at", "updated_at", "published_at", "updated_by", "position"],
    key: ["id", "locale"]
  },
  branches: {
    table: "vibe_branches",
    columns: ["id", "locale", "owner", "owner_name", "base_ver", "base", "data", "via", "created_at", "updated_at"],
    key: ["id", "locale", "owner"]
  },
  versions: { table: "vibe_versions", columns: ["id", "locale", "ver", "data", "author", "created_at"], key: ["id", "locale", "ver"] },
  schedules: { table: "vibe_schedules", columns: ["id", "locale", "ver", "action", "run_at", "created_by"], key: ["id", "locale", "action"] },
  assets: { table: "vibe_assets", columns: ["id", "key", "folder", "filename", "mime", "size", "meta", "created_at", "created_by"], key: ["id"] },
  folders: { table: "vibe_folders", columns: ["path", "created_at"], key: ["path"] },
  trash: { table: "vibe_trash", columns: ["id", "kind", "type", "item_id", "locale", "label", "payload", "deleted_at", "deleted_by"], key: ["id"] },
  // The site's name, accent and icon. Not its ID: a restored site keeps its own identity.
  settings: { table: "vibe_meta", columns: ["key", "value"], key: ["key"], where: "key = 'site'" }
} as const satisfies Record<string, TableSpec>;

export type BackupTable = keyof typeof BACKUP_TABLES;
export const BACKUP_TABLE_NAMES = Object.keys(BACKUP_TABLES) as BackupTable[];

export function staging(name: BackupTable): string {
  return `vibe_restore_${name}`;
}

// Left raw: the restore's staging tables, the file list's UNION over assets and trash, and everything
// generic over BACKUP_TABLES (table and column names are data there, and staging tables aren't in the schema).
export async function counts(db: D1, tables: (name: BackupTable) => string): Promise<Record<BackupTable, number>> {
  const rows = await db.batch(BACKUP_TABLE_NAMES.map(name => {
    const spec: TableSpec = BACKUP_TABLES[name];
    return db.prepare(`SELECT count(*) AS n FROM ${tables(name)}${spec.where ? ` WHERE ${spec.where}` : ""}`);
  }));
  return Object.fromEntries(BACKUP_TABLE_NAMES.map((name, i) => [name, Number((rows[i]!.results?.[0] as { n: number } | undefined)?.n ?? 0)])) as Record<BackupTable, number>;
}
