import { useMemo, useState } from "react";
import { textDiff, trimDiff } from "../../../changes/text.ts";
import { cn } from "../../lib/utils.ts";

/** Long text as the words that changed, with a little around each change; "Show all" for the rest. */
export function LongDiff({ before, after, compact }: { before: string, after: string, compact?: boolean }) {
  const [full, setFull] = useState(false);
  const parts = useMemo(() => textDiff(before, after), [before, after]);
  const trimmed = useMemo(() => trimDiff(parts, compact ? 5 : 8), [parts, compact]);
  const shown = full ? parts : trimmed.parts;
  const added = parts.filter(p => p.op === "add").reduce((n, p) => n + p.text.trim().split(/\s+/).filter(Boolean).length, 0);
  const removed = parts.filter(p => p.op === "remove").reduce((n, p) => n + p.text.trim().split(/\s+/).filter(Boolean).length, 0);
  return (
    <div className="flex flex-col gap-1">
      <p className={cn("text-sm leading-relaxed whitespace-pre-wrap break-words", full ? "max-h-72 overflow-y-auto" : compact && "line-clamp-4")}>
        {shown.map((part, i) => (
          part.op === "same" ? <span key={i} className="text-muted-foreground">{part.text}</span>
            // A removal right before an addition gets a gap, so "old" and "new" don't read as one word.
            : part.op === "add" ? <ins key={i} className="rounded-[3px] bg-emerald-500/15 text-emerald-900 no-underline dark:text-emerald-200">{part.text}</ins>
              : <del key={i} className={cn("rounded-[3px] bg-red-500/10 text-red-800/80 decoration-red-500/50 dark:text-red-300/80", shown[i + 1]?.op === "add" && "mr-1")}>{part.text}</del>
        ))}
      </p>
      <span className="flex items-center gap-2 text-[11px] text-muted-foreground tabular-nums">
        {added > 0 && <span className="text-emerald-700 dark:text-emerald-400">+{added} {added === 1 ? "word" : "words"}</span>}
        {removed > 0 && <span className="text-red-700/80 dark:text-red-400/80">−{removed}</span>}
        {(trimmed.trimmed || full) && (
          <span role="button" tabIndex={0} className="cursor-pointer underline underline-offset-3 hover:text-foreground"
            onClick={event => {
              event.stopPropagation();
              setFull(!full);
            }}
            onKeyDown={event => {
              if(event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                event.stopPropagation();
                setFull(!full);
              }
            }}>
            {full ? "Show only changes" : "Show all"}
          </span>
        )}
      </span>
    </div>
  );
}
