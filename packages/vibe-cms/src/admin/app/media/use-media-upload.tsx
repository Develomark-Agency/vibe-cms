import { useState } from "react";
import { useAdmin } from "../context.tsx";
import type { Dropped } from "../dropped-files.ts";
import { useUpload } from "../pickers/index.tsx";
import { notify, quote, type UndoEntry } from "./feedback.ts";
import { join, nameOf } from "./folder-paths.ts";
import type { Library } from "./use-library.ts";
import type { Go } from "./use-media-location.ts";

/** Uploads into a folder (files from a picker or a drop, folders included), with its undo step and a toast. */
export function useMediaUpload({ library, go, record }: {
  library: Library,
  go: Go,
  record(entry: UndoEntry): () => void
}) {
  const { cms } = useAdmin();
  const { uploadFiles, uploading } = useUpload();
  // Every folder an upload of folders brought in, so the tree shows what arrived, not just the top level.
  const [revealed, setRevealed] = useState<string[]>([]);

  async function uploadInto(target: string | null, files: FileList | File[] | Dropped) {
    const dropped: Dropped = Array.isArray(files) || files instanceof FileList
      ? { files: Array.from(files).map(file => ({ file, folder: null })), folders: [] }
      : files;
    // Folders that didn't exist before this drop: undo removes them again.
    const existing = new Set(library.folders.map(f => f.path));
    const created = dropped.folders.map(path => join(target, path)).filter(path => !existing.has(path));
    // Every dropped folder, so empty ones arrive too; uploads make the rest. Not until the upload is confirmed.
    async function makeFolders() {
      for(const path of dropped.folders) await library.createFolder(join(target, path));
    }
    // Uploading folders always asks first, listing what's in them.
    const topFolders = dropped.folders.filter(path => !path.includes("/"));
    const uploaded = await uploadFiles(dropped.files, { folder: target ?? undefined }, makeFolders, topFolders);
    if(uploaded === null) return;
    // Uploads into new subfolders add them to the tree, opened.
    if(dropped.folders.length) {
      library.refresh();
      setRevealed(dropped.folders.map(path => join(target, path)));
    }
    const last = uploaded.at(-1);
    // A single dropped folder opens; otherwise the target does, at the last file.
    const top = dropped.folders.filter(path => !path.includes("/"));
    const singleFolder = top.length === 1 && dropped.files.every(f => f.folder) ? join(target, top[0]!) : null;
    if(!last) {
      if(singleFolder) go({ folder: singleFolder, file: null });
      return;
    }
    go(singleFolder ? { folder: singleFolder, file: null } : { folder: target, file: last.id });
    const undoUpload = record({
      label: uploaded.length === 1 ? "upload" : "uploads",
      async undo() {
        // An undone upload never happened, so it skips the trash.
        for(const asset of uploaded) {
          const { trash } = await cms.actions.assets.delete({ id: asset.id });
          await cms.actions.trash.purge({ id: trash });
        }
        // Deepest first; each is empty once its files are gone.
        for(const path of [...created].sort((a, b) => b.length - a.length)) await cms.actions.folders.delete({ path }).catch(() => {});
        library.refresh();
        go(singleFolder ? { folder: target, file: null } : { file: null });
      }
    });
    // A short headline, with the long parts (file names, what was removed) underneath on their own lines.
    const cleaned = uploaded.filter(asset => asset.meta.metadataRemoved).length;
    const into = target ? nameOf(target) : "All files";
    const headline = singleFolder
      ? `Uploaded ${quote(nameOf(singleFolder))}`
      : uploaded.length === 1 ? `Uploaded to ${into}` : `Uploaded ${uploaded.length} files to ${into}`;
    const removed = cleaned === 0 ? null : uploaded.length === 1 ? "Location and camera details removed" : `Details removed from ${cleaned} of ${uploaded.length}`;
    notify(headline, {
      type: "success",
      undo: undoUpload,
      description: (
        <span className="flex min-w-0 flex-col">
          {singleFolder && <span>{uploaded.length === 1 ? "1 file" : `${uploaded.length} files`} to {into}</span>}
          {!singleFolder && uploaded.length === 1 && <span className="truncate" title={last.filename}>{last.filename}</span>}
          {removed && <span>{removed}</span>}
        </span>
      )
    });
  }

  return { uploadInto, uploading, revealed };
}
