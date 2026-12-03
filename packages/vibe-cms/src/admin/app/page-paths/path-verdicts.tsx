import type { ReactNode } from "react";
import type { OwnedPath, PagePath, PathVerdict } from "../../../page-paths.ts";
import { cn } from "../../lib/utils.ts";
import { collectionLabel, useAdmin } from "../context.tsx";

export function takenText(page: PagePath): string {
  return page.live
    ? `“${page.title ?? "Another page"}” already lives at ${page.path}.`
    : `“${page.title ?? "Another page"}” is going to ${page.path} in someone's unpublished changes.`;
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

export function ownedText(owner: OwnedPath, label: (type: string) => string): string {
  return owner.exact ? `${owner.prefix} is taken by ${label(owner.type)}.` : `Addresses under ${owner.prefix} are taken by ${label(owner.type)}.`;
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
