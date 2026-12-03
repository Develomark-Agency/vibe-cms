import { HttpError } from "../../config.ts";
import { inArray } from "drizzle-orm";
import { createDb } from "../../db/client.ts";
import { meta } from "../../db/schema.ts";
import { all, first, searchRebuild } from "../db.ts";
import type { Engine } from "../engine/index.ts";
import { resetStatements } from "../link-index.ts";
import type { D1Statement } from "../platform.ts";
import { guard } from "./guard.ts";
import { activeRestore, dropStatements, prepared, RESTORE_KEY } from "./restore-state.ts";
import { BACKUP_TABLE_NAMES, BACKUP_TABLES, counts, staging, type BackupTable, type TableSpec } from "./tables.ts";

/**
 * Swaps the staged rows in for the live ones, in one transaction, after checking that
 * every table has the rows the caller sent and every file arrived.
 */
export async function restoreCommit(engine: Engine, input: { restoreId: string, expected: Partial<Record<BackupTable, number>> }) {
  guard(engine, "write");
  const current = await activeRestore(engine, input.restoreId);
  const { db } = engine;
  const staged = await counts(db, name => staging(name));
  const mismatched = BACKUP_TABLE_NAMES.filter(name => input.expected[name] !== undefined && input.expected[name] !== staged[name]);
  if(mismatched.length) {
    throw new HttpError(409, `The restore is incomplete: ${mismatched.map(name => `${name} has ${staged[name]} of ${input.expected[name]} rows`).join(", ")}. Send the missing rows again; nothing changed on the site.`, { staged });
  }
  const missing = await all<{ key: string }>(db, `SELECT key FROM (
    SELECT key FROM ${staging("assets")}
    UNION SELECT json_extract(payload, '$.key') FROM ${staging("trash")} WHERE kind = 'asset'
  ) WHERE key NOT IN (SELECT key FROM vibe_restore_files) LIMIT 21`);
  if(missing.length) {
    throw new HttpError(409, `The restore is incomplete: ${missing.length > 20 ? "more than 20" : missing.length} files weren't uploaded (${missing.slice(0, 3).map(m => m.key).join(", ")}${missing.length > 3 ? ", …" : ""}). Upload them again; nothing changed on the site.`, { missing: missing.slice(0, 20).map(m => m.key) });
  }
  const skipped = current.skipUnknownTypes ? await skipUnknown(engine) : { statements: [], rows: emptyCounts() };
  const swap = BACKUP_TABLE_NAMES.flatMap(name => {
    const spec: TableSpec = BACKUP_TABLES[name];
    const columns = spec.columns.join(", ");
    return [
      db.prepare(`DELETE FROM ${spec.table}${spec.where ? ` WHERE ${spec.where}` : ""}`),
      db.prepare(`INSERT INTO ${spec.table} (${columns}) SELECT ${columns} FROM ${staging(name)}`)
    ];
  });
  await db.batch([
    ...skipped.statements,
    ...swap,
    // The favicon is detected again for the restored settings.
    prepared(db, createDb(db).delete(meta).where(inArray(meta.key, ["site_detected", RESTORE_KEY]))),
    ...searchRebuild(engine.config).map(sql => db.prepare(sql)),
    // The link index is derived, so it isn't in backups: every restored copy is marked, and rebuilt from them.
    ...resetStatements.map(sql => db.prepare(sql)),
    ...dropStatements(db)
  ]);
  engine.linkIndex.drain(engine.scope.ctx);
  const tables = Object.fromEntries(BACKUP_TABLE_NAMES.map(name => [name, staged[name] - skipped.rows[name]])) as Record<BackupTable, number>;
  return { restored: true as const, tables, skipped: skipped.rows };
}

function emptyCounts(): Record<BackupTable, number> {
  return Object.fromEntries(BACKUP_TABLE_NAMES.map(name => [name, 0])) as Record<BackupTable, number>;
}

/**
 * The statements that drop staged documents of types this site doesn't define, with their branches,
 * versions, schedules and trash entries, and how many rows of each table that is. Run in the commit's
 * batch, so they never reach the live tables.
 */
async function skipUnknown(engine: Engine): Promise<{ statements: D1Statement[], rows: Record<BackupTable, number> }> {
  const { db } = engine;
  const known = Object.keys(engine.config.schemas);
  const marks = known.map(() => "?").join(", ") || "NULL";
  const ids = `SELECT id FROM ${staging("documents")} WHERE type NOT IN (${marks})
    UNION SELECT item_id FROM ${staging("trash")} WHERE kind = 'document' AND type IS NOT NULL AND type NOT IN (${marks})`;
  const where: Partial<Record<BackupTable, string>> = {
    branches: `id IN (${ids})`,
    versions: `id IN (${ids})`,
    schedules: `id IN (${ids})`,
    trash: `kind = 'document' AND type IS NOT NULL AND type NOT IN (${marks})`,
    // Last, so the other tables' subqueries still find the documents.
    documents: `type NOT IN (${marks})`
  };
  function params(name: BackupTable) {
    return name === "trash" || name === "documents" ? known : [...known, ...known];
  }
  const rows = emptyCounts();
  const statements: D1Statement[] = [];
  for(const name of Object.keys(where) as BackupTable[]) {
    const counted = await first<{ n: number }>(db, `SELECT count(*) AS n FROM ${staging(name)} WHERE ${where[name]}`, params(name));
    rows[name] = counted?.n ?? 0;
    statements.push(db.prepare(`DELETE FROM ${staging(name)} WHERE ${where[name]}`).bind(...params(name)));
  }
  return { statements, rows };
}
