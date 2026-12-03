import { randomString } from "../oidc.ts";

export function newId(prefix: string) {
  return `${prefix}_${randomString(12)}`;
}
