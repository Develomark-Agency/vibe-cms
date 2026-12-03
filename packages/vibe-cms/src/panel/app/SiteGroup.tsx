import { useQueryClient } from "@tanstack/react-query";
import { ArchiveIcon, GlobeIcon, MoreHorizontalIcon, StarIcon, Trash2Icon, UsersIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, type Ref } from "react";
import { toast } from "sonner";
import { Button } from "../../admin/components/ui/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../admin/components/ui/dropdown-menu.tsx";
import { cn } from "../../admin/lib/utils.ts";
import type { PanelBackend, PanelSite } from "../backend.ts";
import { go } from "../location.ts";
import { fade, spring } from "./siteMotion.ts";
import { SiteMark, siteColor } from "./SiteMark.tsx";
import { SiteStatus } from "./SiteStatus.tsx";
import type { LiveSite } from "./useLiveSites.ts";
import type { PortalHover } from "./usePortalHover.ts";
import { useRecheck } from "./useRecheck.ts";
import { VersionChip } from "./VersionChip.tsx";

export function SiteGroup({ title, sites, backend, portal, onBackups, offset = 0, ref }: {
  title: string,
  sites: LiveSite[],
  backend: PanelBackend,
  portal: PortalHover,
  onBackups?(site: PanelSite): void,
  offset?: number,
  ref?: Ref<HTMLElement>
}) {
  const queryClient = useQueryClient();
  const recheck = useRecheck();
  // Cards rise in one after another when the page opens; later arrivals come in at once.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
  }, []);
  return (
    <motion.section ref={ref} layout="position" className="grid gap-3" {...fade}>
      <h3 className="flex items-baseline gap-2 text-sm font-medium">{title} <span className="font-normal text-muted-foreground tabular-nums">{sites.length}</span></h3>
      {/* Square cells that touch. Each overlaps its neighbour by the width of its border (-mt-px -ml-px, with the
            container's pt-px pl-px making room), so two cells share one line and no edge is drawn twice. */}
      <div className="relative grid auto-rows-fr grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] pt-px pl-px">
        <AnimatePresence mode="popLayout">
          {sites.map((site, i) => (
            <motion.div
              key={site.id}
              layoutId={site.id}
              layout
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ ...spring, delay: mounted.current ? 0 : Math.min(i + offset, 12) * 0.03, layout: spring }}
              onPointerEnter={e => {
                recheck.start(site);
                if(!site.problem) portal.enter(site, e);
              }}
              onPointerMove={portal.move}
              onPointerLeave={() => {
                recheck.cancel();
                portal.leave();
              }}
              style={{ "--site": siteColor(site) } as React.CSSProperties}
              className={cn(
                "group/card relative -mt-px -ml-px flex min-w-0 flex-col gap-4.5 border border-border bg-card p-4.5 transition-[background-color,border-color,scale] duration-200 ease-out has-[[data-open-site]:active]:scale-[0.99]",
                // Color arrives on hover only. The border is raised above its neighbours so it recolors the shared line.
                "hover:z-10 hover:border-[color-mix(in_oklab,var(--site)_70%,var(--card))] hover:bg-[color-mix(in_oklab,var(--site)_4%,var(--card))]",
                site.problem && "hover:border-[color-mix(in_oklab,var(--foreground)_40%,var(--card))] hover:bg-card"
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <SiteMark site={site} className={cn("size-13 rounded-none text-lg shadow-none ring-1 ring-border transition-[filter,opacity]", site.problem && "opacity-30 grayscale")} />
                <VersionChip site={site} />
              </div>
              <button data-open-site className="min-w-0 text-left outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring/60 focus-visible:after:ring-inset" onClick={() => go(`/s/${encodeURIComponent(site.id)}/`)}>
                <span className={cn("block truncate text-lg leading-tight font-semibold tracking-tight", site.problem && "text-muted-foreground")}>{site.name}</span>
                <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">{new URL(site.url).host}</span>
              </button>
              <div className="relative z-10 mt-auto -mr-2 -mb-1.5 flex min-h-8 items-center justify-between gap-2 text-xs font-medium">
                <SiteStatus site={site} />
                <div className="flex items-center">
                  <Button variant="ghost" size="icon-sm" className="size-8 rounded-none" aria-label={site.favorite ? "Unstar" : "Star"} onClick={async () => {
                    await backend.setFavorite(site.id, !site.favorite);
                    void queryClient.invalidateQueries({ queryKey: ["sites"] });
                  }}>
                    <StarIcon className={cn(site.favorite ? "fill-amber-400 text-amber-400" : "opacity-0 group-hover/card:opacity-100")} />
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" className="size-8 rounded-none" aria-label="Site actions"><MoreHorizontalIcon /></Button>} />
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => window.open(site.url, "_blank", "noopener")}><GlobeIcon /> Visit site</DropdownMenuItem>
                      {backend.hub && <DropdownMenuItem onClick={() => go(`/sites/${encodeURIComponent(site.id)}/access`)}><UsersIcon /> People and roles</DropdownMenuItem>}
                      {onBackups && <DropdownMenuItem onClick={() => onBackups(site)}><ArchiveIcon /> Backups</DropdownMenuItem>}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onClick={async () => {
                        try {
                          await backend.removeSite(site.id);
                          void queryClient.invalidateQueries({ queryKey: ["sites"] });
                        } catch (error) {
                          toast.error((error as Error).message);
                        }
                      }}><Trash2Icon /> Remove from list</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </motion.section>
  );
}
