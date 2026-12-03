import { useQuery } from "@tanstack/react-query";
import { LinkIcon } from "lucide-react";
import { useContext, useMemo, type ReactNode } from "react";
import type { IncomingLink } from "../../handler/engine/index.ts";
import type { DocumentData, ObjectSchema } from "../../schema/types.ts";
import type { Path } from "../../schema/validate/index.ts";
import { findSections, hasSections, type Section } from "../../sections.ts";
import { sharedContext, useAdmin } from "./context.tsx";
import { Link } from "./router.tsx";

/*
 * Renaming or removing a section that other documents link to: the editor lists the links that would no
 * longer find it, at the top of the form and under the Section ID field of a block whose ID changed.
 */

export interface SectionLinks {
  /** Links from other documents to this one that name a section. */
  links: IncomingLink[],
  /** The section IDs the form has now. */
  current: Set<string>,
  /** Each block's ID now, by the path of the block. */
  byPath: Map<string, string | undefined>,
  /** Each block's `_key`, by the path of the block. */
  keyAt: Map<string, string>,
  /** Each live block's ID, by its `_key`. */
  live: Map<string, string>
}

const SectionLinksContext = sharedContext<SectionLinks | null>("vibe-cms:section-links", null);

/** `_key` of every object in a value with one, by its path. */
function keysByPath(value: unknown, path: Path = [], out = new Map<string, string>()): Map<string, string> {
  if(Array.isArray(value)) value.forEach((item, i) => keysByPath(item, [...path, i], out));
  else if(value && typeof value === "object") {
    const key = (value as { _key?: unknown })._key;
    if(typeof key === "string") out.set(path.join("."), key);
    for(const [k, v] of Object.entries(value)) if(v && typeof v === "object") keysByPath(v, [...path, k], out);
  }
  return out;
}

/** The links into a document's sections, and what the form does to them. Null for documents without sections. */
export function useSectionLinks(type: string, id: string | null, schema: ObjectSchema, value: DocumentData | null, published: DocumentData | null): SectionLinks | null {
  const { cms, locale } = useAdmin();
  const sectioned = hasSections(schema);
  const incoming = useQuery({
    queryKey: ["links-incoming", type, id, locale],
    enabled: sectioned && id !== null,
    queryFn: () => cms.actions.links.incoming({ type, id: id!, locale, anchored: true }),
    retry: false
  });
  return useMemo(() => {
    if(!sectioned) return null;
    const links = (incoming.data?.links ?? []).filter(link => link.anchor);
    const now: Section[] = value ? findSections(schema, value) : [];
    const before = published ? findSections(schema, published) : [];
    const publishedKeys = keysByPath(published);
    const live = new Map<string, string>();
    for(const section of before) {
      const key = publishedKeys.get(section.path.join("."));
      if(key) live.set(key, section.id);
    }
    const byPath = new Map<string, string | undefined>(now.map(section => [section.path.join("."), section.id]));
    return { links, current: new Set(now.map(section => section.id)), byPath, keyAt: keysByPath(value), live };
  }, [sectioned, incoming.data, schema, value, published]);
}

export function SectionLinksProvider({ value, children }: { value: SectionLinks | null, children: ReactNode }) {
  return <SectionLinksContext.Provider value={value}>{children}</SectionLinksContext.Provider>;
}

function LinkList({ links }: { links: IncomingLink[] }) {
  return (
    <ul className="mt-1 flex flex-col gap-0.5">
      {links.slice(0, 6).map(link => (
        <li key={`${link.from.type}/${link.from.id}/${link.path.join(".")}`} className="flex min-w-0 items-center gap-1.5">
          <LinkIcon className="size-3 shrink-0" />
          <Link to={`/content/${link.from.type}/${link.from.id}`} className="truncate underline-offset-2 hover:underline">{link.from.title}</Link>
          <span className="truncate opacity-75">{link.field}{link.live ? "" : " (unpublished)"}</span>
        </li>
      ))}
      {links.length > 6 && <li className="opacity-75">and {links.length - 6} more</li>}
    </ul>
  );
}

function linksPhrase(count: number, anchor: string): string {
  return count === 1 ? `A link jumps to #${anchor}` : `${count} links jump to #${anchor}`;
}

/** At the top of the form: every linked section this page no longer has, with the links that point at it. */
export function SectionLinksBanner({ value }: { value: SectionLinks | null }) {
  if(!value) return null;
  const broken = new Map<string, IncomingLink[]>();
  for(const link of value.links) {
    if(value.current.has(link.anchor!)) continue;
    broken.set(link.anchor!, [...broken.get(link.anchor!) ?? [], link]);
  }
  if(!broken.size) return null;
  return (
    <div role="status" className="flex flex-col gap-2 rounded-[14px] bg-amber-500/10 p-3 text-sm text-amber-800 shadow-[inset_0_0_0_1px] shadow-amber-500/25 dark:text-amber-300">
      {[...broken].map(([anchor, links]) => (
        <div key={anchor}>
          <p>
            {linksPhrase(links.length, anchor)}, which this page {[...value.live.values()].includes(anchor) ? "won't have once it's published" : "doesn't have"}.
            {" "}{links.length === 1 ? "It goes" : "They go"} to the top of the page instead. Give a section the ID <span className="font-mono">{anchor}</span>, or change {links.length === 1 ? "the link" : "the links"}:
          </p>
          <LinkList links={links} />
        </div>
      ))}
    </div>
  );
}

/** Under a block's Section ID field: links to the ID it has on the live page, when it's being changed. */
export function SectionLinksWarning({ path }: { path: Path }) {
  const value = useContext(SectionLinksContext);
  if(!value) return null;
  const block = path.slice(0, -1).join(".");
  const key = value.keyAt.get(block);
  const was = key ? value.live.get(key) : undefined;
  if(!was || value.byPath.get(block) === was || value.current.has(was)) return null;
  const links = value.links.filter(link => link.anchor === was);
  if(!links.length) return null;
  return (
    <div className="mt-1.5 text-xs text-amber-800 dark:text-amber-300">
      <p>{linksPhrase(links.length, was)}, this section's ID on the live page. Once this is published {links.length === 1 ? "it goes" : "they go"} to the top of the page instead:</p>
      <LinkList links={links} />
    </div>
  );
}
