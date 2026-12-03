import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { blocksSaving, buildTree, checkPath, cleanPath, cleanSegment, findNode, joinPath, parentOf, segmentsOf, type PagePaths } from "../../../page-paths.ts";
import { Button } from "../../components/ui/button.tsx";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog.tsx";
import { cn } from "../../lib/utils.ts";
import { collectionLabel, useAdmin } from "../context.tsx";
import { AddressInput } from "./address-input.tsx";
import { ColumnRow, MoveHereRow } from "./column-row.tsx";
import { nodeTitle } from "./node-labels.ts";
import { PathVerdicts } from "./path-verdicts.tsx";
import { Tile } from "./path-tile.tsx";
import { rowsAt, segmentOf } from "./place-rows.ts";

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
