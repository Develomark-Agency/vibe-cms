import { CalendarClockIcon } from "lucide-react";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import { Input } from "../../components/ui/input.tsx";
import { cn } from "../../lib/utils.ts";
import { VARIABLES_TYPE } from "../../../variables/schema.ts";
import { formatDate } from "../context.tsx";
import { Segmented } from "../segmented.tsx";
import { BlastRadius, variableKeys } from "./blast-radius.tsx";
import { PersonRow } from "./person-row.tsx";
import type { Review } from "./use-review.ts";

/** Beside the changes: when it goes out, what it touches, whether the old address redirects, and who's in the review. */
export function ReviewSidebar({ review, type }: { review: Review, type: string }) {
  const {
    locale, canPublish, canRedirect, changes, suggestion, redirect, setRedirect, error, mode, setMode, when, setWhen, scheduled, existing,
    branches, nameOf, faceOf, rows, chosen, undecided, counted, reason, arrival, discardFor, waiting, waitingNames, leftOut
  } = review;

  // Like the editor's sidebar: what's going on, and who. Under the changes on a phone, which come first.
  // Pinned while the changes scroll, and never taller than the window under the app bar and this header (10.5rem): the people list scrolls instead.
  return (
    <aside className={cn("flex flex-col gap-4 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-10.5rem)]", arrival)}>
      {canPublish && !changes.isPending && rows.length > 0 && (
        <section className={cn("flex flex-col gap-3 rounded-[16px] p-4 elevated", error && "shadow-[inset_0_0_0_1px] shadow-destructive/30")} aria-label="When">
          <Segmented<"now" | "later"> fill label="When" value={mode} onChange={setMode} options={[{ value: "now", label: "Publish now" }, { value: "later", label: <><CalendarClockIcon className="size-3.5" /> Schedule</> }]} />
          {scheduled && (
            <div className="flex flex-col gap-1.5">
              <Input type="datetime-local" value={when} onChange={event => setWhen(event.target.value)} aria-label="When to publish" />
              <p className="text-xs text-muted-foreground">The selected changes are captured now. Edits saved after this aren't included.</p>
              {existing && <p className="text-xs text-violet-700 dark:text-violet-300">Already scheduled for {formatDate(existing.runAt)}. Scheduling again replaces it.</p>}
            </div>
          )}
          <div className="flex flex-col gap-1.5 text-sm">
            {error ? <p className="text-destructive">{error}</p> : reason ? <p className="text-muted-foreground">{reason}</p> : (
              <p>{counted} will be {scheduled ? `scheduled${when ? ` for ${formatDate(new Date(when).toISOString())}` : ""}` : "published"}.</p>
            )}
            {undecided > 0 && (
              <p className="text-amber-700 dark:text-amber-400">{waitingNames} {waiting.length === 1 ? "needs" : "need"} a choice. Until you choose, {waiting.length === 1 ? "it stays" : "they stay"} unpublished.</p>
            )}
            {(leftOut > 0 || undecided > 0) && <p className="text-xs text-muted-foreground">Anything left out stays saved as unpublished changes.</p>}
          </div>
        </section>
      )}
      {type === VARIABLES_TYPE && chosen.length > 0 && <BlastRadius keys={variableKeys(chosen)} locale={locale} />}
      {canRedirect && suggestion.data && (
        <section className="flex flex-col gap-2 rounded-[16px] p-4 elevated" aria-label="Redirect">
          <h3 className="text-sm font-medium">The page's address changes</h3>
          {suggestion.data.exists ? (
            <p className="text-sm text-muted-foreground">There's already a redirect from <code className="font-mono break-words">{suggestion.data.from}</code>.</p>
          ) : (
            <label className="flex items-start gap-2 text-sm">
              <Checkbox className="mt-0.5" checked={redirect} onCheckedChange={checked => setRedirect(Boolean(checked))} aria-label={`Redirect ${suggestion.data.from} to ${suggestion.data.to}`} />
              <span className="min-w-0">
                Redirect <code className="font-mono break-words">{suggestion.data.from}</code> → <code className="font-mono break-words">{suggestion.data.to}</code>
                <span className="block text-xs text-muted-foreground">So links and search results to the old address keep working{scheduled ? ". It's added when the schedule runs." : "."}</span>
              </span>
            </label>
          )}
        </section>
      )}
      {branches.length > 0 && (
        <section className="flex min-h-0 flex-col gap-2 rounded-[16px] p-4 elevated">
          <h3 className="shrink-0 text-sm font-medium">{branches.length === 1 ? "1 person" : `${branches.length} people`}</h3>
          <ul className="-mx-1.5 flex min-h-0 flex-col gap-1 overflow-y-auto px-1.5 max-lg:max-h-96">
            {branches.map(branch => (
              <PersonRow key={branch.owner} branch={branch} name={nameOf(branch.owner)} face={faceOf(branch.owner)} onDiscard={discardFor(branch.owner)} />
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
}
