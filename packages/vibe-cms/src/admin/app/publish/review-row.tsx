import { CircleCheckIcon, ClockIcon, TriangleAlertIcon, Undo2Icon } from "lucide-react";
import { Button } from "../../components/ui/button.tsx";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import { cn } from "../../lib/utils.ts";
import { PersonFaces, type FacePerson } from "../person.tsx";
import { staggerIndex } from "../pages.tsx";
import { ChangeView } from "./change-view.tsx";
import { Choices } from "./choices.tsx";
import { FieldName } from "./field-name.tsx";
import { choiceKind, optionsOf, type Choice, type Row } from "./review-rows.ts";
import { Value } from "./value.tsx";

export function ReviewRow({ row, index, nameOf, faceOf, readOnly, ticked, onTick, choice, open, onChoose, onReopen }: {
  row: Row,
  /** Its place in the list, for the arriving cascade. */
  index: number,
  nameOf(owner: string): string,
  faceOf(owner: string): FacePerson,
  readOnly: boolean,
  ticked: boolean,
  onTick(on: boolean): void,
  choice: Choice | undefined,
  open: boolean,
  onChoose(choice: Choice): void,
  onReopen(): void
}) {
  const people = [...new Set(row.entries.map(e => e.owner))].map(faceOf);
  const settled = row.kind === "choice" && choice !== undefined && !open;
  const kind = settled ? choiceKind(choice!) : null;
  // Unsettled clashes are amber; a settled one takes the color of its answer, as its button had.
  const tone = row.kind === "clean" ? "" : !settled ? "bg-amber-500/[0.07]" : { person: "bg-emerald-500/[0.06]", live: "bg-sky-500/[0.06]", own: "bg-violet-500/[0.06]", later: "" }[kind!];
  return (
    <li style={staggerIndex(index)} className={cn("flex items-start gap-3 px-3 py-2.5 transition-colors", tone)}>
      <span className="flex h-5 w-4 shrink-0 items-center justify-center">
        {row.kind === "clean"
          ? !readOnly && <Checkbox checked={ticked} onCheckedChange={checked => onTick(Boolean(checked))} aria-label={`Publish ${row.outer.label.join(" ")}`} />
          : !settled ? <TriangleAlertIcon className="size-4 text-amber-600 dark:text-amber-400" aria-label="Needs a choice" />
            : kind === "later" ? <ClockIcon className="size-4 text-muted-foreground" aria-label="Skipped" />
              : kind === "live" ? <Undo2Icon className="size-4 text-sky-600 dark:text-sky-400" aria-label="Keeping live" />
                : <CircleCheckIcon className={cn("size-4", kind === "own" ? "text-violet-600 dark:text-violet-400" : "text-emerald-600 dark:text-emerald-400")} aria-label="Settled" />}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex min-h-5 items-center gap-2">
          <FieldName change={row.outer} />
          {row.kind === "choice" && !settled && (
            <span className="text-xs text-amber-700 dark:text-amber-400">{row.status === "conflict" ? `${optionsOf(row).length} versions` : "Live has changed"}</span>
          )}
          {settled && <Settled choice={choice!} nameOf={nameOf} with={typeof choice === "object" && "use" in choice ? optionsOf(row).find(o => o.owners.includes(choice.use))?.owners.length ?? 1 : 1} />}
          <PersonFaces people={people} className="ml-auto" />
        </div>
        {row.kind === "clean" ? (
          <ChangeView change={row.entries[0]!.change} />
        ) : settled ? (
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1"><Outcome row={row} choice={choice!} /></div>
            {!readOnly && <Button variant="ghost" size="xs" className="-my-0.5 text-muted-foreground" onClick={onReopen}>Change</Button>}
          </div>
        ) : (
          <Choices row={row} nameOf={nameOf} faceOf={faceOf} choice={choice} onChoose={onChoose} readOnly={readOnly} />
        )}
      </div>
    </li>
  );
}

/** What a settled row went with. `with` counts the people who made that version. */
function Settled({ choice, nameOf, with: together }: { choice: Choice, nameOf(owner: string): string, with: number }) {
  const first = typeof choice === "object" && "use" in choice ? nameOf(choice.use).split(/\s+/)[0]! : "";
  const text = choice === "later" ? "Skipped"
    : "value" in choice ? "Your own value"
      : choice.use === "live" ? "Keeping live"
        : together > 1 ? `Using ${first === "You" ? "yours" : first} and ${together - 1} ${together === 2 ? "other's" : "others'"}`
          : first === "You" ? "Using yours" : `Using ${first}'s`;
  return (
    <span className={cn("shrink-0 rounded-full px-1.5 text-[11px] font-medium", {
      person: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
      live: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
      own: "bg-violet-500/12 text-violet-700 dark:text-violet-300",
      later: "bg-foreground/[0.06] text-muted-foreground"
    }[choiceKind(choice)])}>
      {text}
    </span>
  );
}

/** What a settled row will publish. */
function Outcome({ row, choice }: { row: Row, choice: Choice }) {
  if(choice === "later") return <span className="text-sm text-muted-foreground">Stays unpublished.</span>;
  if("value" in choice) return <span className="text-sm"><Value change={row.outer} value={choice.value} /></span>;
  if(choice.use === "live") return <span className="text-sm text-muted-foreground">{row.live === undefined ? "Stays as it is." : <Value change={row.outer} value={row.live} />}</span>;
  const entry = row.entries.find(e => e.owner === choice.use && e.change.path === row.outer.path) ?? row.entries.find(e => e.owner === choice.use);
  return entry ? <ChangeView change={entry.change} live={row.live} /> : null;
}
