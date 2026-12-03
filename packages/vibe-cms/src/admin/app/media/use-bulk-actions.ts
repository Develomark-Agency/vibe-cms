import { safe } from "@orpc/client";
import { ApiError } from "../client.ts";
import { useAdmin } from "../context.tsx";
import { notify, quote, type UndoEntry } from "./feedback.ts";
import { isInside, join, nameOf, parentOf } from "./folder-paths.ts";
import type { Bulk } from "./selection.tsx";
import type { Library } from "./use-library.ts";
import type { Go } from "./use-media-location.ts";

/** Moving and deleting several files and folders at once, each with its undo step and a toast saying what happened. */
export function useBulkActions({ library, folder, selected, go, record, clearSelection }: {
  library: Library,
  folder: string | null,
  selected: string | null,
  go: Go,
  record(entry: UndoEntry): () => void,
  clearSelection(): void
}) {
  const { cms } = useAdmin();

  /** Moves files and folders into `target`. Things already there, or inside a moved folder, ride along or stay put. */
  async function bulkMove(bulk: Bulk, target: string | null) {
    const folders = bulk.folders
      .filter(path => !bulk.folders.some(other => other !== path && isInside(path, other)))
      .filter(path => !(target !== null && isInside(target, path)) && parentOf(path) !== target);
    const files = bulk.files.filter(f => f.folder !== target && !bulk.folders.some(path => isInside(f.folder, path)));
    if(files.length + folders.length === 0) return;
    const movedFiles: Array<{ id: string, from: string | null, name: string }> = [];
    const movedFolders: Array<{ from: string, to: string }> = [];
    const errors: string[] = [];
    let nextFolder = folder;
    for(const file of files) {
      try {
        await cms.actions.assets.update({ id: file.id, folder: target });
        movedFiles.push({ id: file.id, from: file.folder, name: file.name });
      } catch (error) {
        errors.push(error instanceof ApiError ? error.message : `Couldn't move ${file.name}`);
      }
    }
    for(const path of folders) {
      try {
        const result = await cms.actions.folders.move({ from: path, to: join(target, nameOf(path)) });
        movedFolders.push({ from: path, to: result.path });
        if(isInside(folder, path)) nextFolder = result.path + folder!.slice(path.length);
      } catch (error) {
        errors.push(error instanceof ApiError ? error.message : `Couldn't move ${nameOf(path)}`);
      }
    }
    library.refresh();
    clearSelection();
    if(nextFolder !== folder) go({ folder: nextFolder });
    const moved = movedFiles.length + movedFolders.length;
    if(moved === 0) {
      notify(errors[0]!, { type: "error" });
      return;
    }
    const undoMove = record({
      label: "move",
      async undo() {
        // Folders first (newest first), so files go back into folders that are where they were.
        for(const f of [...movedFolders].reverse()) await cms.actions.folders.move({ from: f.to, to: f.from });
        for(const f of movedFiles) await cms.actions.assets.update({ id: f.id, folder: f.from });
      }
    });
    const what = moved === 1 ? quote(movedFiles[0]?.name ?? nameOf(movedFolders[0]!.from)) : `${moved} items`;
    const where = target ? nameOf(target) : "All files";
    if(errors.length) notify(`Moved ${what} to ${where}; ${errors.length} couldn't move: ${errors[0]}`, { type: "error", undo: undoMove });
    else notify(`Moved ${what} to ${where}`, { type: "success", undo: undoMove });
  }

  /** Files first, then folders deepest first, so a folder emptied by the same action can go too. */
  async function bulkDelete(bulk: Bulk) {
    const trashed: string[] = [];
    const removedFolders: string[] = [];
    let name = "";
    let deleted = 0;
    let inUse = 0;
    let notEmpty = 0;
    let failed = 0;
    for(const file of bulk.files) {
      const { data, error, definedError } = await safe(cms.actions.assets.delete({ id: file.id }));
      if(error) {
        if(definedError?.code === "CONFLICT") inUse++;
        else failed++;
        continue;
      }
      trashed.push(data.trash);
      name = file.name;
      deleted++;
    }
    for(const path of [...bulk.folders].sort((a, b) => b.split("/").length - a.split("/").length)) {
      const { error, definedError } = await safe(cms.actions.folders.delete({ path }));
      if(error) {
        if(definedError?.code === "CONFLICT") notEmpty++;
        else failed++;
        continue;
      }
      removedFolders.push(path);
      deleted++;
    }
    library.refresh();
    clearSelection();
    const gone = new Set(bulk.files.map(f => f.id));
    if(selected && gone.has(selected)) go({ file: null });
    const removedFolder = bulk.folders.find(path => isInside(folder, path));
    if(removedFolder && notEmpty === 0) go({ folder: parentOf(removedFolder), file: null });
    const kept = [
      inUse && `${inUse} ${inUse === 1 ? "file" : "files"} used by documents`,
      notEmpty && `${notEmpty} non-empty ${notEmpty === 1 ? "folder" : "folders"}`
    ].filter(Boolean);
    const what = deleted === 1 && trashed.length === 1 ? quote(name) : `${deleted} ${deleted === 1 ? "item" : "items"}`;
    const summary = `Moved ${what} to the trash${kept.length ? `, kept ${kept.join(" and ")}` : ""}${failed ? ` (${failed} failed)` : ""}`;
    const undoDelete = deleted > 0 ? record({
      label: "delete",
      async undo() {
        // Empty folders aren't trashed, just recreated; files come back from the trash into their folders.
        for(const path of removedFolders) await cms.actions.folders.create({ path });
        for(const id of trashed) await cms.actions.trash.restore({ id });
      }
    }) : undefined;
    notify(summary, { type: failed ? "error" : kept.length ? "info" : "success", undo: undoDelete });
  }

  return { bulkMove, bulkDelete };
}
