import { createContext, useContext, type DragEvent, type MouseEvent } from "react";
import type { Asset } from "../../index.ts";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import { cn } from "../../lib/utils.ts";
import { nameOf } from "./folder-paths.ts";

/** Something in the browser that can be selected. */
export type Item = { kind: "file", asset: Asset } | { kind: "folder", path: string };

/** What bulk actions act on; also what a multi-item drag carries. */
export interface Bulk {
  files: Array<{ id: string, folder: string | null, size: number, name: string }>,
  folders: string[]
}

export function itemKey(item: Item): string {
  return item.kind === "file" ? `f:${item.asset.id}` : `d:${item.path}`;
}

export function toBulk(items: Iterable<Item>): Bulk {
  const bulk: Bulk = { files: [], folders: [] };
  for(const item of items) {
    if(item.kind === "file") bulk.files.push({ id: item.asset.id, folder: item.asset.folder, size: item.asset.size, name: item.asset.filename });
    else bulk.folders.push(item.path);
  }
  return bulk;
}

export function bulkLabel(bulk: Bulk): string {
  const count = bulk.files.length + bulk.folders.length;
  if(count === 1) return bulk.files[0]?.name ?? nameOf(bulk.folders[0]!);
  return `${count} items`;
}

/**
 * Finder-style: a plain click picks one thing (and previews it), ⌘/Ctrl-click
 * toggles, Shift-click takes the range from the last click in on-screen order.
 * "Multi" is on once the selection was built with modifiers or checkboxes.
 */
export interface Selection {
  picked: Map<string, Item>,
  multi: boolean,
  has(item: Item): boolean,
  click(item: Item, event: MouseEvent, plain: () => void): void,
  toggle(item: Item): void,
  register(item: Item): void,
  drag(item: Item): { draggable?: boolean, onDragStart?(event: DragEvent): void }
}

export const SelectionContext = createContext<Selection | null>(null);

export function useSelection(): Selection {
  return useContext(SelectionContext)!;
}

/** Registers the item for range selection and returns what its row needs. */
export function usePick(item: Item) {
  const selection = useSelection();
  selection.register(item);
  return { key: itemKey(item), picked: selection.multi && selection.has(item), selection };
}

/** Shown on hover, and always while selecting. 6px in from a 14px thumbnail corner or inside a row. */
export function PickBox({ item, className }: { item: Item, className?: string }) {
  const selection = useSelection();
  const name = item.kind === "file" ? item.asset.filename : nameOf(item.path);
  return (
    <Checkbox
      checked={selection.multi && selection.has(item)}
      onCheckedChange={() => selection.toggle(item)}
      onClick={event => event.stopPropagation()}
      aria-label={`Select ${name}`}
      className={cn("transition-opacity duration-150 after:inset-0", !selection.multi && "opacity-0 group-hover/pick:opacity-100 focus-visible:opacity-100", className)}
    />
  );
}

export function describeBulk(bulk: Bulk): string {
  const parts: string[] = [];
  if(bulk.files.length) parts.push(`${bulk.files.length} ${bulk.files.length === 1 ? "file" : "files"}`);
  if(bulk.folders.length) parts.push(`${bulk.folders.length} ${bulk.folders.length === 1 ? "folder" : "folders"}`);
  return parts.join(" · ");
}
