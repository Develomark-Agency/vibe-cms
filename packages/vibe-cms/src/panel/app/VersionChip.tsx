import { Tooltip, TooltipContent, TooltipTrigger } from "../../admin/components/ui/tooltip.tsx";
import { cn } from "../../admin/lib/utils.ts";
import pkg from "../../../package.json" with { type: "json" };
import type { LiveSite } from "./useLiveSites.ts";

/** Whether release `a` is older than `b`. */
function isOlder(a: string, b: string): boolean {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for(let i = 0; i < 3; i++) if((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
}

/** The release the panel itself is built from, which is the newest a site can be on. */
const LATEST_VERSION = pkg.version;

/** The release a site runs. Amber when it's behind the panel's own; a dash when the site can't say. */
export function VersionChip({ site }: { site: LiveSite }) {
  if(site.pending) return null;
  const base = "inline-flex shrink-0 items-center gap-1.5 rounded-[2px] bg-card px-2.5 py-0.5 font-mono text-xs font-medium shadow-[inset_0_0_0_1px_var(--border)]";
  if(!site.version) {
    return (
      <Tooltip>
        <TooltipTrigger render={<span className={cn(base, "text-muted-foreground")}>—</span>} />
        <TooltipContent>{site.problem ? "The version is unknown while the site isn't reachable" : "This site hasn't reported its version"}</TooltipContent>
      </Tooltip>
    );
  }
  if(isOlder(site.version, LATEST_VERSION)) {
    return (
      <Tooltip>
        <TooltipTrigger render={
          <span className={cn(base, "bg-amber-100 text-amber-700 shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--color-amber-600)_35%,transparent)] dark:bg-amber-950 dark:text-amber-300")}>
            <span className="size-1.5 rounded-full bg-current" />
            {site.version} <span className="font-sans text-[11.5px]">update</span>
          </span>
        } />
        <TooltipContent>The latest release is {LATEST_VERSION}</TooltipContent>
      </Tooltip>
    );
  }
  return <span className={base}>{site.version}</span>;
}
