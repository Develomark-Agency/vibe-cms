import { ChevronRightIcon, CornerDownRightIcon, LockIcon } from "lucide-react";
import type { OwnedPath } from "../../../page-paths.ts";
import { cn } from "../../lib/utils.ts";
import { nodeTitle, pagesUnder } from "./node-labels.ts";
import { Tile, tileKind } from "./path-tile.tsx";
import type { Row } from "./place-rows.ts";

/** Why a row is locked, on hover. A prefix claim leaves its own address free for a page. */
function lockedTip(owner: OwnedPath, label: string): string {
  return owner.exact ? `${owner.prefix} is taken by ${label}.` : `Pages can't go under ${owner.prefix}: those addresses are taken by ${label}. A page can live at ${owner.prefix} itself.`;
}

/** A slot at the top of a column: put the page at this level, at the address shown. */
export function MoveHereRow({ to, onClick }: { to: string, onClick(): void }) {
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

export function ColumnRow({ row, title, selected, onPick, ownerLabel }: { row: Row, title: string, selected: boolean, onPick(level: string): void, ownerLabel(type: string): string }) {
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
