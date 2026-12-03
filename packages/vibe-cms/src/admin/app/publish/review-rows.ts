import { getAt, type CheckedChange } from "../../../changes/index.ts";
import type { BranchChanges } from "../../../handler/engine/index.ts";

/** One person's change, as publishing names it: `owner` + `change.path`. */
export interface Entry {
  owner: string,
  change: CheckedChange
}

/**
 * One line of the review: a field, whoever changed it. A clean row is ticked or not; a choice row (two
 * people disagree, or live moved on) is settled by picking one side.
 */
export interface Row {
  id: string,
  kind: "clean" | "choice",
  status: "clean" | "conflict" | "stale",
  entries: Entry[],
  /** The outermost change, which names the row and holds its value. */
  outer: CheckedChange,
  /** The conflict's group, for `resolve`. */
  group?: string,
  live: unknown
}

/** Undecided rows aren't in the map; they stay unpublished, like "later", but still ask. */
export type Choice = { use: string } | { value: string } | "later";

export function sameChoice(a: Choice | undefined, b: Choice): boolean {
  if(a === undefined) return false;
  if(typeof a === "object" && typeof b === "object" && "value" in a && "value" in b) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Every change, one row per field (per conflict for clashes), in the order the document lists its fields. */
export function rowsOf(live: unknown, branches: BranchChanges[], fieldOrder: string[]): Row[] {
  const rows = new Map<string, Row>();
  for(const branch of branches) {
    for(const change of branch.changes) {
      const choice = change.status === "conflict" || change.status === "stale";
      const id = choice ? `group:${change.group ?? change.path}` : `path:${change.path}`;
      const row = rows.get(id) ?? { id, kind: choice ? "choice" : "clean", status: choice ? change.status as "conflict" | "stale" : "clean", entries: [], outer: change, group: choice ? change.group ?? change.path : undefined, live: undefined };
      if(change.status === "conflict") row.status = "conflict";
      row.entries.push({ owner: branch.owner, change });
      if(change.segments.length < row.outer.segments.length) row.outer = change;
      row.live = getAt(live, row.outer.segments);
      rows.set(id, row);
    }
  }
  function order(row: Row) {
    const index = fieldOrder.indexOf(String(row.outer.segments[0]));
    return index < 0 ? fieldOrder.length : index;
  }
  return [...rows.values()].sort((a, b) => order(a) - order(b) || a.outer.path.localeCompare(b.outer.path));
}

export function choiceKind(choice: Choice): "person" | "live" | "own" | "later" {
  if(choice === "later") return "later";
  if("value" in choice) return "own";
  return choice.use === "live" ? "live" : "person";
}

/** The sides of a choice row: one per distinct version, with whoever made it. */
export function optionsOf(row: Row): Array<{ owners: string[], entries: Entry[] }> {
  const byOwner = new Map<string, Entry[]>();
  for(const entry of row.entries) byOwner.set(entry.owner, [...(byOwner.get(entry.owner) ?? []), entry]);
  const out = new Map<string, { owners: string[], entries: Entry[] }>();
  for(const [owner, entries] of byOwner) {
    const key = JSON.stringify(entries.map(e => [e.change.path, e.change.kind, e.change.after]));
    const option = out.get(key) ?? { owners: [], entries };
    option.owners.push(owner);
    out.set(key, option);
  }
  // The version most people landed on first.
  return [...out.values()].sort((a, b) => b.owners.length - a.owners.length);
}
