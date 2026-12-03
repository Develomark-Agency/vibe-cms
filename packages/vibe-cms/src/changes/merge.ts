import type { AnySchema } from "../schema/types.ts";
import { applyChange } from "./apply.ts";
import { check, emptyLike, type Branch, type CheckedChange } from "./check.ts";
import type { Change } from "./diff.ts";
import { deepEqual, pathString, type Segment } from "./value-paths.ts";

/** How to settle a conflict or a stale change, by its `group`: one owner's side, live, or a value typed in. */
export type Resolution = { use: string } | { use: "live" } | { value: unknown };

export interface MergeInput {
  branches: Branch[],
  /** Owner → paths to leave pending. Everything else on these branches is published. */
  skip?: Map<string, Set<string>>,
  /** Group → how to settle it. */
  resolve?: Map<string, Resolution>
}

export interface MergeResult {
  data: unknown,
  /** Groups still needing a resolution. Publishing refuses while there are any. */
  unresolved: Array<{ group: string, status: "stale" | "conflict", changes: Array<{ owner: string, change: CheckedChange }> }>,
  /** Owner → the branch's data after publishing: what's left pending, on top of the new live. `null` when nothing is. */
  rebased: Map<string, unknown | null>,
  /** Owner → the changes left pending, for `rebase` onto what was finally published. */
  pending: Map<string, Change[]>,
  /** Owner → the paths that went live (or were settled against). */
  published: Map<string, string[]>
}

export function merge(schema: AnySchema, live: unknown, input: MergeInput): MergeResult {
  function skipped(owner: string, path: string) {
    return input.skip?.get(owner)?.has(path) ?? false;
  }
  const checked = check(schema, live, input.branches, (owner, path) => !skipped(owner, path));
  const unresolved = new Map<string, MergeResult["unresolved"][number]>();
  const resolutions = input.resolve ?? new Map();
  const published = new Map<string, string[]>();
  const pending = new Map<string, Change[]>();
  const typed = new Set<string>();
  // Applied outermost first, so an edit inside something another branch adds lands in it.
  const apply: Array<{ change: Change, branch: unknown }> = [];

  for(const branch of input.branches) {
    const changes = checked.get(branch.owner)!;
    published.set(branch.owner, []);
    pending.set(branch.owner, []);
    for(const change of changes) {
      if(skipped(branch.owner, change.path)) {
        pending.get(branch.owner)!.push(change);
        continue;
      }
      published.get(branch.owner)!.push(change.path);
      if(change.status === "live") continue;
      if(change.status === "clean") {
        apply.push({ change, branch: branch.data });
        continue;
      }
      const group = change.group!;
      const resolution = resolutions.get(group);
      if(!resolution) {
        const entry = unresolved.get(group) ?? { group, status: change.status, changes: [] };
        if(change.status === "conflict") entry.status = "conflict";
        entry.changes.push({ owner: branch.owner, change });
        unresolved.set(group, entry);
        continue;
      }
      if("value" in resolution) {
        if(!typed.has(group)) {
          typed.add(group);
          apply.push({ change: { ...change, kind: "set", segments: segmentsOf(change, group), after: resolution.value }, branch: branch.data });
        }
        continue;
      }
      if(resolution.use === branch.owner) apply.push({ change, branch: branch.data });
    }
  }
  let data = structuredClone(live ?? emptyLike(input.branches[0]?.data));
  apply.sort((a, b) => a.change.segments.length - b.change.segments.length);
  for(const { change, branch } of apply) data = applyChange(data, change, branch) ?? data;

  const rebased = new Map<string, unknown | null>();
  for(const branch of input.branches) rebased.set(branch.owner, rebase(data, pending.get(branch.owner)!, branch.data));
  return { data, unresolved: [...unresolved.values()], rebased, pending, published };
}

/** A branch's pending changes on top of a new live copy, or `null` when that leaves nothing to publish. */
export function rebase(live: unknown, changes: Change[], branch: unknown): unknown | null {
  let next = structuredClone(live);
  for(const change of changes) next = applyChange(next, change, branch) ?? next;
  return changes.length && !deepEqual(next, live) ? next : null;
}

/** The segments of a group path, taken from a change inside it. */
function segmentsOf(change: Change, group: string): Segment[] {
  for(let n = change.segments.length; n >= 0; n--) {
    const segments = change.segments.slice(0, n);
    if(pathString(segments) === group) return segments;
  }
  return change.segments;
}
