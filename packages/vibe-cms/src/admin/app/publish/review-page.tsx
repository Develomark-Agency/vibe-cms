import { CalendarClockIcon, ChevronLeftIcon, CloudUploadIcon } from "lucide-react";
import { Button } from "../../components/ui/button.tsx";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { cn } from "../../lib/utils.ts";
import { Link } from "../router.tsx";
import { ReviewRow } from "./review-row.tsx";
import { ReviewSidebar } from "./review-sidebar.tsx";
import { useReview } from "./use-review.ts";

/** Rows past which the review offers to show only what needs a choice. */
const MANY_ROWS = 6;

/**
 * The review before publishing, a page of its own (`/content/:type/:id/review`): every change, field by
 * field, whoever made it. Clean changes are ticked; a field two people changed (or that was published
 * differently since) asks for a choice, and says so once it's settled. With nothing to settle, Review
 * then Publish is two clicks. People who can't publish see the same page, without the choices.
 */
export function ReviewPage({ type, id }: { type: string, id: string }) {
  const review = useReview(type, id);
  const {
    canPublish, title, editorPath, changes, unticked, setUnticked, choices, reopened, setReopened, onlyChoices, setOnlyChoices,
    busy, when, publishButton, scheduled, nameOf, faceOf, rows, chosen, reason, publish, choose, clean, allClean, shown, conflicts
  } = review;

  return (
    <div className="flex min-h-full flex-col">
      {/* The editor's header, with this page's actions where the editor has Save and Review. */}
      <header className="sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b bg-background/95 px-4 py-2.5 backdrop-blur-md md:px-6">
        <Button variant="ghost" size="icon-sm" className="-ml-1.5 rounded-[8px] md:-ml-3.5" aria-label="Back to the editor" nativeButton={false} render={<Link to={editorPath} />}>
          <ChevronLeftIcon />
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[15px] font-semibold">{title}</h1>
          <p className="truncate text-xs text-muted-foreground">
            {changes.isPending ? "Checking what's changed…" : !rows.length ? "No unpublished changes" : canPublish ? `Review · ${chosen.length} of ${rows.length} selected` : `Review · ${rows.length} unpublished`}
          </p>
        </div>
        {canPublish && (
          <Button ref={publishButton} size="sm" disabled={busy || reason !== null || (scheduled && !when)} onClick={() => void publish()}>
            {busy ? <Spinner /> : scheduled ? <CalendarClockIcon /> : <CloudUploadIcon />} {scheduled ? "Schedule" : "Publish"}{chosen.length ? <> {chosen.length}<span className="max-sm:hidden"> {chosen.length === 1 ? "change" : "changes"}</span></> : ""}
          </Button>
        )}
      </header>

      <div className="mx-auto grid w-full max-w-6xl flex-1 items-start gap-8 px-4 py-6 md:px-8 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <main className="flex min-w-0 flex-col gap-3">
          {canPublish && rows.length > 0 && (clean.length > 1 || rows.length > MANY_ROWS) && (
            <div className="flex items-center gap-3 text-sm text-muted-foreground">
              {clean.length > 1 && (
                <label className="flex items-center gap-2">
                  <Checkbox checked={allClean} indeterminate={!allClean && clean.some(row => !unticked.has(row.id))}
                    onCheckedChange={checked => setUnticked(checked ? new Set() : new Set(clean.map(row => row.id)))} />
                  Select all
                </label>
              )}
              {conflicts > 0 && rows.length > MANY_ROWS && (
                <button type="button" className={cn("ml-auto rounded-full px-2 py-0.5 text-xs", onlyChoices ? "bg-amber-500/15 text-amber-800 dark:text-amber-300" : "hover:text-foreground")}
                  aria-pressed={onlyChoices} onClick={() => setOnlyChoices(!onlyChoices)}>
                  {onlyChoices ? `Showing ${conflicts} to decide` : `Only show ${conflicts} to decide`}
                </button>
              )}
            </div>
          )}
          {changes.isPending && <Skeleton className="h-40 w-full" />}
          {!changes.isPending && !rows.length && (
            <p className="rounded-[14px] p-6 text-center text-sm text-muted-foreground well">Everything on this document is published.</p>
          )}
          {shown.length > 0 && (
            <ul className="stagger flex flex-col divide-y overflow-hidden rounded-[16px] well">
              {shown.map((row, i) => (
                <ReviewRow
                  key={row.id}
                  index={i}
                  row={row}
                  nameOf={nameOf}
                  faceOf={faceOf}
                  readOnly={!canPublish}
                  ticked={!unticked.has(row.id)}
                  onTick={on => setUnticked(prev => {
                    const next = new Set(prev);
                    if(on) next.delete(row.id);
                    else next.add(row.id);
                    return next;
                  })}
                  choice={choices.get(row.id)}
                  open={!choices.has(row.id) || reopened.has(row.id) || (typeof choices.get(row.id) === "object" && "value" in (choices.get(row.id) as object))}
                  onChoose={choice => choose(row, choice)}
                  onReopen={() => setReopened(prev => new Set(prev).add(row.id))}
                />
              ))}
            </ul>
          )}
        </main>
        <ReviewSidebar review={review} type={type} />
      </div>
    </div>
  );
}
