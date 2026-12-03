import { ownerOf, parentOf, segmentsOf, type OwnedPath, type PathNode } from "../../../page-paths.ts";

/** A row in a column: an existing level, a locked address, or the page being placed. */
export type Row =
  | { kind: "node", node: PathNode }
  | { kind: "locked", segment: string, owner: OwnedPath }
  /** A page living at the start of another collection's addresses (a page at /posts): pickable as a page, but nothing can go inside it. */
  | { kind: "sealed", node: PathNode, owner: OwnedPath }
  | { kind: "self", segment: string };

export function segmentOf(row: Row): string {
  return row.kind === "node" || row.kind === "sealed" ? row.node.segment : row.segment;
}

/** The rows of a level: what's there, another collection's addresses beside it, and the page being placed when it lands here. */
export function rowsAt(level: PathNode | null, levelPath: string, owned: readonly OwnedPath[], self: string | null): Row[] {
  const rows: Row[] = [];
  const children = level?.children ?? [];
  for(const child of children) {
    const owner = ownerOf(child.path, owned);
    rows.push(owner ? { kind: "locked", segment: child.segment, owner } : { kind: "node", node: child });
  }
  for(const owner of owned) {
    if(parentOf(owner.prefix) !== levelPath) continue;
    const segment = segmentsOf(owner.prefix).at(-1)!;
    const index = rows.findIndex(row => segmentOf(row) === segment);
    const existing = index >= 0 ? rows[index]! : null;
    if(existing) rows.splice(index, 1);
    // A prefix claim leaves the level itself free: a page living there stays, but nothing can go inside it.
    rows.push(!owner.exact && existing?.kind === "node" && existing.node.page ? { kind: "sealed", node: existing.node, owner } : { kind: "locked", segment, owner });
  }
  if(self !== null) rows.push({ kind: "self", segment: self });
  return rows.sort((a, b) => segmentOf(a).localeCompare(segmentOf(b)));
}
