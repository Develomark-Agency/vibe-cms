import { useEffect } from "react";
import { toBulk, type Bulk, type Item } from "./selection.tsx";

/**
 * ⌘Z undoes, ⌘A selects what's visible, Escape clears, Delete asks to delete the selection.
 * Off while a dialog is open or the keys are going to a field.
 */
export function useMediaShortcuts({ blocked, picked, multi, canDelete, undo, selectVisible, clearSelection, onDelete }: {
  blocked: boolean,
  picked: Map<string, Item>,
  multi: boolean,
  canDelete: boolean,
  undo(): Promise<void>,
  selectVisible(): void,
  clearSelection(): void,
  onDelete(bulk: Bulk): void
}) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if(blocked || target?.closest("input, textarea, [contenteditable], [role=dialog], [role=menu]")) return;
      if((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        void undo();
      } else if((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
        event.preventDefault();
        selectVisible();
      } else if(event.key === "Escape" && multi) {
        clearSelection();
      } else if((event.key === "Delete" || event.key === "Backspace") && multi && picked.size > 0 && canDelete) {
        event.preventDefault();
        onDelete(toBulk(picked.values()));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
}
