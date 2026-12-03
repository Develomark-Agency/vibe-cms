import type { PanelSite } from "../backend.ts";
import type { LiveSite } from "./useLiveSites.ts";

export function sortSites<T extends PanelSite>(sites: T[]): T[] {
  return [...sites].sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name));
}

/** Healthy sites first, so the ones that can't be opened right now don't crowd the top. */
export function healthyFirst<T extends LiveSite>(sites: T[]): T[] {
  return [...sites].sort((a, b) => Number(!!a.problem) - Number(!!b.problem));
}
