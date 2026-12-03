import { useState, type DragEvent } from "react";
import type { Asset } from "../../index.ts";

export interface FolderActions {
  open(path: string | null): void,
  openFile(asset: Asset): void,
  newFolder(parent: string): void,
  rename(path: string): void,
  move(path: string): void,
  remove(path: string): void,
  dropInto(target: string | null, event: DragEvent): Promise<void>
}

/** Highlights while something droppable is over it. */
export function useDropTarget(target: string | null, onDrop: FolderActions["dropInto"], enabled: boolean) {
  const [over, setOver] = useState(false);
  if(!enabled) return { over: false, props: {} };
  return {
    over,
    props: {
      "data-drop-target": "",
      onDragOver(event: DragEvent) {
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = event.dataTransfer.types.includes("Files") ? "copy" : "move";
        setOver(true);
      },
      onDragLeave(event: DragEvent) {
        if(!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      },
      onDrop(event: DragEvent) {
        setOver(false);
        void onDrop(target, event);
      }
    }
  };
}
