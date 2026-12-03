import { useMemo } from "react";
import { checkPath } from "../../../page-paths.ts";
import type { Issue } from "../../../schema/validate/index.ts";
import { collectionLabel, useAdmin } from "../context.tsx";
import { ownedText, takenText } from "./path-verdicts.tsx";
import { usePagePaths } from "./usePagePaths.ts";

/**
 * The page's `path` problems that block publishing (taken, or another collection's address), as issues
 * the editor counts with the schema's own. The Path field shows them itself, as you type.
 */
export function usePathIssues(enabled: boolean, path: unknown, self: string | null, live: string | null): Issue[] {
  const { config } = useAdmin();
  const data = usePagePaths(enabled);
  return useMemo(() => {
    if(!enabled || typeof path !== "string") return [];
    return checkPath({ input: path, data, self, live }).flatMap(verdict => {
      if(verdict.kind === "taken") return [{ path: ["path"], message: takenText(verdict.page) }];
      if(verdict.kind === "owned") return [{ path: ["path"], message: ownedText(verdict.owner, type => collectionLabel(config, type)) }];
      return [];
    });
  }, [enabled, path, self, live, data, config]);
}
