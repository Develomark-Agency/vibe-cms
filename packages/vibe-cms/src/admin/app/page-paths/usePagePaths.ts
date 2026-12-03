import { useQuery } from "@tanstack/react-query";
import type { PagePaths } from "../../../page-paths.ts";
import { useAdmin } from "../context.tsx";

const EMPTY: PagePaths = { pages: [], owned: [], redirects: [], patterns: [] };

/** Where the site's pages live in the language being edited. Refreshed now and then: others add pages too. */
export function usePagePaths(enabled = true): PagePaths {
  const { cms, locale } = useAdmin();
  const query = useQuery({
    queryKey: ["page-paths", locale],
    queryFn: () => cms.actions.pages.paths({ locale }),
    staleTime: 10_000,
    enabled
  });
  return query.data ?? EMPTY;
}
