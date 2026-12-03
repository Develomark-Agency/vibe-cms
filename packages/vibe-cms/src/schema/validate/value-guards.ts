import type { RefSchema } from "../types.ts";

/** A whole field bound to a site-wide variable: `{ $var: "phone" }`. Queries return the variable's value instead. */
export interface Binding {
  $var: string
}

/** Whether a stored value is a {@link Binding}. */
export function isBinding(value: unknown): value is Binding {
  return isRecord(value) && typeof value.$var === "string" && Object.keys(value).length === 1;
}

/** Input arrives as untrusted JSON; this is the one place it's treated as a plain object. */
export function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isRefValue(schema: RefSchema, value: unknown): boolean {
  if(schema.to) return typeof value === "string";
  return isRecord(value) && typeof value.type === "string" && typeof value.id === "string";
}

export function isAssetValue(value: unknown): value is { asset: string } {
  return isRecord(value) && typeof value.asset === "string";
}
