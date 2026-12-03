import { GlobeIcon, PlusIcon } from "lucide-react";
import { AnimatePresence, LayoutGroup, motion, MotionConfig } from "motion/react";
import { useState } from "react";
import { Button } from "../../admin/components/ui/button.tsx";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../admin/components/ui/empty.tsx";
import { Input } from "../../admin/components/ui/input.tsx";
import { Spinner } from "../../admin/components/ui/spinner.tsx";
import { Delayed } from "../../admin/app/delayed.tsx";
import type { PanelBackend, PanelSite } from "../backend.ts";
import { AddSiteForm } from "./AddSiteForm.tsx";
import { fade } from "./siteMotion.ts";
import { SiteGroup } from "./SiteGroup.tsx";
import { SitePortal } from "./SitePortal.tsx";
import { healthyFirst, sortSites } from "./sortSites.ts";
import type { LiveSite } from "./useLiveSites.ts";
import { usePortalHover } from "./usePortalHover.ts";
import { useSettled } from "./useSettled.ts";

export function SiteList({ backend, sites, loading, canAdd, member, onAdd, onBackups }: {
  backend: PanelBackend,
  sites: LiveSite[] | undefined,
  loading: boolean,
  /** Whether the user may add sites; members of the hub without it, and people with only site roles, can't. */
  canAdd: boolean,
  member: boolean,
  onAdd(): void,
  onBackups?(site: PanelSite): void
}) {
  const [filter, setFilter] = useState("");
  const portal = usePortalHover();
  const settled = useSettled(!sites || sites.some(s => s.pending));
  if(loading) return <Delayed><div className="flex h-full items-center justify-center"><Spinner /></div></Delayed>;
  const hosted = backend.mode === "hosted";
  const all = sortSites(sites ?? []);
  const list = all.filter(s => `${s.name} ${s.url}`.toLowerCase().includes(filter.toLowerCase()));
  const starred = healthyFirst(list.filter(s => s.favorite));
  const others = healthyFirst(list.filter(s => !s.favorite));
  const starredCount = all.filter(s => s.favorite).length;
  return (
    <div className="h-full overflow-y-auto md:grid md:grid-cols-[minmax(18rem,22rem)_1fr] md:overflow-hidden">
      <aside className="flex flex-col gap-8 border-b px-4 pt-12 pb-8 md:h-full md:overflow-y-auto md:border-r md:border-b-0 md:px-10">
        <div className="space-y-3">
          <p className="eyebrow">{hosted ? "Agency workspace" : "Local workspace"}</p>
          <h1 className="text-4xl font-medium tracking-[-0.03em]">Sites</h1>
          <p className="text-sm text-muted-foreground">
            {hosted ? "Every site this panel manages. Each site decides who can edit it." : "Development sites on this machine, all in one place."}
          </p>
        </div>
        <dl className="flex gap-8 border-t pt-6">
          <div>
            <dd className="text-2xl font-medium tabular-nums">{all.length}</dd>
            <dt className="text-xs text-muted-foreground">{all.length === 1 ? "Site" : "All sites"}</dt>
          </div>
          <div>
            <dd className="text-2xl font-medium tabular-nums">{starredCount}</dd>
            <dt className="text-xs text-muted-foreground">Starred</dt>
          </div>
        </dl>
        {canAdd && <AddSiteForm backend={backend} />}
        <p className="mt-auto text-xs text-muted-foreground">
          {hosted ? <>Sites need <span className="whitespace-nowrap">Vibe CMS</span> and must trust this panel's identity provider.</> : "This list is stored in this browser only."}
        </p>
      </aside>
      <div className="overflow-x-clip md:h-full md:overflow-y-auto">
        <div className="mx-auto flex max-w-5xl relative flex-col gap-8 px-4 pt-12 pb-12 md:px-10">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-xl font-medium tracking-[-0.02em]">Your sites</h2>
              <p className="text-sm text-muted-foreground">Open a site to edit its content.</p>
            </div>
            {all.length > 0 && <Input value={filter} onChange={e => setFilter(e.target.value)} placeholder="Search sites…" className="w-full sm:w-64" aria-label="Search sites" />}
          </div>
          {all.length === 0 ? (
            <Empty className="rounded-[16px] well">
              <EmptyHeader>
                <EmptyMedia variant="icon"><GlobeIcon /></EmptyMedia>
                <EmptyTitle>{canAdd ? "No sites yet" : "No sites for you yet"}</EmptyTitle>
                <EmptyDescription>
                  {!canAdd
                    ? member ? "Sites show up here once someone gives you a role on one." : "You're signed in, but nobody has given you a role on a site yet. Ask whoever runs this panel."
                    : hosted ? <>Add a site by its URL. It needs <span className="whitespace-nowrap">Vibe CMS</span> and has to trust the same identity provider as this panel.</> : "Start a site's dev server, then add its address, like localhost:4321."}
                </EmptyDescription>
              </EmptyHeader>
              {canAdd && <EmptyContent><Button onClick={onAdd}><PlusIcon /> Add your first site</Button></EmptyContent>}
            </Empty>
          ) : !settled ? (
            // Held back while the first checks come in (useSettled); quick enough not to need a spinner.
            null
          ) : list.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No sites match “{filter}”.</p>
          ) : (
            // One layout group, so a card that's starred flies from its grid to the other one.
            <MotionConfig reducedMotion="user"><LayoutGroup>
              <AnimatePresence initial={false} mode="popLayout">
                {starred.length > 0 && <SiteGroup key="starred" title="Starred" sites={starred} backend={backend} portal={portal} onBackups={onBackups} />}
                {starred.length > 0 && others.length > 0 && <motion.hr key="divider" layout {...fade} />}
                {others.length > 0 && <SiteGroup key="others" title={starred.length ? "Other sites" : "All sites"} sites={others} backend={backend} portal={portal} onBackups={onBackups} offset={starred.length} />}
              </AnimatePresence>
            </LayoutGroup></MotionConfig>
          )}
        </div>
      </div>
      <SitePortal state={portal} />
    </div>
  );
}
