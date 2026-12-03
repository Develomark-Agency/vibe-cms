import { HttpError } from "../../config.ts";
import { eq } from "drizzle-orm";
import { createDb } from "../../db/client.ts";
import { meta } from "../../db/schema.ts";
import { first, newId } from "../db.ts";
import type { Engine } from "../engine/index.ts";
import { guard } from "./guard.ts";
import { activeRestore, dropStatements, lock, prepared, RESTORE_KEY, RESTORE_STALE, stagingStatements, type RestoreLock } from "./restore-state.ts";
import { BACKUP_FORMAT, BACKUP_TABLES, counts, staging, type BackupTable } from "./tables.ts";
import { fileTotals, typeHashes, type BackupManifest } from "./snapshot.ts";

/** Format 1 kept one shared `draft` per document; its drafts restore as their last editor's branch. */
const READS_FORMATS = new Set([1, 2]);

export interface RestoreCheck {
  ok: boolean,
  /** Reasons the snapshot can't be restored here. */
  problems: string[],
  /** Things to know that don't stop a restore. */
  warnings: string[],
  current: { tables: Record<BackupTable, number>, files: { count: number, bytes: number } }
}

export async function check(engine: Engine, snapshot: BackupManifest, options: { skipUnknownTypes?: boolean } = {}): Promise<RestoreCheck> {
  guard(engine, "read");
  const problems: string[] = [];
  const warnings: string[] = [];
  if(!READS_FORMATS.has(snapshot.format)) problems.push(`This snapshot is format ${snapshot.format}; this site reads format ${BACKUP_FORMAT}. Update vibe-cms on the site.`);
  const hashes = await typeHashes(engine);
  for(const [type, info] of Object.entries(snapshot.types ?? {})) {
    if(!(type in hashes)) {
      if(info.documents > 0 && options.skipUnknownTypes) warnings.push(`The snapshot's ${info.documents} "${type}" documents are left out: this site has no "${type}" content type.`);
      else if(info.documents > 0) problems.push(`The snapshot has ${info.documents} "${type}" documents, and this site has no "${type}" content type. Deploy the code that defines it first, or leave them out (\`--skip-unknown-types\`).`);
    } else if(info.hash && info.hash !== hashes[type] && info.documents > 0) {
      warnings.push(`"${type}" changed since the snapshot. Its documents restore as they were saved; any that no longer fit show their issues in the editor (vibe-cms docs schema-changes).`);
    }
  }
  const locales = new Set(engine.config.locales ?? [engine.config.defaultLocale ?? "en"]);
  const missing = (snapshot.locales ?? []).filter(locale => !locales.has(locale));
  if(missing.length) warnings.push(`The snapshot has languages this site doesn't: ${missing.join(", ")}. Those translations restore but stay hidden until the site adds them.`);
  if((snapshot.files?.count ?? 0) > 0 && !engine.state.storage) problems.push("The snapshot has files and this site has no `storage` binding (an R2 bucket).");
  if(snapshot.siteId !== engine.state.siteId) warnings.push(`The snapshot is of another site (${snapshot.name ?? snapshot.siteId}). This site keeps its own ID and sign-in.`);
  const [tables, files] = await Promise.all([counts(engine.db, name => BACKUP_TABLES[name].table), fileTotals(engine.db)]);
  return { ok: problems.length === 0, problems, warnings, current: { tables, files } };
}

/**
 * Starts a restore, or with `resume` picks one up where it stopped. Nothing live changes
 * until `restoreCommit`.
 */
export async function restoreBegin(engine: Engine, input: { manifest: BackupManifest, resume?: string, force?: boolean, skipUnknownTypes?: boolean }) {
  guard(engine, "write");
  const result = await check(engine, input.manifest, { skipUnknownTypes: input.skipUnknownTypes });
  if(!result.ok) throw new HttpError(422, `This snapshot can't be restored here: ${result.problems[0]}`, { problems: result.problems, warnings: result.warnings });
  const current = await lock(engine);
  if(input.resume && current?.id === input.resume && Boolean(current.skipUnknownTypes) === Boolean(input.skipUnknownTypes)) {
    await engine.db.batch(stagingStatements(engine.db, false));
    return { restoreId: current.id, resumed: true, warnings: result.warnings };
  }
  if(current && Date.now() - current.startedAt < RESTORE_STALE && !input.force) {
    throw new HttpError(409, `Another restore has been in progress since ${new Date(current.startedAt).toISOString()} (by ${current.by}). Resume it, cancel it, or pass \`force\`.`, { restoreId: current.id });
  }
  const next: RestoreLock = {
    id: newId("restore"),
    startedAt: Date.now(),
    by: engine.scope.session?.email ?? engine.scope.session?.sub ?? "site",
    from: { siteId: input.manifest.siteId, takenAt: input.manifest.takenAt },
    ...input.skipUnknownTypes ? { skipUnknownTypes: true } : {}
  };
  await engine.db.batch([
    ...stagingStatements(engine.db, true),
    prepared(engine.db, createDb(engine.db).insert(meta).values({ key: RESTORE_KEY, value: JSON.stringify(next) })
      .onConflictDoUpdate({ target: meta.key, set: { value: JSON.stringify(next) } }))
  ]);
  return { restoreId: next.id, resumed: false, warnings: result.warnings };
}

/** Drops a restore's staging tables. Files it uploaded stay in the bucket; nothing points at new ones. */
export async function restoreCancel(engine: Engine, input: { restoreId: string }) {
  guard(engine, "write");
  await activeRestore(engine, input.restoreId);
  await engine.db.batch([...dropStatements(engine.db), prepared(engine.db, createDb(engine.db).delete(meta).where(eq(meta.key, RESTORE_KEY)))]);
  return { cancelled: true as const };
}

export async function restoreStatus(engine: Engine) {
  guard(engine, "read");
  const current = await lock(engine);
  if(!current) return { restore: null };
  const staged = await counts(engine.db, name => staging(name)).catch(() => null);
  const files = await first<{ n: number }>(engine.db, "SELECT count(*) AS n FROM vibe_restore_files").catch(() => null);
  return { restore: { ...current, staged, files: files?.n ?? 0, stale: Date.now() - current.startedAt >= RESTORE_STALE } };
}
