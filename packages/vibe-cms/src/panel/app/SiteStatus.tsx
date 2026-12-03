import { Tooltip, TooltipContent, TooltipTrigger } from "../../admin/components/ui/tooltip.tsx";
import type { LiveSite } from "./useLiveSites.ts";

export function SiteStatus({ site }: { site: LiveSite }) {
  if(site.pending) return <span className="font-normal text-muted-foreground">Checking…</span>;
  if(site.problem) {
    return (
      <Tooltip>
        <TooltipTrigger render={
          <span className="inline-flex items-center gap-1.5 text-destructive">
            <span className="size-1.5 rounded-full bg-current" />
            {site.checking ? "Checking…" : site.problem.kind === "offline" ? "Not running" : <>Not a <span className="whitespace-nowrap">Vibe CMS</span> site</>}
          </span>
        } />
        <TooltipContent>{site.problem.message}</TooltipContent>
      </Tooltip>
    );
  }
  if(site.warnings?.length) {
    return (
      <Tooltip>
        <TooltipTrigger render={
          <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
            <span className="size-1.5 rounded-full bg-current" />
            {site.warnings.length === 1 ? "1 warning" : `${site.warnings.length} warnings`}
          </span>
        } />
        <TooltipContent className="max-w-xs">
          {site.warnings.map(w => <p key={w.code}>{w.message}</p>)}
        </TooltipContent>
      </Tooltip>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 font-normal text-muted-foreground">
      <span className="size-1.5 rounded-full bg-green-500" />
      Online
    </span>
  );
}
