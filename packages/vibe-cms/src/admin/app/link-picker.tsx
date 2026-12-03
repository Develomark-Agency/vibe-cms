import { useQuery } from "@tanstack/react-query";
import { ArrowRightIcon, FileTextIcon, GlobeIcon, HashIcon, LinkIcon, MailIcon, PhoneIcon, SquareArrowOutUpRightIcon, XIcon, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { linkableTypes } from "../../config.ts";
import { isExternalHref, isLinkValue, linkTarget, linkTypes, normalizeAnchor, withAnchor } from "../../links.ts";
import type { LinkSchema, LinkTarget } from "../../schema/types.ts";
import type { LinkDocument, LinkSection } from "../../handler/engine/index.ts";
import { hasSections } from "../../sections.ts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select.tsx";
import { Button } from "../components/ui/button.tsx";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "../components/ui/command.tsx";
import { Input } from "../components/ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover.tsx";
import { Spinner } from "../components/ui/spinner.tsx";
import { Tip } from "../components/ui/tooltip.tsx";
import { cn } from "../lib/utils.ts";
import { collectionLabel, collectionSchema, collectionSettings, useAdmin } from "./context.tsx";
import { Delayed } from "./delayed.tsx";
import { navIcons } from "./icons.ts";
import { Link } from "./router.tsx";
import { StatusDot } from "./status.tsx";

/** What a link holds, as the picker edits it: a document (with an optional section) or a URL. */
export type LinkPick = { to: LinkTarget, anchor?: string } | { href: string };

/** A link value from whatever is stored, or undefined when it isn't one. */
export function asLinkPick(value: unknown): LinkPick | undefined {
  if(!isLinkValue(value)) return undefined;
  const target = linkTarget(value);
  if(target) {
    const anchor = normalizeAnchor((value as { anchor?: unknown }).anchor);
    return { to: target, ...(anchor ? { anchor } : {}) };
  }
  return { href: (value as { href: string }).href };
}

/** The icon a collection shows in the navigation, for a document of it. */
export function CollectionIcon({ type, className }: { type: string, className?: string }) {
  const { config } = useAdmin();
  const name = collectionSettings(config, type).icon;
  const Icon = (name && navIcons[name]) || FileTextIcon;
  return <Icon className={className} />;
}

function externalIcon(href: string): LucideIcon {
  if(/^mailto:/i.test(href)) return MailIcon;
  if(/^tel:/i.test(href)) return PhoneIcon;
  return GlobeIcon;
}

/** Text someone typed or pasted that reads as an address rather than a search. */
export function looksLikeAddress(text: string): boolean {
  return /^(\/|https?:\/\/|www\.|mailto:|tel:)/i.test(text.trim());
}

/** A typed address as a link would store it: `www.example.com` gets its `https://`. */
function asHref(text: string): string {
  const trimmed = text.trim();
  return /^www\./i.test(trimmed) ? `https://${trimmed}` : trimmed;
}

function useDebounced<T>(value: T, ms = 150): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

/** Title, address and status of a linked document, as the picker shows it. */
export function useLinkedDocument(target: LinkTarget | undefined) {
  const { cms, locale } = useAdmin();
  return useQuery({
    queryKey: ["link-document", target?.type, target?.id, locale],
    enabled: Boolean(target),
    queryFn: async () => (await cms.actions.links.describe({ targets: [target!], locale })).documents[0] ?? null,
    retry: false
  });
}

export interface LinkSearchProps {
  /** The collections it may link to; every collection whose documents have an address when omitted. */
  types?: string[],
  /** Whether URLs are allowed too. */
  external: boolean,
  onPick(link: LinkPick, document?: LinkDocument): void,
  placeholder?: string,
  className?: string
}

/**
 * One search box across every collection a link may point at, results grouped by collection with each
 * document's title and address. A pasted address on the site offers the document there instead; any other
 * URL is kept as an external link where that's allowed.
 */
export function LinkSearch({ types: allowed, external, onPick, placeholder, className }: LinkSearchProps) {
  const { cms, config, locale } = useAdmin();
  const types = allowed ?? linkableTypes(config);
  const [search, setSearch] = useState("");
  const query = useDebounced(search.trim());
  const address = looksLikeAddress(query);
  const href = asHref(query);
  const onSite = address && /^(\/|https?:\/\/)/i.test(href);

  const results = useQuery({
    queryKey: ["link-search", types, locale, query],
    enabled: !address && types.length > 0,
    queryFn: () => cms.actions.links.search({ query: query || undefined, types, locale, limit: 30 }),
    placeholderData: previous => previous
  });
  const match = useQuery({
    queryKey: ["link-match", locale, href],
    enabled: onSite,
    queryFn: () => cms.actions.links.match({ url: href, locale }),
    retry: false
  });

  const matched = match.data?.link && match.data.document ? { link: match.data.link, document: match.data.document } : null;
  const matchedAllowed = matched && types.includes(matched.link.to.type);
  const externalOk = external && isExternalHref(href) && !(matched && matchedAllowed && href.startsWith("/"));
  const groups = types.map(type => ({ type, docs: (results.data?.results ?? []).filter(doc => doc.type === type) })).filter(group => group.docs.length);
  const loading = address ? onSite && match.isLoading : results.isLoading;

  // Without cmdk's own filtering, it keeps a selection that's gone once results change: select the first
  // result whenever they do, so Enter picks it.
  const values = address
    ? [...(matched && matchedAllowed ? [`doc:${matched.document.type}/${matched.document.id}`] : []), ...(externalOk ? [`href:${href}`] : [])]
    : groups.flatMap(group => group.docs.map(doc => `doc:${doc.type}/${doc.id}`));
  const [selected, setSelected] = useState("");
  const first = values[0] ?? "";
  const key = values.join("\n");
  useEffect(() => {
    setSelected(first);
  }, [key]);

  return (
    <Command shouldFilter={false} className={className} value={selected} onValueChange={setSelected}>
      <CommandInput
        placeholder={placeholder ?? (external ? "Search pages, or paste a URL…" : "Search pages, or paste one's address…")}
        value={search}
        onValueChange={setSearch}
      />
      <CommandList className="max-h-80">
        {loading && <Delayed><div className="flex justify-center p-4"><Spinner /></div></Delayed>}
        {address && !loading && (
          <>
            {matched && matchedAllowed && (
              <CommandGroup heading="On this site">
                <CommandItem value={`doc:${matched.document.type}/${matched.document.id}`} onSelect={() => onPick(matched.link, matched.document)}>
                  <CollectionIcon type={matched.document.type} className="text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      Link to the <strong className="font-medium">{matched.document.title}</strong> {collectionLabel(config, matched.document.type, false).toLowerCase()} instead
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">So the link follows it if its address changes</span>
                  </span>
                </CommandItem>
              </CommandGroup>
            )}
            {matched && !matchedAllowed && (
              <p className="px-3 py-2 text-xs text-muted-foreground">
                That address is the {collectionLabel(config, matched.document.type, false).toLowerCase()} “{matched.document.title}”, which this link can't point at.
              </p>
            )}
            {externalOk && (
              <CommandGroup heading={matched && matchedAllowed ? "Or keep the address" : "Web address"}>
                <CommandItem value={`href:${href}`} onSelect={() => onPick({ href })}>
                  {(() => {
                    const Icon = externalIcon(href);
                    return <Icon className="text-muted-foreground" />;
                  })()}
                  <span className="min-w-0 flex-1 truncate">Link to {href}</span>
                </CommandItem>
              </CommandGroup>
            )}
            {!matched && !externalOk && (
              <p className="px-3 py-4 text-center text-sm text-muted-foreground">
                {!external ? "No page on this site lives at that address. Links here go to pages on the site: search for one."
                  : onSite && href.startsWith("/") ? "No page lives at that address."
                    : "That isn't a link this field takes: use https://, mailto: or tel:."}
              </p>
            )}
          </>
        )}
        {!address && !loading && (
          <>
            {types.length === 0 && <p className="px-3 py-4 text-center text-sm text-muted-foreground">No collection here has pages with addresses to link to.</p>}
            {types.length > 0 && <CommandEmpty>{query ? "Nothing found." : "No pages yet."}</CommandEmpty>}
            {groups.map(({ type, docs }) => (
              <CommandGroup key={type} heading={<span className="flex items-center gap-1.5"><CollectionIcon type={type} className="size-3.5" />{collectionLabel(config, type)}</span>}>
                {docs.map(doc => (
                  <CommandItem key={`${doc.type}/${doc.id}`} value={`doc:${doc.type}/${doc.id}`} onSelect={() => onPick({ to: { type: doc.type, id: doc.id } }, doc)}>
                    <StatusDot status={doc.status} />
                    <span className="min-w-0 flex-1 truncate">{doc.title}</span>
                    {doc.url && <span className="max-w-[45%] shrink-0 truncate font-mono text-xs text-muted-foreground">{doc.url}</span>}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
            {external && !query && (
              <p className="px-3 pt-1 pb-2 text-xs text-muted-foreground">Paste a URL to link outside the site, or to mailto: or tel:.</p>
            )}
          </>
        )}
      </CommandList>
    </Command>
  );
}

/**
 * The chosen link: the document's title, its collection's icon and the address it resolves to, or the URL.
 * `onChange` is set for the picker's own trigger, so clicking it changes the link.
 */
export function LinkSummary({ link, className }: { link: LinkPick, className?: string }) {
  const { config } = useAdmin();
  const target = "to" in link ? link.to : undefined;
  const document = useLinkedDocument(target);
  if(!target) {
    const href = (link as { href: string }).href;
    const Icon = externalIcon(href);
    return (
      <span className={cn("flex min-w-0 items-center gap-2", className)}>
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">{href}</span>
      </span>
    );
  }
  const doc = document.data;
  const anchor = (link as { anchor?: string }).anchor;
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      <CollectionIcon type={target.type} className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 text-left">
        <span className="flex items-center gap-1.5">
          <span className={cn("truncate", document.isSuccess && !doc && "text-destructive")}>
            {document.isLoading ? "Loading…" : doc ? doc.title : "Missing document"}
          </span>
          {doc && doc.status === "draft" && (
            <Tip label="Not published yet: the link has no address on the live site until it is.">
              <StatusDot status="draft" />
            </Tip>
          )}
        </span>
        <span className="block truncate font-mono text-xs text-muted-foreground">
          {doc?.url ? withAnchor(doc.url, anchor) : doc ? `${collectionLabel(config, target.type, false)} without an address` : `${target.type} ${target.id}`}
        </span>
      </span>
    </span>
  );
}

/** Opens a link's target: the document in the editor, or the URL in a new tab. */
export function OpenLinkButton({ link }: { link: LinkPick }) {
  if("to" in link) {
    return (
      <Tip label="Open the document">
        <Button variant="ghost" size="icon-sm" aria-label="Open the document" nativeButton={false} render={<Link to={`/content/${link.to.type}/${link.to.id}`} />}>
          <SquareArrowOutUpRightIcon />
        </Button>
      </Tip>
    );
  }
  const openable = /^(https?:|mailto:|tel:)/i.test(link.href) && !link.href.includes("{{");
  return (
    <Tip label="Open the link">
      <Button variant="ghost" size="icon-sm" aria-label="Open the link" disabled={!openable} nativeButton={false}
        render={<a href={openable ? link.href : undefined} target="_blank" rel="noopener noreferrer" />}>
        <SquareArrowOutUpRightIcon />
      </Button>
    </Tip>
  );
}

/** The sections a link to this document can jump to, from your working copy of it. */
export function useLinkedSections(target: LinkTarget | undefined, enabled = true) {
  const { cms, locale } = useAdmin();
  return useQuery({
    queryKey: ["link-sections", target?.type, target?.id, locale],
    enabled: Boolean(target) && enabled,
    queryFn: async () => (await cms.actions.links.describe({ targets: [target!], locale, sections: true })).documents[0]?.sections ?? [],
    retry: false
  });
}

/** `#estimate`, with its block and heading: how a section reads in the picker. */
function sectionText(section: LinkSection): string {
  return `#${section.id} · ${section.title ? `${section.label}: ${section.title}` : section.label}`;
}

/**
 * The section of the linked page to go to. For a document whose blocks have Section IDs, a choice of its
 * sections, by block and ID; a section ID already stored that the page doesn't have stays, marked as missing.
 * For other documents (pages built from templates), a free-text ID.
 */
export function LinkSectionInput({ target, value, onChange, readOnly, id }: {
  target: LinkTarget,
  value: string | undefined,
  onChange(anchor: string | undefined): void,
  readOnly?: boolean,
  id?: string
}) {
  const { config } = useAdmin();
  const sectioned = target.type in config.schemas && hasSections(collectionSchema(config, target.type));
  const sections = useLinkedSections(target, sectioned);
  const [text, setText] = useState(value ?? "");
  useEffect(() => setText(value ?? ""), [value, target.id]);
  if(sectioned) {
    const list = sections.data ?? [];
    const missing = value !== undefined && sections.isSuccess && !list.some(section => section.id === value);
    const items = [
      { value: "", label: "Top of the page" },
      ...list.map(section => ({ value: section.id, label: sectionText(section) })),
      ...(missing ? [{ value: value!, label: `#${value} · not on this page` }] : [])
    ];
    return (
      <div className="flex flex-col gap-1">
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <HashIcon className="size-3.5 shrink-0" />
          <span className="sr-only">Section</span>
          <Select items={items} value={value ?? ""} onValueChange={next => onChange(next ? String(next) : undefined)} disabled={readOnly}>
            <SelectTrigger id={id} size="sm" className={cn("w-full min-w-0 justify-between text-xs", missing && "text-destructive")} aria-invalid={missing || undefined}>
              <SelectValue placeholder="Top of the page" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">Top of the page</SelectItem>
              {list.map(section => (
                <SelectItem key={section.id} value={section.id}>
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="font-mono text-xs">#{section.id}</span>
                    <span className="truncate text-muted-foreground">{section.title ? `${section.label}: ${section.title}` : section.label}</span>
                    {!section.live && <Tip label="Only in unpublished changes so far"><StatusDot status="draft" /></Tip>}
                  </span>
                </SelectItem>
              ))}
              {missing && <SelectItem value={value!}><span className="font-mono text-xs text-destructive">#{value}</span> <span className="text-destructive">not on this page</span></SelectItem>}
            </SelectContent>
          </Select>
        </label>
        {missing && <p className="pl-5.5 text-xs text-destructive">The page has no section #{value} any more, so the link goes to the top of the page. Choose one of its sections.</p>}
        {sections.isSuccess && !list.length && <p className="pl-5.5 text-xs text-muted-foreground">None of this page's blocks has a Section ID yet.</p>}
      </div>
    );
  }
  return (
    <label className="flex items-center gap-2 text-sm text-muted-foreground">
      <HashIcon className="size-3.5 shrink-0" />
      <span className="sr-only">Section</span>
      <Input
        id={id}
        value={text}
        disabled={readOnly}
        placeholder="Section on the page (optional), e.g. pricing"
        className="h-8 font-mono text-xs"
        onChange={event => {
          setText(event.target.value);
          onChange(normalizeAnchor(event.target.value));
        }}
      />
    </label>
  );
}

/** The editor's control for `v.link()` fields: a chip for the chosen link, a search to pick one, and its section. */
export function LinkControl({ schema, value, onChange, readOnly, invalid, id }: {
  schema: LinkSchema,
  value: unknown,
  onChange(value: LinkPick | undefined): void,
  readOnly: boolean,
  invalid: boolean,
  id: string
}) {
  const { config } = useAdmin();
  const [open, setOpen] = useState(false);
  const types = linkTypes(schema, linkableTypes(config));
  const current = asLinkPick(value);
  const search = (
    <PopoverContent className="w-96 p-0" align="start">
      <LinkSearch
        types={types}
        external={Boolean(schema.external)}
        onPick={link => {
          // Picking the same document again keeps its section.
          const keep = current && "to" in current && "to" in link && current.to.id === link.to.id && !link.anchor ? { anchor: current.anchor } : {};
          onChange({ ...link, ...("to" in link && keep.anchor ? keep : {}) });
          setOpen(false);
        }}
      />
    </PopoverContent>
  );
  if(!current) {
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={
          <Button id={id} variant="outline" disabled={readOnly} aria-invalid={invalid} className="w-full max-w-md justify-start font-normal text-muted-foreground">
            <LinkIcon />
            {schema.external ? "Choose a page or paste a URL…" : "Choose a page…"}
          </Button>
        } />
        {search}
      </Popover>
    );
  }
  return (
    <div className="flex max-w-md flex-col gap-2">
      <div className={cn("flex items-center gap-1 rounded-[10px] border bg-background p-1 pl-1", invalid && "border-destructive")}>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger render={
            <button id={id} type="button" disabled={readOnly} aria-label="Change the link"
              className="flex min-w-0 flex-1 items-center rounded-[8px] px-2 py-1 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:hover:bg-transparent">
              <LinkSummary link={current} className="flex-1" />
              {!readOnly && <ArrowRightIcon className="ml-2 size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity [button:hover>&]:opacity-100" />}
            </button>
          } />
          {search}
        </Popover>
        <OpenLinkButton link={current} />
        {!readOnly && (
          <Tip label="Remove the link">
            <Button variant="ghost" size="icon-sm" aria-label="Remove the link" onClick={() => onChange(undefined)}><XIcon /></Button>
          </Tip>
        )}
      </div>
      {"to" in current && (
        <LinkSectionInput
          target={current.to}
          value={current.anchor}
          readOnly={readOnly}
          onChange={anchor => onChange({ to: current.to, ...(anchor ? { anchor } : {}) })}
        />
      )}
    </div>
  );
}
