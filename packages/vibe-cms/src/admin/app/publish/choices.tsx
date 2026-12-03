import { CheckIcon, ClockIcon, PencilLineIcon, Undo2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { isLongText } from "../../../changes/text.ts";
import { Input } from "../../components/ui/input.tsx";
import { cn } from "../../lib/utils.ts";
import { PersonFaces, type FacePerson } from "../person.tsx";
import { OptionValue } from "./change-view.tsx";
import { Quiet } from "./quiet.tsx";
import { optionsOf, sameChoice, type Choice, type Row } from "./review-rows.ts";

/** How many sides of a conflict show before "N more". */
const SHOWN_OPTIONS = 4;

export function Choices({ row, nameOf, faceOf, choice, onChoose, readOnly }: {
  row: Row,
  nameOf(owner: string): string,
  faceOf(owner: string): FacePerson,
  choice: Choice | undefined,
  onChoose(choice: Choice): void,
  readOnly: boolean
}) {
  const [all, setAll] = useState(false);
  const options = optionsOf(row);
  const outer = row.outer;
  const values = options.map(o => o.entries.find(e => e.change.path === outer.path)?.change.after);
  const typable = !readOnly && outer.kind === "set" && outer.detail === "value" && outer.field === "text" && !isLongText(row.live, ...values);
  const visible = all ? options : options.slice(0, SHOWN_OPTIONS);
  const typing = typeof choice === "object" && "value" in choice;

  function who(owners: string[]) {
    // Full names: first names alone can't tell two Bobs apart. Hovering the faces lists everyone.
    const names = owners.map(o => nameOf(o)).map((n, i) => (i && n === "You" ? "you" : n));
    const said = names.length <= 2 ? names.join(" and ") : `${names[0]}, ${names[1]} and ${names.length - 2} others`;
    return said.charAt(0).toUpperCase() + said.slice(1);
  }

  return (
    <div className="flex flex-col gap-1.5" role="radiogroup" aria-label={`Which ${outer.label.join(" ")} to publish`}>
      {/* What's live comes first: the version nobody has to change anything for. */}
      <ChoiceCard tone="live" checked={sameChoice(choice, { use: "live" })} disabled={readOnly} onSelect={() => onChoose({ use: "live" })}
        head={<><Undo2Icon className="size-3.5" /> {row.status === "stale" ? "Live (updated since)" : "Live"}</>}>
        {row.live === undefined ? <Quiet>Not set</Quiet> : <OptionValue change={{ ...outer, kind: "set", after: row.live }} live={row.live} />}
      </ChoiceCard>
      {visible.map(option => (
        <ChoiceCard key={option.owners[0]} tone="person" checked={sameChoice(choice, { use: option.owners[0]! })} disabled={readOnly}
          onSelect={() => onChoose({ use: option.owners[0]! })}
          head={<><PersonFaces people={option.owners.map(faceOf)} max={5} />{option.owners.length > 1 && <span>{option.owners.length === 2 ? "Both" : `All ${option.owners.length}`} made this edit</span>}<span className="sr-only">{who(option.owners)}</span></>}>
          {option.entries.map(entry => <OptionValue key={entry.change.path} change={entry.change} live={row.live} />)}
        </ChoiceCard>
      ))}
      {options.length > SHOWN_OPTIONS && (
        <button type="button" className="w-fit text-xs text-muted-foreground underline underline-offset-3 hover:text-foreground" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show ${options.length - SHOWN_OPTIONS} more ${options.length - SHOWN_OPTIONS === 1 ? "version" : "versions"}`}
        </button>
      )}
      {typing && (
        <ChoiceCard tone="own" checked disabled={readOnly} onSelect={() => {}} head={<><PencilLineIcon className="size-3.5" /> Your own value</>}>
          <Input autoFocus value={(choice as { value: string }).value} onChange={e => onChoose({ value: e.target.value })}
            onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}
            aria-label={`Value for ${outer.label.join(" ")}`} placeholder="What to publish" />
        </ChoiceCard>
      )}
      {!readOnly && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {typable && !typing && (
            <ChoiceButton tone="own" pressed={false} onClick={() => onChoose({ value: "" })}>
              <PencilLineIcon className="size-3.5" /> Write my own
            </ChoiceButton>
          )}
          <ChoiceButton tone="later" pressed={choice === "later"} onClick={() => onChoose("later")}>
            <ClockIcon className="size-3.5" /> Skip for now
          </ChoiceButton>
        </div>
      )}
    </div>
  );
}

/**
 * One side of a choice, as a card: who (or "Live") on top, the value under it. Not a button, so a file
 * inside can still be opened; it acts as a radio by click, Enter or Space.
 */
function ChoiceCard({ tone, checked, disabled, onSelect, head, children }: {
  tone: "person" | "live" | "own",
  checked: boolean,
  disabled?: boolean,
  onSelect(): void,
  head: ReactNode,
  children: ReactNode
}) {
  const ring = { person: "shadow-primary hover:shadow-primary", live: "shadow-sky-500 hover:shadow-sky-500", own: "shadow-violet-500 hover:shadow-violet-500" }[tone];
  const color = { person: "text-muted-foreground", live: "text-sky-700 dark:text-sky-300", own: "text-violet-700 dark:text-violet-300" }[tone];
  return (
    <div
      role="radio"
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : 0}
      onClick={() => !disabled && onSelect()}
      onKeyDown={event => {
        if(disabled || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        onSelect();
      }}
      className={cn("flex flex-col gap-1.5 rounded-[10px] bg-background p-2.5 shadow-[inset_0_0_0_1px] shadow-foreground/10 transition-shadow outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        !disabled && "cursor-pointer hover:shadow-foreground/25", checked && cn("shadow-[inset_0_0_0_2px] hover:shadow-[inset_0_0_0_2px]", ring))}
    >
      <span className={cn("flex min-w-0 items-center gap-2 text-xs", color)}>
        {head}
        {checked && <CheckIcon className="ml-auto size-3.5 shrink-0" aria-hidden />}
      </span>
      {children}
    </div>
  );
}

function ChoiceButton({ pressed, tone = "person", disabled, onClick, title, children }: {
  pressed: boolean,
  tone?: "person" | "live" | "own" | "later",
  disabled?: boolean,
  onClick(): void,
  title?: string,
  children: ReactNode
}) {
  // Each kind of answer has its own color: a person's version the brand's, keeping live a calm blue, later grey.
  const ring = {
    person: "shadow-primary enabled:hover:shadow-primary",
    live: "shadow-sky-500 enabled:hover:shadow-sky-500",
    own: "shadow-violet-500 enabled:hover:shadow-violet-500",
    later: "shadow-foreground/40 enabled:hover:shadow-foreground/40"
  }[tone];
  const text = { person: "", live: "text-sky-700 dark:text-sky-300", own: "text-violet-700 dark:text-violet-300", later: "text-muted-foreground" }[tone];
  return (
    <button type="button" disabled={disabled} aria-pressed={pressed} title={title} onClick={onClick}
      className={cn("inline-flex h-7 max-w-full items-center gap-1.5 rounded-[9px] bg-background px-2 text-sm shadow-[inset_0_0_0_1px] shadow-foreground/10 transition-shadow enabled:hover:shadow-foreground/25 disabled:cursor-default",
        text, pressed && cn("shadow-[inset_0_0_0_2px]", ring))}>
      {pressed && <CheckIcon className="size-3.5" />}
      {children}
    </button>
  );
}
