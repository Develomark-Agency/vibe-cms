import { HttpError } from "../../config.ts";
import { randomString } from "../../oidc/index.ts";
import { eq, lt } from "drizzle-orm";
import { createDb } from "../../db/client.ts";
import { challenges } from "../../db/schema.ts";
import type { State } from "./config.ts";

const CHALLENGE_TTL = 5 * 60 * 1000;

export async function saveChallenge(state: State, payload: Record<string, unknown>): Promise<string> {
  const id = randomString(16);
  const orm = createDb(state.db);
  await orm.delete(challenges).where(lt(challenges.expires_at, Date.now()));
  await orm.insert(challenges).values({ id, payload: JSON.stringify(payload), expires_at: Date.now() + CHALLENGE_TTL });
  return id;
}

/** Single use: deleted as it's read. */
export async function takeChallenge<T>(state: State, id: unknown): Promise<T> {
  const [row] = typeof id === "string"
    ? await createDb(state.db).delete(challenges).where(eq(challenges.id, id)).returning({ payload: challenges.payload, expires_at: challenges.expires_at })
    : [];
  if(!row || row.expires_at < Date.now()) throw new HttpError(400, "This sign-in took too long. Try again.");
  return JSON.parse(row.payload) as T;
}
