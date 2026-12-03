import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import type { LiveSite } from "./useLiveSites.ts";

/** Checks a site that's down again once the pointer settles on it; repeat hovers inside a few seconds share one check. */
export function useRecheck() {
  const queryClient = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    start(site: LiveSite) {
      clearTimeout(timer.current);
      if(!site.problem) return;
      timer.current = setTimeout(() => {
        const queryKey = ["descriptor", site.id];
        const state = queryClient.getQueryState(queryKey);
        if(state?.fetchStatus === "fetching" || Date.now() - (state?.errorUpdatedAt ?? 0) < 3_000) return;
        void queryClient.refetchQueries({ queryKey, exact: true });
      }, 250);
    },
    cancel() {
      clearTimeout(timer.current);
    }
  };
}
