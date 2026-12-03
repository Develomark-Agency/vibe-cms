import { HttpError } from "../../config.ts";
import { signValue } from "../auth.ts";
import { getMeta, run } from "../db.ts";
import type { D1, R2 } from "../platform.ts";
import { RESTORE_KEY, type RestoreLock } from "./restore-state.ts";

/**
 * `{prefix}/api/backups/files/<key>?…&sig=`: the bytes of backups, streamed between R2 and the
 * caller. The links are signed by the actions that hand them out, so they need no session.
 * GET downloads; PUT uploads in one piece; POST `?uploads` / PUT `?uploadId&part` / POST `?uploadId`
 * uploads in parts.
 */
export async function transferRoute(request: Request, db: D1, storage: R2 | undefined, url: URL, key: string): Promise<Response> {
  if(!storage) throw new HttpError(501, "No `storage` binding");
  const params = new URLSearchParams();
  for(const name of ["op", "restore", "size", "type", "exp"]) {
    const value = url.searchParams.get(name);
    if(value !== null) params.set(name, value);
  }
  params.sort();
  const sig = url.searchParams.get("sig") ?? "";
  const expected = await signValue(db, `backup\n${key}\n${params}`);
  if(sig.length !== expected.length || !timingSafeEqual(sig, expected)) throw new HttpError(403, "Invalid link");
  if(Number(params.get("exp")) * 1000 < Date.now()) throw new HttpError(403, "This link expired. Ask for a new one.");
  const op = params.get("op");

  if(op === "get") {
    if(request.method !== "GET") throw new HttpError(405, "Use GET");
    const object = await storage.get(key);
    if(!object) throw new HttpError(404, "The bucket doesn't have this file");
    return new Response(object.body, {
      headers: {
        "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
        "content-length": String(object.size),
        etag: object.httpEtag,
        "cache-control": "no-store"
      }
    });
  }

  if(op !== "put") throw new HttpError(400, "Unknown transfer");
  const restoreId = params.get("restore")!;
  const current = await getMeta(db, RESTORE_KEY);
  if(!current || (JSON.parse(current) as RestoreLock).id !== restoreId) throw new HttpError(409, "That restore isn't in progress any more");
  const size = Number(params.get("size"));
  const contentType = params.get("type") || "application/octet-stream";

  async function arrived(): Promise<Response> {
    if(storage!.head) {
      const head = await storage!.head(key);
      if(!head || head.size !== size) {
        throw new HttpError(422, `The file arrived with ${head?.size ?? 0} of ${size} bytes. Upload it again.`);
      }
    }
    await run(db, "INSERT OR IGNORE INTO vibe_restore_files (key) VALUES (?)", [key]);
    return Response.json({ key, size });
  }

  const uploadId = url.searchParams.get("uploadId");
  if(request.method === "PUT" && !uploadId) {
    if(!request.body) throw new HttpError(400, "Expected the file as the body");
    const length = Number(request.headers.get("content-length"));
    if(length && length !== size) throw new HttpError(400, `Expected ${size} bytes, got ${length}`);
    await storage.put(key, request.body, { httpMetadata: { contentType } });
    return arrived();
  }
  if(!storage.createMultipartUpload || !storage.resumeMultipartUpload) throw new HttpError(501, "This storage binding can't upload in parts");
  if(request.method === "POST" && url.searchParams.has("uploads")) {
    const upload = await storage.createMultipartUpload(key, { httpMetadata: { contentType } });
    return Response.json({ uploadId: upload.uploadId });
  }
  if(!uploadId) throw new HttpError(400, "Expected uploadId");
  const upload = storage.resumeMultipartUpload(key, uploadId);
  if(request.method === "PUT") {
    const part = Number(url.searchParams.get("part"));
    if(!Number.isInteger(part) || part < 1 || part > 10_000) throw new HttpError(400, "part must be 1-10000");
    if(!request.body) throw new HttpError(400, "Expected the part as the body");
    return Response.json(await upload.uploadPart(part, request.body));
  }
  if(request.method === "POST") {
    const body = await request.json().catch(() => null) as { parts?: Array<{ partNumber: number, etag: string }> } | null;
    if(!Array.isArray(body?.parts) || body.parts.length === 0) throw new HttpError(400, "Expected { parts: [{ partNumber, etag }] }");
    await upload.complete(body.parts);
    return arrived();
  }
  if(request.method === "DELETE") {
    await upload.abort();
    return new Response(null, { status: 204 });
  }
  throw new HttpError(405, "Unsupported method");
}

function timingSafeEqual(a: string, b: string): boolean {
  let diff = 0;
  for(let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
