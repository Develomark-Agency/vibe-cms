import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { formatDefaults, VARIABLES_TYPE, VariableResolver, variableList, type VariableInfo } from "../../../variables/index.ts";
import { useAdmin } from "../context.tsx";

type Listing = Awaited<ReturnType<ReturnType<typeof useAdmin>["cms"]["actions"]["variables"]["list"]>>;
export type VariableRow = Listing["variables"][number];

/** What the editor knows about the site's variables in the locale being edited: values, and how to show a use. */
export interface VariablesState {
  /** Whether the config declares any (the built-ins are always there). */
  enabled: boolean,
  list: VariableInfo[],
  rows: VariableRow[],
  resolver: VariableResolver,
  loading: boolean
}

/** The values a listing gives, by top-level key (a translation's include what it inherits). */
export function rowValues(rows: VariableRow[]): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for(const row of rows) if(!row.builtin && !row.key.includes(".") && row.value !== null) values[row.key] = row.value;
  return values;
}

/** The site's variables with your working copy's values, for chips, menus and bound fields. */
export function useVariables(): VariablesState {
  const { cms, config, locale, site, session } = useAdmin();
  const readable = session.permissions.types[VARIABLES_TYPE]?.read ?? Object.values(session.permissions.types).some(type => type.read);
  const listing = useQuery({
    queryKey: ["variables", locale],
    enabled: readable,
    staleTime: 30_000,
    queryFn: () => cms.actions.variables.list({ locale })
  });
  return useMemo(() => {
    const rows = listing.data?.variables ?? [];
    const resolver = new VariableResolver(config, rowValues(rows) as never, { locale, siteName: site.name, ...formatDefaults(config) });
    return {
      enabled: Boolean(config.schemas[VARIABLES_TYPE]),
      list: variableList(config),
      rows,
      resolver,
      loading: listing.isLoading
    };
  }, [listing.data, config, locale, site.name]);
}

/** Invalidate after the variables document changes, so chips show the new values. */
export const VARIABLES_QUERY = ["variables"];

/** What a field's value reads as with variables filled in: for counters and previews. */
export function useResolvedText(text: string): string {
  const { resolver } = useVariables();
  return useMemo(() => resolver.text(text), [resolver, text]);
}
