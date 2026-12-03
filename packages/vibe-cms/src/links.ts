import type { AnySchema, LinkSchema, LinkTarget, LiteralSchema, ObjectSchema, OptionalSchema } from "./schema/types.ts";

// Helpers for link fields (`v.link()`) and rich text links, shared by the engine, the editor and site code.

/**
 * What an external link may hold: an `http(s)://` URL, `mailto:`, `tel:`, or a path on the site that no
 * document owns (`/search`). Checked once variables are filled in, so `tel:{{phone}}` passes when the
 * variable holds a number. A path can't start `//` or `/\`: browsers read both as another host.
 */
const EXTERNAL = /^(?:https?:\/\/[^\s/?#]+\S*|mailto:\S+|tel:[^\n]+|\/(?![/\\])\S*)$/i;

/** Whether an external link's URL is one a link field accepts. */
export function isExternalHref(href: string): boolean {
  return EXTERNAL.test(href.trim());
}

/** A section ID, without the `#`: no spaces. */
const ANCHOR = /^[^\s#]+$/;

/** `#pricing` and ` pricing ` → `pricing`; empty → undefined. */
export function normalizeAnchor(anchor: unknown): string | undefined {
  if(typeof anchor !== "string") return undefined;
  const trimmed = anchor.trim().replace(/^#/, "").trim();
  return trimmed === "" ? undefined : trimmed;
}

/** Whether a (normalized) anchor is a usable section ID. */
export function isAnchor(anchor: string): boolean {
  return ANCHOR.test(anchor);
}

/** An address with its anchor: `/services/packing` + `pricing` → `/services/packing#pricing`. */
export function withAnchor(url: string, anchor: string | undefined): string {
  return anchor ? `${url}#${anchor}` : url;
}

/** An external URL as a page should use it: `tel:` numbers lose their spaces (`tel:(555) 010-2030` → `tel:(555)010-2030`). */
export function outputHref(href: string): string {
  const trimmed = href.trim();
  return /^tel:/i.test(trimmed) ? trimmed.replace(/\s+/g, "") : trimmed;
}

/** Whether a stored value has the shape of a link: `{ to: { type, id } }` or `{ href }`. */
export function isLinkValue(value: unknown): value is { to?: LinkTarget, anchor?: string, href?: string } {
  if(typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const v = value as { to?: unknown, href?: unknown };
  if(v.to !== undefined && v.to !== null) return isTarget(v.to);
  return typeof v.href === "string";
}

/** The document a link value points at, if any. */
export function linkTarget(value: unknown): LinkTarget | undefined {
  if(!isLinkValue(value)) return undefined;
  const to = (value as { to?: unknown }).to;
  return isTarget(to) ? { type: to.type, id: to.id } : undefined;
}

function isTarget(value: unknown): value is LinkTarget {
  return typeof value === "object" && value !== null
    && typeof (value as LinkTarget).type === "string" && typeof (value as LinkTarget).id === "string";
}

/**
 * Whether an object schema is a rich text link node (`{ kind: "link", to?, href?, children }`), whose `to` queries
 * resolve into `href` as they do for link fields. Told by shape, so it works on schemas that arrived as JSON.
 */
export function isLinkNode(schema: AnySchema): boolean {
  if(schema.type !== "object") return false;
  const shape = (schema as ObjectSchema).shape;
  const kind = shape.kind;
  const to = shape.to?.type === "optional" ? (shape.to as OptionalSchema).inner : shape.to;
  return kind?.type === "literal" && (kind as LiteralSchema).value === "link" && to?.type === "ref";
}

/** The collections a link field may point at: its `to`, else every collection whose documents have an address. */
export function linkTypes(schema: Pick<LinkSchema, "to">, linkable: readonly string[]): string[] {
  return schema.to ? [...schema.to] : [...linkable];
}

/** A link field's value for a document: what `cms.linkFor` and the editor's picker store. */
export function documentLink(type: string, id: string, anchor?: string): { to: LinkTarget, anchor?: string } {
  const normalized = normalizeAnchor(anchor);
  return { to: { type, id }, ...(normalized ? { anchor: normalized } : {}) };
}

/** A link target as a map key. */
export function targetKey(target: LinkTarget): string {
  return `${target.type}/${target.id}`;
}
