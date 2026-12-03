import { ArrowRightIcon } from "lucide-react";
import type { CheckedChange } from "../../../changes/index.ts";
import { isLongText, plainText } from "../../../changes/text.ts";
import { cn } from "../../lib/utils.ts";
import { AssetThumb } from "./asset-thumb.tsx";
import { LongDiff } from "./long-diff.tsx";
import { Old, Quiet } from "./quiet.tsx";
import { Value } from "./value.tsx";

/**
 * One change, shown the way its field needs: a short value as old → new, long text as the words that
 * changed, rich text by its text, media as thumbnails, lists as what was added and removed, blocks by
 * what happened to them. Fields with nothing to show (code, custom widgets) say only that they changed.
 */
export function ChangeView({ change, live, compact }: { change: CheckedChange, live?: unknown, compact?: boolean }) {
  const before = live !== undefined && change.status === "stale" ? live : change.before;
  switch(change.kind) {
    case "add":
      return <BlockLine tone="add" label="Added" value={change.after} />;
    case "remove":
      return <BlockLine tone="remove" label="Removed" value={change.before} />;
    case "move":
      return <span className="text-sm text-muted-foreground">Moved {Number(change.after) < Number(change.before) ? "up" : "down"}, to position {Number(change.after) + 1}</span>;
  }
  if(change.detail === "changed-only" && change.field !== "asset") {
    const a = plainText(before);
    const b = plainText(change.after);
    if(a !== null || b !== null) return a === b ? <Quiet>Formatting changed</Quiet> : <LongDiff before={a ?? ""} after={b ?? ""} compact={compact} />;
    return <Quiet>Changed (this field has no preview)</Quiet>;
  }
  if(change.field === "asset") {
    return (
      <span className="flex flex-wrap items-center gap-2">
        {before !== undefined && <span className="opacity-60"><AssetThumb value={before} /></span>}
        {before !== undefined && <ArrowRightIcon className="size-3.5 text-muted-foreground" />}
        <AssetThumb value={change.after} />
      </span>
    );
  }
  if(change.field === "array" && Array.isArray(change.after)) return <ListDiff change={change} before={Array.isArray(before) ? before : []} />;
  if(typeof change.after === "string" && isLongText(before, change.after)) {
    return <LongDiff before={typeof before === "string" ? before : ""} after={change.after} compact={compact} />;
  }
  if(before === undefined || before === null || before === "") return <span className="text-sm"><Value change={change} value={change.after} /></span>;
  if(change.after === undefined || change.after === null || change.after === "") return <span className="text-sm"><Old><Value change={change} value={before} /></Old> <Quiet>cleared</Quiet></span>;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm">
      <Old><Value change={change} value={before} /></Old>
      <ArrowRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 break-words"><Value change={change} value={change.after} /></span>
    </span>
  );
}

/**
 * One side of a choice: just its value, since live shows once on "Keep live". Long text is clamped,
 * media is a thumbnail, and anything structural (a block added or moved) says what happened.
 */
export function OptionValue({ change, live }: { change: CheckedChange, live: unknown }) {
  if(change.kind !== "set") return <ChangeView change={change} live={live} compact />;
  if(change.field === "asset") return <AssetThumb value={change.after} stretch />;
  if(change.detail === "changed-only") {
    const text = plainText(change.after);
    return text ? <p className="line-clamp-3 text-sm whitespace-pre-wrap">{text}</p> : <ChangeView change={change} live={live} compact />;
  }
  if(change.field === "asset") return <AssetThumb value={change.after} stretch />;
  if(change.field === "array") return <ChangeView change={change} live={live} compact />;
  return <p className="line-clamp-3 text-sm break-words"><Value change={change} value={change.after} /></p>;
}

/** A list of simple values: what it gains and loses. */
function ListDiff({ change, before }: { change: CheckedChange, before: unknown[] }) {
  const after = change.after as unknown[];
  const was = before.map(v => JSON.stringify(v));
  const now = after.map(v => JSON.stringify(v));
  const added = after.filter((_, i) => !was.includes(now[i]!));
  const removed = before.filter((_, i) => !now.includes(was[i]!));
  if(!added.length && !removed.length) return <Quiet>Reordered</Quiet>;
  return (
    <span className="flex flex-wrap gap-1">
      {added.map((v, i) => <span key={`+${i}`} className="rounded-full bg-emerald-500/12 px-2 text-xs leading-5 text-emerald-800 dark:text-emerald-300">+ <Value change={change} value={v} single /></span>)}
      {removed.map((v, i) => <span key={`-${i}`} className="rounded-full bg-red-500/10 px-2 text-xs leading-5 text-red-800/80 line-through dark:text-red-300/80"><Value change={change} value={v} single /></span>)}
    </span>
  );
}

/** An added or removed block: what kind, and the first thing it says. */
function BlockLine({ tone, label, value }: { tone: "add" | "remove", label: string, value: unknown }) {
  const summary = blockSummary(value);
  return (
    <span className="flex min-w-0 items-center gap-2 text-sm">
      <span className={cn("shrink-0 rounded-full px-1.5 text-[11px] font-medium",
        tone === "add" ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400" : "bg-red-500/10 text-red-700 dark:text-red-400")}>{label}</span>
      {summary && <span className={cn("min-w-0 truncate", tone === "remove" ? "text-muted-foreground line-through decoration-red-500/40" : "text-muted-foreground")}>{summary}</span>}
    </span>
  );
}

/** The first readable text in a block: a heading, a quote, the start of its rich text. */
function blockSummary(value: unknown): string | null {
  const text = plainText(value);
  if(text) return text.split("\n")[0]!.slice(0, 120);
  let found: string | null = null;
  function visit(v: unknown) {
    if(found) return;
    if(typeof v === "string" && /\s/.test(v.trim()) && !/^(https?:|\/)/.test(v)) found = v.slice(0, 120);
    else if(Array.isArray(v)) v.forEach(visit);
    else if(v && typeof v === "object") Object.entries(v).forEach(([key, inner]) => key !== "type" && key !== "_key" && visit(inner));
  }
  visit(value);
  return found;
}
