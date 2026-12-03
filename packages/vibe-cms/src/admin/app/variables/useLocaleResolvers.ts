import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { formatDefaults, VariableResolver } from "../../../variables/index.ts";
import { useAdmin } from "../context.tsx";
import { rowValues } from "./useVariables.ts";

/** A resolver for each of the site's languages, with that language's values and formatting: for previews. */
export function useLocaleResolvers(): Map<string, VariableResolver> {
  const { cms, config, site } = useAdmin();
  const locales = config.locales ?? [];
  const listings = useQueries({
    queries: locales.map(loc => ({ queryKey: ["variables", loc], staleTime: 30_000, queryFn: () => cms.actions.variables.list({ locale: loc }) }))
  });
  const data = listings.map(listing => listing.data);
  return useMemo(() => new Map(locales.map((loc, i) => [
    loc,
    new VariableResolver(config, rowValues(data[i]?.variables ?? []) as never, { locale: loc, siteName: site.name, ...formatDefaults(config) })
  ])), [config, site.name, ...data]);
}
