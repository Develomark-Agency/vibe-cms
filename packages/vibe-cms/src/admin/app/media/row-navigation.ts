import type { KeyboardEvent } from "react";

/**
 * Arrow keys over a list of rows marked `data-nav` (`"folder"`, `"file"`, `"parent"`): Up and Down
 * move between them in screen order, selecting files as they're reached so the preview follows;
 * Left and Right are the view's to decide. Modified keys are left alone (Shift-click still extends).
 */
export function navigateRows(event: KeyboardEvent<HTMLElement>, keys: { left(row: HTMLElement): void, right(row: HTMLElement): void }) {
  if(event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  const row = (event.target as HTMLElement).closest<HTMLElement>("[data-nav]");
  if(!row || !event.currentTarget.contains(row)) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-nav]")];
  const at = rows.indexOf(row);
  if(event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    focusRow(rows[at + (event.key === "ArrowDown" ? 1 : -1)]);
  } else if(event.key === "ArrowRight") {
    event.preventDefault();
    keys.right(row);
  } else if(event.key === "ArrowLeft") {
    event.preventDefault();
    keys.left(row);
  }
}

export function focusRow(row: HTMLElement | undefined | null) {
  if(!row) return;
  row.focus();
  row.scrollIntoView({ block: "nearest" });
  // Reaching a file selects it, like clicking it, so the preview keeps up.
  if(row.dataset.nav === "file") row.click();
}

/**
 * Arrow keys in the Folders view's file grid move as it's laid out: Left and Right to the
 * neighbouring file, Up and Down a whole row of the grid. Up from the top row goes back to the
 * folder list above, if there is one. Returns whether it handled the key.
 */
export function moveInGrid(event: KeyboardEvent<HTMLElement>, leftGrid: (file: HTMLElement) => void): boolean {
  if(event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
  if(!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return false;
  const file = (event.target as HTMLElement).closest<HTMLElement>("[data-nav=file]");
  if(!file || !event.currentTarget.contains(file)) return false;
  event.preventDefault();
  const files = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-nav=file]")];
  const at = files.indexOf(file);
  // Columns: how many files share the first file's row.
  const top = files[0]!.getBoundingClientRect().top;
  const columns = Math.max(1, files.filter(f => Math.abs(f.getBoundingClientRect().top - top) < 2).length);
  if(event.key === "ArrowLeft") focusRow(files[at - 1]);
  else if(event.key === "ArrowRight") focusRow(files[at + 1]);
  else if(event.key === "ArrowUp") {
    if(at - columns >= 0) focusRow(files[at - columns]);
    else {
      // Above the grid: the last folder row. Down from there comes back to this file.
      const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-nav]:not([data-nav=file])")];
      if(rows.length) {
        leftGrid(file);
        focusRow(rows.at(-1));
      }
    }
  } else {
    const row = Math.floor(at / columns);
    const lastRow = Math.floor((files.length - 1) / columns);
    // Down from a row with a shorter one below lands on that row's last file.
    if(row < lastRow) focusRow(files[Math.min(at + columns, files.length - 1)]);
  }
  return true;
}

/** A row's highlight while the keyboard is on it. */
export const KEY_FOCUS = "has-[[data-nav]:focus-visible]:bg-foreground/[0.06] has-[[data-nav]:focus-visible]:shadow-[inset_0_0_0_1.5px_var(--ring)]";
