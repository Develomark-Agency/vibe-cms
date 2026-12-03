import { HttpError } from "../../config.ts";
import { first } from "../db.ts";
import type { Engine } from "../engine/index.ts";
import { guard } from "./guard.ts";
import { activeRestore } from "./restore-state.ts";
import { BACKUP_TABLES, staging, type BackupTable, type TableSpec } from "./tables.ts";

function checkRow(spec: TableSpec, row: unknown, index: number): unknown[] {
  if(typeof row !== "object" || row === null || Array.isArray(row)) throw new HttpError(400, `rows[${index}] isn't an object`);
  const record = row as Record<string, unknown>;
  const extra = Object.keys(record).filter(key => !spec.columns.includes(key));
  if(extra.length) throw new HttpError(400, `rows[${index}] has columns ${spec.table} doesn't: ${extra.join(", ")}`);
  return spec.columns.map(column => {
    const value = record[column] ?? null;
    if(value !== null && typeof value !== "string" && typeof value !== "number") throw new HttpError(400, `rows[${index}].${column} must be text, a number or null`);
    if(value === null && spec.key.includes(column)) throw new HttpError(400, `rows[${index}] has no ${column}`);
    return value;
  });
}

/** Writes rows into the restore's staging table. Sending the same rows again changes nothing. */
export async function restoreRows(engine: Engine, input: { restoreId: string, table: BackupTable, rows: unknown[] }) {
  guard(engine, "write");
  await activeRestore(engine, input.restoreId);
  const spec: TableSpec = BACKUP_TABLES[input.table];
  const rows = input.table === "documents" ? input.rows.map(row => splitDraft(row)) : input.rows.map(row => ({ row, branch: null }));
  const values = rows.map(({ row }, i) => checkRow(spec, row, i));
  const legacy = rows.flatMap(({ branch }) => (branch ? [checkRow(BACKUP_TABLES.branches, branch, 0)] : []));
  if(legacy.length) {
    const branchSpec: TableSpec = BACKUP_TABLES.branches;
    const insert = `INSERT OR IGNORE INTO ${staging("branches")} (${branchSpec.columns.join(", ")}) VALUES (${branchSpec.columns.map(() => "?").join(", ")})`;
    await engine.db.batch(legacy.map(row => engine.db.prepare(insert).bind(...row)));
  }
  if(input.table === "settings" && values.some(row => row[0] !== "site")) throw new HttpError(400, "settings rows can only be the \"site\" key");
  const sql = `INSERT OR REPLACE INTO ${staging(input.table)} (${spec.columns.join(", ")}) VALUES (${spec.columns.map(() => "?").join(", ")})`;
  if(values.length) await engine.db.batch(values.map(row => engine.db.prepare(sql).bind(...row)));
  const staged = await first<{ n: number }>(engine.db, `SELECT count(*) AS n FROM ${staging(input.table)}`);
  return { written: values.length, staged: staged?.n ?? 0 };
}

/** A format 1 document row's `draft`, as the branch it becomes when it isn't what's live. */
function splitDraft(input: unknown): { row: unknown, branch: Record<string, unknown> | null } {
  if(typeof input !== "object" || input === null || !("draft" in input)) return { row: input, branch: null };
  const { draft, ...row } = input as Record<string, unknown>;
  if(draft === row.published || typeof draft !== "string") return { row, branch: null };
  return {
    row,
    branch: {
      id: row.id, locale: row.locale, owner: row.updated_by ?? "system", owner_name: null, base_ver: row.published_ver ?? null,
      base: row.published ?? null, data: draft, via: "ui", created_at: row.updated_at, updated_at: row.updated_at
    }
  };
}
