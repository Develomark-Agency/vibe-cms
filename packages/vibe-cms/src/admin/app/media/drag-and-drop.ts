import type { DragEvent } from "react";
import { nameOf } from "./folder-paths.ts";
import type { Item } from "./selection.tsx";

/** Internal drags carry one of these; files from the desktop carry "Files". */
export const ASSET_TYPE = "application/x-vibe-asset";
export const FOLDER_TYPE = "application/x-vibe-folder";
export const ITEMS_TYPE = "application/x-vibe-items";

export const FOLDER_SVG = "<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z\"/></svg>";
export const FILE_SVG = "<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z\"/><path d=\"M14 2v4a2 2 0 0 0 2 2h4\"/></svg>";

/**
 * A compact chip as the drag image: what's being dragged, by name. Without it
 * the browser snapshots the dragged row, and inside the page's view-transition
 * layer that snapshot can pick up a large, offset slice of the screen.
 */
export function setDragPreview(event: DragEvent, items: Item[]) {
  const names = items.map(item => (item.kind === "file" ? item.asset.filename : nameOf(item.path)));
  let label = names.join(", ");
  if(label.length > 48) label = `${label.slice(0, 47).trimEnd()}…`;
  const chip = document.createElement("div");
  chip.className = "fixed top-0 left-[-9999px] z-50 flex max-w-96 items-center gap-2 rounded-[12px] floating px-3 py-2 text-sm font-medium text-popover-foreground";
  const icon = document.createElement("span");
  icon.className = "shrink-0 text-muted-foreground";
  icon.innerHTML = items.every(item => item.kind === "folder") ? FOLDER_SVG : FILE_SVG;
  const text = document.createElement("span");
  text.className = "truncate";
  text.textContent = label;
  chip.append(icon, text);
  if(items.length > 1) {
    const count = document.createElement("span");
    count.className = "ml-1 shrink-0 rounded-full bg-foreground px-1.5 text-[11px] leading-5 text-background tabular-nums";
    count.textContent = String(items.length);
    chip.append(count);
  }
  document.body.appendChild(chip);
  event.dataTransfer.setDragImage(chip, 14, 14);
  setTimeout(() => chip.remove());
}
