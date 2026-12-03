import type { DocumentData } from "../../../schema/types.ts";

/** Fills `{field}`, `{id}` and `{locale}` in a collection's preview template. */
export function fillPreview(template: string, doc: DocumentData, id: string, locale: string): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    if(key === "locale") return locale;
    if(key === "id") return id;
    const value = doc[key];
    // Slashes stay as they are, so a `{path}` placeholder can hold a whole path.
    return typeof value === "string" || typeof value === "number" ? encodeURIComponent(value).replaceAll("%2F", "/") : "";
  });
}
