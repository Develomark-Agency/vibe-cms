import type { Change } from "./diff.ts";
import { getAt, isRecord, itemKey, parentExists } from "./value-paths.ts";

/**
 * Applies one change to a copy of `target`, placing added and moved items after the item that
 * precedes them on the branch (`branch`). Returns `null` when the change no longer has anywhere to go,
 * e.g. an edit inside a block that's since been removed.
 */
export function applyChange(target: unknown, change: Change, branch: unknown): unknown | null {
  const doc = structuredClone(target);
  const parentPath = change.segments.slice(0, -1);
  const last = change.segments[change.segments.length - 1];
  if(change.kind === "set") {
    if(change.segments.length === 0) return structuredClone(change.after);
    if(!parentExists(doc, change.segments)) return null;
    const parent = getAt(doc, parentPath);
    if(typeof last === "string" && isRecord(parent)) {
      if(change.after === undefined) delete parent[last];
      else parent[last] = structuredClone(change.after);
      return doc;
    }
    if(Array.isArray(parent)) {
      const index = typeof last === "number" ? last : parent.findIndex(item => itemKey(item) === (last as { key: string }).key);
      if(index < 0 || index >= parent.length) return null;
      parent[index] = structuredClone(change.after);
      return doc;
    }
    return null;
  }
  const list = getAt(doc, parentPath);
  if(!Array.isArray(list) || typeof last !== "object") return null;
  const key = last.key;
  const index = list.findIndex(item => itemKey(item) === key);
  if(change.kind === "remove") {
    if(index >= 0) list.splice(index, 1);
    return doc;
  }
  const item = change.kind === "add" ? structuredClone(change.after) : list[index];
  if(item === undefined) return null;
  if(index >= 0) list.splice(index, 1);
  // After the nearest item before it on the branch that the target also has; first otherwise.
  const branchList = getAt(branch, parentPath);
  const branchKeys = Array.isArray(branchList) ? branchList.map(itemKey) : [];
  let insertAt = 0;
  for(let i = branchKeys.indexOf(key) - 1; i >= 0; i--) {
    const found = list.findIndex(other => itemKey(other) === branchKeys[i]);
    if(found >= 0) {
      insertAt = found + 1;
      break;
    }
  }
  list.splice(insertAt, 0, item);
  return doc;
}
