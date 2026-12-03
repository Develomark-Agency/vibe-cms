import { HttpError } from "../../config.ts";
import { first, run } from "../db.ts";
import type { Engine } from "../engine/index.ts";
import { guard } from "./guard.ts";
import { activeRestore } from "./restore-state.ts";
import { signedLink } from "./signed-links.ts";
import { staging } from "./tables.ts";

/** Larger files are restored in parts: Workers accept request bodies of 100 MB on most plans. Tests lower these. */
export const UPLOAD_LIMITS = { single: 90 * 1024 * 1024, part: 50 * 1024 * 1024 };

const ASSET_KEY = /^assets\/[\w-]{1,80}$/;

/**
 * Says whether the site still needs a file's bytes: `present` when the bucket already has
 * them, else where to send them. The file must belong to an asset already sent with `restoreRows`.
 */
export async function restoreFile(engine: Engine, input: { restoreId: string, key: string, size: number, mime: string, etag?: string, lost?: boolean }) {
  guard(engine, "write");
  await activeRestore(engine, input.restoreId);
  if(!ASSET_KEY.test(input.key)) throw new HttpError(400, `"${input.key}" isn't a media key`);
  const storage = engine.state.storage;
  if(!storage) throw new HttpError(501, "No `storage` binding: restoring files needs an R2 bucket");
  const listed = await first(
    engine.db,
    `SELECT 1 FROM ${staging("assets")} WHERE key = ? UNION SELECT 1 FROM ${staging("trash")} WHERE kind = 'asset' AND json_extract(payload, '$.key') = ?`,
    [input.key, input.key]
  );
  if(!listed) throw new HttpError(409, `No asset in this restore uses "${input.key}". Send the assets and trash tables with \`backups.restoreRows\` first.`);
  const head = storage.head ? await storage.head(input.key) : null;
  // The snapshot never had the bytes: the asset comes back and shows as a broken file, rather than blocking the restore.
  if(input.lost) {
    await run(engine.db, "INSERT OR IGNORE INTO vibe_restore_files (key) VALUES (?)", [input.key]);
    return { status: head ? "present" as const : "lost" as const };
  }
  if(head && head.size === input.size && (!input.etag || head.httpEtag === input.etag)) {
    await run(engine.db, "INSERT OR IGNORE INTO vibe_restore_files (key) VALUES (?)", [input.key]);
    return { status: "present" as const };
  }
  const params = { op: "put", restore: input.restoreId, size: String(input.size), type: input.mime };
  if(input.size <= UPLOAD_LIMITS.single) {
    return { status: "upload" as const, upload: { method: "PUT", url: await signedLink(engine, input.key, params) } };
  }
  if(!storage.createMultipartUpload) throw new HttpError(501, `"${input.key}" is ${input.size} bytes, more than one request can carry, and this storage binding can't upload in parts`);
  return { status: "upload" as const, multipart: { url: await signedLink(engine, input.key, params), partSize: UPLOAD_LIMITS.part } };
}
