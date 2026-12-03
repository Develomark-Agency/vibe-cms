import type { AnySchema } from "../schema/types.ts";
import { diff, type Change } from "./diff.ts";
import { deepEqual, getAt, isRecord, parentExists, pathString, type Segment } from "./value-paths.ts";

/**
 * - `clean`: applies to live as is.
 * - `live`: live already has this change (someone published the same thing).
 * - `stale`: live changed this since the branch started.
 * - `conflict`: another selected branch changes the same thing differently.
 */
export type ChangeStatus = "clean" | "live" | "stale" | "conflict";

export interface Branch {
  owner: string,
  /** The version the branch started from: `null` before the first publish. */
  base: unknown,
  data: unknown
}

export interface CheckedChange extends Change {
  status: ChangeStatus,
  /** The live value at the path, for stale changes. */
  live?: unknown,
  /** Other owners changing the same thing, for conflicts. */
  with?: string[],
  /** The conflict this change is part of: the outermost path involved, the same for every side. */
  group?: string
}

/** Whether two paths touch the same data: equal, or one inside the other. */
export function overlaps(a: Segment[], b: Segment[]): boolean {
  const n = Math.min(a.length, b.length);
  for(let i = 0; i < n; i++) if(pathString([a[i]!]) !== pathString([b[i]!])) return false;
  return true;
}

function collides(a: Change, b: Change): boolean {
  if(!overlaps(a.segments, b.segments)) return false;
  // A move only changes where a block sits, so it doesn't touch edits inside it.
  if(a.kind === "move" || b.kind === "move") {
    if(a.kind === "move" && b.kind === "move") return a.path === b.path;
    const [move, other] = a.kind === "move" ? [a, b] : [b, a];
    return other.kind === "remove" && other.path === move.path;
  }
  // The same edit made twice isn't a conflict.
  if(a.path === b.path && a.kind === b.kind && deepEqual(a.after, b.after)) return false;
  // Nor is an edit made on top of the other (someone building on a copy that isn't published yet).
  const [outer, inner] = a.segments.length <= b.segments.length ? [a, b] : [b, a];
  if(outer.segments.length < inner.segments.length && outer.kind !== "remove" && inner.kind === "set") {
    const underneath = getAt(outer.after, inner.segments.slice(outer.segments.length));
    if(deepEqual(underneath, inner.before)) return false;
  }
  return true;
}

/** Whether live still holds what the branch changed from. */
function liveStatus(change: Change, live: unknown): { status: "clean" | "live" | "stale", live?: unknown } {
  // Before the first publish there's nothing live to have moved on.
  if(live === null || live === undefined) return { status: "clean" };
  const current = getAt(live, change.segments);
  switch(change.kind) {
    case "add":
      return current === undefined ? { status: parentExists(live, change.segments) ? "clean" : "stale" } : { status: "live" };
    case "remove":
      if(current === undefined) return { status: "live" };
      return deepEqual(current, change.before) ? { status: "clean" } : { status: "stale", live: current };
    case "move":
      return current === undefined ? { status: "stale", live: undefined } : { status: "clean" };
    case "set":
      if(deepEqual(current, change.after)) return { status: "live" };
      if(deepEqual(current, change.before)) return { status: "clean" };
      return { status: "stale", live: current };
  }
}

/**
 * Every branch's changes, each checked against live and against the other branches. Only `selected`
 * changes (`owner` → paths; all when omitted) can conflict with each other.
 */
export function check(schema: AnySchema, live: unknown, branches: Branch[], selected?: (owner: string, path: string) => boolean): Map<string, CheckedChange[]> {
  const out = new Map<string, CheckedChange[]>();
  for(const branch of branches) {
    const base = branch.base ?? emptyLike(branch.data);
    out.set(branch.owner, diff(schema, base, branch.data).map(change => ({ ...change, ...liveStatus(change, live) })));
  }
  const active = [...out.entries()].flatMap(([owner, changes]) => changes
    .filter(c => c.status !== "live" && (!selected || selected(owner, c.path)))
    .map(change => ({ owner, change })));
  for(const [i, a] of active.entries()) {
    for(const b of active.slice(i + 1)) {
      if(a.owner === b.owner || !collides(a.change, b.change)) continue;
      for(const [side, other] of [[a, b], [b, a]] as const) {
        side.change.status = "conflict";
        side.change.with = [...new Set([...side.change.with ?? [], other.owner])];
      }
    }
  }
  // Group each conflict under the outermost path involved, so both sides resolve together.
  const conflicted = active.filter(entry => entry.change.status === "conflict");
  for(const entry of conflicted) {
    let group = entry.change.segments;
    for(const other of conflicted) if(overlaps(group, other.change.segments) && other.change.segments.length < group.length) group = other.change.segments;
    entry.change.group = pathString(group);
  }
  for(const entry of active) if(entry.change.status === "stale") entry.change.group = entry.change.path;
  return out;
}

/** A new document's branch has no base; it diffs against an empty object. */
export function emptyLike(value: unknown): unknown {
  return isRecord(value) ? {} : undefined;
}
