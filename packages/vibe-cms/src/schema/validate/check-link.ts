import type { LinkSchema, TextSchema } from "../types.ts";
import { isAnchor, isExternalHref, normalizeAnchor } from "../../links.ts";
import type { Issue, ValidateOptions } from "./check.ts";
import type { Path } from "./paths.ts";
import { isRecord } from "./value-guards.ts";

/** The schema a link's `href` is checked against: text that reads variables. */
export const LINK_HREF: TextSchema = { kind: "field", type: "text" } as TextSchema;

export function checkLink(s: LinkSchema, value: unknown, path: Path, issues: Issue[], options: ValidateOptions): unknown {
  function fail(message: string, at: Path = path) {
    issues.push({ path: at, message });
    return value;
  }
  const allowed = s.to?.length ? s.to.map(type => `a ${type}`).join(" or ") : "a page on this site";
  // Text saved before the field was a link reads as a URL; the engine has already matched paths to documents.
  if(s.fromText && typeof value === "string" && value.trim() !== "") value = { href: value };
  if(!isRecord(value)) return fail(s.external ? "Must be a link: a document or a URL" : "Must be a link to a document");
  if(value.to !== undefined && value.to !== null) {
    const to = value.to;
    if(!isRecord(to) || typeof to.type !== "string" || typeof to.id !== "string" || !to.id) {
      return fail("Must be a document: { type, id }", [...path, "to"]);
    }
    if(s.to && !s.to.includes(to.type)) return fail(`Must link to ${allowed}`, [...path, "to"]);
    const anchor = normalizeAnchor(value.anchor);
    if(value.anchor !== undefined && value.anchor !== null && typeof value.anchor !== "string") fail("Must be text", [...path, "anchor"]);
    if(anchor !== undefined && !isAnchor(anchor)) fail("Must be a section ID, like pricing: no spaces", [...path, "anchor"]);
    return { to: { type: to.type, id: to.id }, ...(anchor !== undefined ? { anchor } : {}) };
  }
  if(typeof value.href === "string" && value.href.trim() !== "") {
    if(!s.external) return fail(`Must link to ${allowed}, not a URL`);
    const href = value.href.trim();
    const reads = options.text ? options.text(href, LINK_HREF) : href;
    if(!isExternalHref(reads)) return fail("Must be a URL starting with https://, mailto: or tel:, or a path like /contact", [...path, "href"]);
    return { href };
  }
  return fail("Required");
}
