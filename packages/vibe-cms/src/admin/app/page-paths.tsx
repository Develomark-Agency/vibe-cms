import { useQuery } from "@tanstack/react-query";
import { ChevronRightIcon, CornerDownRightIcon, FileTextIcon, FilesIcon, FolderIcon, LockIcon } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  blocksSaving,
  buildTree,
  checkPath,
  cleanPath,
  cleanSegment,
  countPages,
  findNode,
  joinPath,
  ownerOf,
  parentOf,
  segmentsOf,
  suggestPaths,
  type OwnedPath,
  type PagePath,
  type PagePaths,
  type PathNode,
  type PathVerdict
} from "../../page-paths.ts";
import { Button } from "../components/ui/button.tsx";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../components/ui/dialog.tsx";
import { cn } from "../lib/utils.ts";
import { collectionLabel, useAdmin } from "./context.tsx";
import type { Issue } from "../../schema/validate.ts";

const EMPTY: PagePaths = { pages: [], owned: [], redirects: [], patterns: [] };

/** Where the site's pages live in the language being edited. Refreshed now and then: others add pages too. */
export function usePagePaths(enabled = true): PagePaths {
  const { cms, locale } = useAdmin();
  const query = useQuery({
    queryKey: ["page-paths", locale],
    queryFn: () => cms.actions.pages.paths({ locale }),
    staleTime: 10_000,
    enabled
  });
  return query.data ?? EMPTY;
}

/**
 * The page's `path` problems that block publishing (taken, or another collection's address), as issues
 * the editor counts with the schema's own. The Path field shows them itself, as you type.
 */
export function usePathIssues(enabled: boolean, path: unknown, self: string | null, live: string | null): Issue[] {
  const { config } = useAdmin();
  const data = usePagePaths(enabled);
  return useMemo(() => {
    if(!enabled || typeof path !== "string") return [];
    return checkPath({ input: path, data, self, live }).flatMap(verdict => {
      if(verdict.kind === "taken") return [{ path: ["path"], message: takenText(verdict.page) }];
      if(verdict.kind === "owned") return [{ path: ["path"], message: ownedText(verdict.owner, type => collectionLabel(config, type)) }];
      return [];
    });
  }, [enabled, path, self, live, data, config]);
}

function takenText(page: PagePath): string {
  return page.live
    ? `“${page.title ?? "Another page"}” already lives at ${page.path}.`
    : `“${page.title ?? "Another page"}” is going to ${page.path} in someone's unpublished changes.`;
}

/** The host the site is served at, shown before paths so they read as addresses. */
function siteHost(): string {
  return typeof location === "undefined" ? "" : location.host;
}

/** A level's label: the page's title, or for a group its path. */
function nodeTitle(node: PathNode, siteName = "Home"): string {
  if(node.page?.title) return node.page.title;
  if(node.path === "/") return siteName;
  return node.page ? "Untitled" : `/${node.segment}`;
}

/** Pages under a level, not counting its own. */
function pagesUnder(node: PathNode): number {
  return countPages(node) - (node.page ? 1 : 0);
}

type TileKind = "page" | "group" | "parent" | "locked" | "self";

function tileKind(node: PathNode): TileKind {
  if(!node.page) return "group";
  return node.children.length ? "parent" : "page";
}

const tileLook: Record<TileKind, string> = {
  page: "raised text-foreground",
  self: "raised text-foreground",
  parent: "bg-foreground text-background",
  group: "border border-dashed border-foreground/30 text-muted-foreground",
  locked: "bg-foreground/[0.04] text-muted-foreground/70"
};

/** The square at the start of a row: raised for a page, dashed for a group, filled for a page with pages under it. */
function Tile({ kind, size = "md" }: { kind: TileKind, size?: "sm" | "md" }) {
  const Icon = kind === "group" ? FolderIcon : kind === "parent" ? FilesIcon : kind === "locked" ? LockIcon : FileTextIcon;
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center",
        size === "sm" ? "size-6 rounded-[7px] [&_svg]:size-3.5" : "size-8 rounded-[9px] [&_svg]:size-4",
        tileLook[kind]
      )}
    >
      <Icon />
    </span>
  );
}

/** The input both the field and the dialog use: the site's host, then the path in mono. */
function AddressInput({ value, onChange, onBlur, onKeyDown, onFocus, invalid, readOnly, id, inputRef, ...aria }: {
  value: string,
  onChange(value: string): void,
  onBlur?(): void,
  onFocus?(): void,
  onKeyDown?(event: KeyboardEvent<HTMLInputElement>): void,
  invalid: boolean,
  readOnly?: boolean,
  id?: string,
  inputRef?: React.Ref<HTMLInputElement>,
  "aria-controls"?: string,
  "aria-expanded"?: boolean,
  "aria-activedescendant"?: string,
  "aria-label"?: string
}) {
  const host = siteHost();
  return (
    <div
      className={cn(
        "flex h-8 w-full min-w-0 items-center rounded-[10px] border border-transparent well px-2.5 font-mono text-[13px] transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50",
        invalid && "border-destructive ring-3 ring-destructive/20 dark:border-destructive/50 dark:ring-destructive/40",
        readOnly && "bg-muted/40 text-muted-foreground"
      )}
      onMouseDown={event => {
        // Clicking the host puts the caret in the path.
        if(event.target === event.currentTarget || (event.target as HTMLElement).dataset.host !== undefined) {
          event.preventDefault();
          (event.currentTarget.querySelector("input") as HTMLInputElement | null)?.focus();
        }
      }}
    >
      {/* On a phone the path needs the room more than the host does. */}
      {host && <span data-host className="hidden shrink-0 cursor-text text-muted-foreground select-none sm:inline">{host}</span>}
      <input
        ref={inputRef}
        id={id}
        value={value}
        readOnly={readOnly}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        role="combobox"
        aria-autocomplete="list"
        aria-invalid={invalid || undefined}
        {...aria}
        placeholder="/about"
        onChange={event => onChange(event.target.value)}
        onBlur={onBlur}
        onFocus={onFocus}
        onKeyDown={onKeyDown}
        className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground/60"
      />
    </div>
  );
}

const tone = {
  error: { text: "text-destructive", dot: "bg-destructive" },
  warning: { text: "text-amber-700 dark:text-amber-400", dot: "bg-amber-600 dark:bg-amber-400" },
  info: { text: "text-muted-foreground", dot: "bg-muted-foreground/60" }
} as const;

function VerdictText({ verdict }: { verdict: PathVerdict }) {
  const { config } = useAdmin();
  switch(verdict.kind) {
    case "taken": return <>{takenText(verdict.page)}</>;
    case "owned": return <>{ownedText(verdict.owner, label => collectionLabel(config, label))}</>;
    case "redirect": return <>A redirect starts here. Publishing pauses it while this page lives here.</>;
    case "covered": return <>The redirect from {verdict.from} sends visitors to {verdict.to}, so they won't see this page.</>;
    case "typo": return <>Nothing lives under {verdict.missing} yet. Did you mean {verdict.suggestion}?</>;
    case "new-group": return <>Nothing lives under {verdict.group} yet. It becomes a new group.</>;
    case "cleaned": return <>Saved as {verdict.to}.</>;
    case "move": return <>Live at {verdict.from} today. Publishing moves it and can add a redirect from {verdict.from}.</>;
  }
}

function ownedText(owner: OwnedPath, label: (type: string) => string): string {
  return owner.exact ? `${owner.prefix} is taken by ${label(owner.type)}.` : `Addresses under ${owner.prefix} are taken by ${label(owner.type)}.`;
}

/** Why a row is locked, on hover. A prefix claim leaves its own address free for a page. */
function lockedTip(owner: OwnedPath, label: string): string {
  return owner.exact ? `${owner.prefix} is taken by ${label}.` : `Pages can't go under ${owner.prefix}: those addresses are taken by ${label}. A page can live at ${owner.prefix} itself.`;
}

/** What a path's checks say, under the field: problems first, then notes. Nothing when all is well. */
export function PathVerdicts({ verdicts, empty, onFix }: { verdicts: PathVerdict[], empty: boolean, onFix(path: string): void }) {
  if(empty) return null;
  const problems = verdicts.filter(v => v.level !== "info" || v.kind === "new-group");
  const notes = verdicts.filter(v => v.level === "info" && v.kind !== "new-group");
  if(problems.length === 0 && notes.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 text-[13px]" aria-live="polite">
      {problems.map(verdict => (
        <div key={verdict.kind} className="flex flex-col gap-1">
          <Line level={verdict.level}><VerdictText verdict={verdict} /></Line>
          {verdict.kind === "typo" ? (
            <button type="button" className="w-fit pl-3.5 text-left text-foreground underline underline-offset-2 hover:no-underline" onClick={() => onFix(verdict.fixed)}>
              Use <span className="font-mono">{verdict.fixed}</span>
            </button>
          ) : null}
        </div>
      ))}
      {notes.map(verdict => <p key={verdict.kind} className="text-muted-foreground"><VerdictText verdict={verdict} /></p>)}
    </div>
  );
}

function Line({ level, children }: { level: keyof typeof tone, children: ReactNode }) {
  return (
    <p className={cn("flex items-baseline gap-2", tone[level].text)}>
      <span aria-hidden className={cn("size-1.5 shrink-0 translate-y-[-1px] rounded-full", tone[level].dot)} />
      <span>{children}</span>
    </p>
  );
}

/** Bold for the part of a suggestion that matches what's typed. */
function Highlighted({ path, typed }: { path: string, typed: string }) {
  const query = typed.startsWith("/") ? typed : `/${typed}`;
  if(path.startsWith(query)) return <><strong className="font-semibold">{query}</strong>{path.slice(query.length)}</>;
  return <>{path}</>;
}

export interface PathFieldProps {
  id: string,
  value: string,
  onChange(value: string): void,
  readOnly: boolean,
  /** Problems the schema or server found, shown by the field already. */
  invalid: boolean,
  /** The page being edited, or null before it's first saved. */
  self: string | null,
  /** Where the page lives now, when published. */
  live: string | null,
  /** The page's title, for the dialog and a first path. */
  title: string
}

/**
 * The pages collection's Path field: a text field that suggests existing paths as you type (Tab
 * completes, arrows choose, Esc closes), says what the path would mean under it, and opens the
 * Place page dialog from Browse.
 */
export function PathField({ id, value, onChange, readOnly, invalid, self, live, title }: PathFieldProps) {
  const data = usePagePaths();
  const tree = useMemo(() => buildTree(data.pages, self ?? undefined), [data, self]);
  const verdicts = useMemo(() => checkPath({ input: value, data, self, live, tree }), [value, data, self, live, tree]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [browsing, setBrowsing] = useState(false);
  const listId = useId();
  const suggestions = useMemo(() => suggestPaths(tree, value).filter(node => !ownerOf(node.path, data.owned)), [tree, value, data.owned]);
  const showing = open && !readOnly && suggestions.length > 0;
  useEffect(() => setActive(0), [value]);

  function complete(node: PathNode) {
    // A group has no page of its own, so keep going inside it.
    onChange(node.page || node.children.length === 0 ? node.path : `${node.path}/`);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if(!showing) {
      if(event.key === "ArrowDown" && suggestions.length) {
        setOpen(true);
        event.preventDefault();
      }
      return;
    }
    if(event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive(i => (i + (event.key === "ArrowDown" ? 1 : -1) + suggestions.length) % suggestions.length);
    } else if(event.key === "Tab" && !event.shiftKey) {
      const node = suggestions[active];
      if(node && node.path !== value) {
        event.preventDefault();
        complete(node);
      }
    } else if(event.key === "Enter") {
      const node = suggestions[active];
      if(node) {
        event.preventDefault();
        complete(node);
        setOpen(false);
      }
    } else if(event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  }

  return (
    <div className="flex flex-col gap-2" data-invalid={blocksSaving(verdicts) || undefined}>
      <div className="flex items-start gap-2">
        <div className="relative min-w-0 flex-1">
          <AddressInput
            id={id}
            value={value}
            readOnly={readOnly}
            invalid={invalid || blocksSaving(verdicts)}
            onChange={next => {
              onChange(next);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => {
              setOpen(false);
              // Messy input is tidied once you leave the field, not under your fingers.
              if(value.trim() && cleanPath(value) !== value) onChange(cleanPath(value));
            }}
            onKeyDown={onKeyDown}
            aria-controls={listId}
            aria-expanded={showing}
            aria-activedescendant={showing ? `${listId}-${active}` : undefined}
          />
          {showing && (
            <ul id={listId} role="listbox" aria-label="Existing paths" className="absolute top-full right-0 left-0 z-30 mt-1.5 max-h-72 overflow-y-auto rounded-[14px] floating p-1">
              {suggestions.map((node, i) => (
                <li
                  key={node.path}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  // Picking mustn't blur the input first.
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => {
                    complete(node);
                    setOpen(false);
                  }}
                  onMouseMove={() => setActive(i)}
                  className={cn("flex cursor-default items-center gap-2.5 rounded-[10px] px-2 py-1.5", i === active && "bg-foreground/[0.06]")}
                >
                  <Tile kind={tileKind(node)} size="sm" />
                  <span className="min-w-0 flex-1 truncate font-mono text-[13px]"><Highlighted path={node.path} typed={value} /></span>
                  <span className="truncate text-xs text-muted-foreground">{node.page ? nodeTitle(node) : `${pagesUnder(node)} ${pagesUnder(node) === 1 ? "page" : "pages"}`}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {!readOnly && <Button type="button" variant="outline" onClick={() => setBrowsing(true)}>Browse</Button>}
      </div>
      <PathVerdicts verdicts={verdicts} empty={!value.trim()} onFix={onChange} />
      {browsing && (
        <PlacePageDialog
          open={browsing}
          onOpenChange={setBrowsing}
          data={data}
          self={self}
          live={live}
          title={title}
          current={value}
          onPlace={path => {
            onChange(path);
            setBrowsing(false);
          }}
        />
      )}
    </div>
  );
}

/** A row in a column: an existing level, a locked address, or the page being placed. */
type Row =
  | { kind: "node", node: PathNode }
  | { kind: "locked", segment: string, owner: OwnedPath }
  /** A page living at the start of another collection's addresses (a page at /posts): pickable as a page, but nothing can go inside it. */
  | { kind: "sealed", node: PathNode, owner: OwnedPath }
  | { kind: "self", segment: string };

function segmentOf(row: Row): string {
  return row.kind === "node" || row.kind === "sealed" ? row.node.segment : row.segment;
}

/** The rows of a level: what's there, another collection's addresses beside it, and the page being placed when it lands here. */
function rowsAt(level: PathNode | null, levelPath: string, owned: readonly OwnedPath[], self: string | null): Row[] {
  const rows: Row[] = [];
  const children = level?.children ?? [];
  for(const child of children) {
    const owner = ownerOf(child.path, owned);
    rows.push(owner ? { kind: "locked", segment: child.segment, owner } : { kind: "node", node: child });
  }
  for(const owner of owned) {
    if(parentOf(owner.prefix) !== levelPath) continue;
    const segment = segmentsOf(owner.prefix).at(-1)!;
    const index = rows.findIndex(row => segmentOf(row) === segment);
    const existing = index >= 0 ? rows[index]! : null;
    if(existing) rows.splice(index, 1);
    // A prefix claim leaves the level itself free: a page living there stays, but nothing can go inside it.
    rows.push(!owner.exact && existing?.kind === "node" && existing.node.page ? { kind: "sealed", node: existing.node, owner } : { kind: "locked", segment, owner });
  }
  if(self !== null) rows.push({ kind: "self", segment: self });
  return rows.sort((a, b) => segmentOf(a).localeCompare(segmentOf(b)));
}

/** How far to scroll the columns so the last one ends at the right edge. */
function lastColumnLeft(element: HTMLElement): number {
  const last = [...element.querySelectorAll<HTMLElement>(":scope > section")].at(-1);
  return last ? Math.max(0, last.offsetLeft + last.offsetWidth - element.clientWidth) : 0;
}

interface PlaceProps {
  open: boolean,
  onOpenChange(open: boolean): void,
  data: PagePaths,
  self: string | null,
  live: string | null,
  title: string,
  /** The path in the field when the dialog opened. */
  current: string,
  onPlace(path: string): void
}

/**
 * The site as left-to-right columns, so a page's ancestry reads across the row. The Address field and
 * the columns stay in sync: click a row to put the page inside it, a column's Move here slot to put it
 * at that level, or type and the columns follow. Moving and renaming both happen here.
 */
export function PlacePageDialog({ open, onOpenChange, data, self, live, title, current, onPlace }: PlaceProps) {
  const { config, site } = useAdmin();
  const initial = current.trim() ? cleanPath(current) : "";
  const [address, setAddress] = useState(initial || `/${cleanSegment(title) || "new-page"}`);
  const tree = useMemo(() => buildTree(data.pages, self ?? undefined), [data, self]);
  const path = cleanPath(address);
  const verdicts = useMemo(() => checkPath({ input: address, data, self, live, tree }), [address, data, self, live, tree]);
  const empty = !address.trim();
  // At `/` the page is the home page: it is the top level itself, not a row in it.
  const home = !empty && path === "/";
  const segment = segmentsOf(path).at(-1) ?? "";
  const parent = parentOf(path) ?? "/";
  // The columns from the top level to where the page lands; always at least the top level.
  const levels = ["/", ...segmentsOf(parent).map((_, i, all) => `/${all.slice(0, i + 1).join("/")}`)];
  // Keep the column the page lands in in view: at once when the dialog opens, smoothly as it changes.
  const scroller = useRef<HTMLDivElement | null>(null);
  const attachScroller = useCallback((element: HTMLDivElement | null) => {
    scroller.current = element;
    if(element) element.scrollLeft = lastColumnLeft(element);
  }, []);
  useEffect(() => {
    const element = scroller.current;
    element?.scrollTo({ left: lastColumnLeft(element), behavior: "smooth" });
  }, [levels.length]);

  const before = initial ? { parent: parentOf(initial) ?? "/", segment: segmentsOf(initial).at(-1) ?? "" } : null;
  const moved = before !== null && before.parent !== parent;
  const renamed = before !== null && before.segment !== segment;
  const action = !before ? "Place" : moved && renamed ? "Move & rename" : moved ? "Move" : renamed ? "Rename" : "Move";
  const unchanged = before !== null && !moved && !renamed;
  const blocked = blocksSaving(verdicts) || empty;

  function placeUnder(level: string) {
    setAddress(joinPath(level, segment || cleanSegment(title) || "new-page"));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(88vh,46rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
        <div className="flex flex-col gap-4 p-5 pb-4">
          <DialogHeader>
            <DialogTitle>Place “{title || "Untitled"}”</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium" htmlFor="place-address">Address</label>
            <AddressInput
              id="place-address"
              value={address}
              onChange={setAddress}
              onBlur={() => address.trim() && setAddress(cleanPath(address))}
              invalid={blocksSaving(verdicts)}
              onKeyDown={event => {
                if(event.key === "Enter" && !blocked && !unchanged) {
                  event.preventDefault();
                  onPlace(path);
                }
              }}
            />
            <PathVerdicts verdicts={verdicts.filter(v => v.kind !== "move")} empty={!address.trim()} onFix={setAddress} />
          </div>
        </div>
        <div ref={attachScroller} className="relative flex min-h-0 flex-1 overflow-x-auto border-t bg-muted/30">
          {levels.map((level, i) => {
            const node = findNode(tree, level);
            const last = i === levels.length - 1;
            const next = levels[i + 1];
            // A level under another collection's addresses: it can't take pages, so it shows locked and empty.
            const lockedBy = data.owned.find(o => !o.exact && (level === o.prefix || level.startsWith(`${o.prefix}/`)));
            const lands = last && !empty && !home;
            const rows = lockedBy ? [] : rowsAt(node, level, data.owned, lands ? segment : null);
            return (
              <section key={level} aria-label={level === "/" ? "Home" : level} className="flex w-72 shrink-0 flex-col border-r bg-background">
                {home && level === "/" ? (
                  <header className="flex items-center gap-2.5 border-b px-4 py-3">
                    <Tile kind="self" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{title || "Untitled"}</span>
                      <span className="block truncate font-mono text-xs text-muted-foreground">/</span>
                    </span>
                    <span className="shrink-0 rounded-full bg-foreground/[0.07] px-2 py-0.5 text-[11px] font-medium">Home page</span>
                  </header>
                ) : <header className="flex items-center gap-2.5 border-b px-4 py-3">
                  <Tile kind={lockedBy ? "locked" : node?.page ? (node.children.length ? "parent" : "page") : "group"} />
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-sm font-medium", !node && !lockedBy && "font-mono")}>
                      {lockedBy ? collectionLabel(config, lockedBy.type) : node ? nodeTitle(node, site.name) : level}
                    </span>
                    {node || lockedBy ? <span className="block truncate font-mono text-xs text-muted-foreground">{level}</span>
                      : <span className="block truncate text-xs text-muted-foreground">New group</span>}
                  </span>
                </header>}
                <ul className="flex-1 overflow-y-auto p-2">
                  {lockedBy ? <li className="px-2 py-6 text-center text-xs text-muted-foreground">Pages can't go here.</li> : null}
                  {/* Every column the page isn't in has a slot for it, showing the address it would get. */}
                  {!lockedBy && !lands ? (
                    <li>
                      <MoveHereRow to={joinPath(level, segment || cleanSegment(title) || "new-page")} onClick={() => placeUnder(level)} />
                    </li>
                  ) : null}
                  {rows.map(row => (
                    <li key={`${row.kind}:${segmentOf(row)}`}>
                      <ColumnRow row={row} title={title} selected={row.kind === "node" && row.node.path === next} onPick={placeUnder} ownerLabel={type => collectionLabel(config, type)} />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
        <DialogFooter className="m-0 rounded-b-[22px] sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legend">
            <span className="flex items-center gap-1.5"><span className="size-3 rounded-[4px] raised" />Page</span>
            <span className="flex items-center gap-1.5"><span className="size-3 rounded-[4px] border border-dashed border-foreground/30" />Group, no page</span>
            <span className="flex items-center gap-1.5"><span className="size-3 rounded-[4px] bg-foreground" />Page with pages under it</span>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {live && live !== path && <span className="text-xs text-muted-foreground">Moves from {live} when published</span>}
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="button" disabled={blocked || unchanged} onClick={() => onPlace(path)}>{action}</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A slot at the top of a column: put the page at this level, at the address shown. */
function MoveHereRow({ to, onClick }: { to: string, onClick(): void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group/slot my-0.5 flex w-full items-center gap-2.5 rounded-[12px] border border-dashed border-foreground/15 px-2 py-1.5 text-left text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-[9px] border border-dashed border-current/40"><CornerDownRightIcon className="size-4" /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">Move here</span>
        <span className="block truncate font-mono text-xs">{to}</span>
      </span>
    </button>
  );
}

function ColumnRow({ row, title, selected, onPick, ownerLabel }: { row: Row, title: string, selected: boolean, onPick(level: string): void, ownerLabel(type: string): string }) {
  if(row.kind === "self") {
    return (
      <div className="my-0.5 flex items-center gap-2.5 rounded-[12px] border border-dashed border-foreground/40 px-2 py-1.5">
        <Tile kind="self" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{title || "Untitled"}</span>
          <span className="block truncate font-mono text-xs text-muted-foreground">/{row.segment}</span>
        </span>
        <span className="shrink-0 rounded-full bg-foreground/[0.07] px-2 py-0.5 text-[11px] font-medium">This page</span>
      </div>
    );
  }
  if(row.kind === "sealed") {
    return (
      <div className="my-0.5 flex items-center gap-2.5 rounded-[12px] px-2 py-1.5" title={lockedTip(row.owner, ownerLabel(row.owner.type))}>
        <Tile kind="page" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{nodeTitle(row.node)}</span>
          <span className="block truncate font-mono text-xs text-muted-foreground">/{row.node.segment}</span>
        </span>
        <LockIcon aria-label="Nothing can go inside" className="size-3.5 shrink-0 text-muted-foreground" />
      </div>
    );
  }
  if(row.kind === "locked") {
    const label = ownerLabel(row.owner.type);
    return (
      <div className="my-0.5 flex items-center gap-2.5 rounded-[12px] px-2 py-1.5 text-muted-foreground" title={lockedTip(row.owner, label)}>
        <Tile kind="locked" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{label}</span>
          <span className="block truncate font-mono text-xs">/{row.segment}</span>
        </span>
      </div>
    );
  }
  const { node } = row;
  const under = pagesUnder(node);
  return (
    <button
      type="button"
      onClick={() => onPick(node.path)}
      aria-current={selected || undefined}
      className={cn(
        "my-0.5 flex w-full items-center gap-2.5 rounded-[12px] px-2 py-1.5 text-left transition-colors hover:bg-foreground/[0.04] focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        selected && "bg-foreground/[0.07] hover:bg-foreground/[0.07]"
      )}
    >
      <Tile kind={tileKind(node)} />
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate text-sm", node.page ? "font-medium" : "font-mono font-medium")}>{node.page ? nodeTitle(node) : `/${node.segment}`}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {node.page ? <span className="font-mono">/{node.segment}</span> : "No page of its own"}
        </span>
      </span>
      {node.page && !node.page.live && <span className="shrink-0 rounded-full bg-foreground/[0.07] px-1.5 py-0.5 text-[11px] text-muted-foreground">Draft</span>}
      {under > 0 && <span className="shrink-0 text-xs tabular-nums text-muted-foreground" aria-label={`${under} ${under === 1 ? "page" : "pages"} inside`}>{under}</span>}
      {/* Every row opens: clicking puts the page inside it. */}
      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}
