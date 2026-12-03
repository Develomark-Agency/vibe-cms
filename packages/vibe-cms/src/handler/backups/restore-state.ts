import { HttpError } from "../../config.ts";
import { getMeta } from "../db.ts";
import type { Engine } from "../engine/index.ts";
import type { D1 } from "../platform.ts";
import { BACKUP_TABLE_NAMES, BACKUP_TABLES, staging, type TableSpec } from "./tables.ts";

export const RESTORE_KEY = "restore";
/** An unfinished restore older than this no longer blocks a new one. */
export const RESTORE_STALE = 24 * 60 * 60 * 1000;

export interface RestoreLock {
  id: string,
  startedAt: number,
  by: string,
  from: { siteId: string, takenAt: number },
  /** Documents of types this site doesn't define are dropped at the commit instead of refusing the restore. */
  skipUnknownTypes?: boolean
}

/** A Drizzle query as a D1 statement, to join a `db.batch` with the raw statements around it. */
export function prepared(db: D1, query: { toSQL(): { sql: string, params: unknown[] } }) {
  const { sql, params } = query.toSQL();
  return db.prepare(sql).bind(...params);
}

export async function lock(engine: Engine): Promise<RestoreLock | null> {
  const value = await getMeta(engine.db, RESTORE_KEY);
  return value ? JSON.parse(value) as RestoreLock : null;
}

export async function activeRestore(engine: Engine, id: string): Promise<RestoreLock> {
  const current = await lock(engine);
  if(!current || current.id !== id) throw new HttpError(409, "That restore isn't in progress any more. Start again with `backups.restoreBegin`.");
  return current;
}

export function stagingStatements(db: D1, drop: boolean) {
  const statements = [];
  for(const name of BACKUP_TABLE_NAMES) {
    const spec: TableSpec = BACKUP_TABLES[name];
    if(drop) statements.push(db.prepare(`DROP TABLE IF EXISTS ${staging(name)}`));
    statements.push(db.prepare(`CREATE TABLE IF NOT EXISTS ${staging(name)} AS SELECT ${spec.columns.join(", ")} FROM ${spec.table} WHERE 0`));
    statements.push(db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS ${staging(name)}_key ON ${staging(name)} (${spec.key.join(", ")})`));
  }
  if(drop) statements.push(db.prepare("DROP TABLE IF EXISTS vibe_restore_files"));
  statements.push(db.prepare("CREATE TABLE IF NOT EXISTS vibe_restore_files (key TEXT PRIMARY KEY)"));
  return statements;
}

export function dropStatements(db: D1) {
  return [...BACKUP_TABLE_NAMES.map(name => db.prepare(`DROP TABLE IF EXISTS ${staging(name)}`)), db.prepare("DROP TABLE IF EXISTS vibe_restore_files")];
}
