import type { LiveSite } from "./useLiveSites.ts";

export function ProblemBadge({ site }: { site: LiveSite }) {
  if(!site.problem) return null;
  return (
    <span className="ml-auto inline-flex shrink-0 items-center gap-1.5 text-xs text-destructive">
      <span className="size-1.5 rounded-full bg-current" />
      {site.problem.kind === "offline" ? "Not running" : <>Not <span className="whitespace-nowrap">Vibe CMS</span></>}
    </span>
  );
}
