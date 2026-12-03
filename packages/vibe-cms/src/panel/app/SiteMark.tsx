import { SiteMark as SharedSiteMark } from "../../admin/components/site-mark.tsx";
import { cn } from "../../admin/lib/utils.ts";
import type { PanelSite } from "../backend.ts";

/** The site's accent; without one, a colour derived from its ID tells sites apart. */
export function siteColor(site: PanelSite): string {
  let hue = 0;
  for(const char of site.id) hue = (hue * 31 + char.charCodeAt(0)) % 360;
  return site.accent ?? `oklch(0.55 0.15 ${hue})`;
}

/** The shared mark at panel sizes. */
export function SiteMark({ site, className }: { site: PanelSite, className?: string }) {
  return <SharedSiteMark name={site.name} icon={site.icon} color={siteColor(site)} className={cn("size-6 rounded-[6px] text-[10px]", className)} />;
}
