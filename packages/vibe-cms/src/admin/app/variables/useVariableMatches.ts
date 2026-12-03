import type { VariableInfo } from "../../../variables/index.ts";
import { useVariables } from "./useVariables.ts";

/** Variables matching a search, by label or key: inline ones only for text, or those fitting a field. */
export function useVariableMatches(query: string, filter: (info: VariableInfo) => boolean): VariableInfo[] {
  const variables = useVariables();
  const q = query.trim().toLowerCase();
  return variables.list.filter(info => filter(info) && (!q || info.key.toLowerCase().includes(q) || info.label.toLowerCase().includes(q)));
}
