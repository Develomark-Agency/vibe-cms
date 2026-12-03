import { useQueries } from "@tanstack/react-query";
import type { SiteWarning } from "../../handler/images.ts";
import { fetchDescriptor, PanelError, type PanelSite } from "../backend.ts";

/** Names, accents and icons change on the sites themselves; the stored list is only the fallback. */
export type LiveSite = PanelSite & {
  /** Why the site's descriptor couldn't be read: not answering at all, or answering but not as vibe-cms. */
  problem?: { kind: "offline" | "invalid", message: string },
  /** A check of the site is in flight. */
  checking?: boolean,
  /** Not checked yet: whether it's up, and its live name, aren't known. */
  pending?: boolean,
  /** Setup problems the site reports, e.g. image optimization failing. */
  warnings?: SiteWarning[],
  /** The Vibe CMS release the site runs; absent on sites that predate it. */
  version?: string | null
};

export function siteProblem(error: unknown): LiveSite["problem"] {
  return { kind: error instanceof PanelError && error.status === 502 ? "offline" : "invalid", message: (error as Error).message };
}

// A long list would open a connection per site at once; check a few at a time, with a breath between.
const CHECKS_AT_ONCE = 6;
let checksRunning = 0;
const checkQueue: Array<() => void> = [];

function throttledCheck<T>(task: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    function run() {
      checksRunning++;
      task().then(resolve, reject).finally(() => setTimeout(() => {
        checksRunning--;
        checkQueue.shift()?.();
      }, 100));
    }
    if(checksRunning < CHECKS_AT_ONCE) run();
    else checkQueue.push(run);
  });
}

export function useLiveSites(sites: PanelSite[] | undefined): LiveSite[] | undefined {
  const descriptors = useQueries({
    queries: (sites ?? []).map(site => ({
      queryKey: ["descriptor", site.id],
      queryFn: () => throttledCheck(() => fetchDescriptor(site.url)),
      // Sites are checked once when the list loads. A site that's down isn't polled (that adds up
      // with hundreds of sites); hovering its card checks it again (see useRecheck).
      staleTime: 60_000,
      retry: false
    }))
  });
  return sites?.map((site, i) => {
    const { data: live, error, isFetching } = descriptors[i] ?? {};
    if(live) return { ...site, name: live.name, accent: live.accent ?? null, icon: live.icon ?? null, warnings: live.warnings, version: live.version ?? null };
    if(error) return { ...site, problem: siteProblem(error), checking: isFetching };
    return { ...site, pending: true };
  });
}
