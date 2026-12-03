import { signValue } from "../auth.ts";
import type { Engine } from "../engine/index.ts";

const LINK_TTL = 60 * 60;

export async function signedLink(engine: Engine, key: string, params: Record<string, string>): Promise<string> {
  const exp = String(Math.floor(Date.now() / 1000) + LINK_TTL);
  const query = new URLSearchParams({ ...params, exp });
  query.sort();
  const sig = await signValue(engine.db, `backup\n${key}\n${query}`);
  query.set("sig", sig);
  return `${engine.scope.origin}${engine.state.prefix}/api/backups/files/${key.split("/").map(encodeURIComponent).join("/")}?${query}`;
}
