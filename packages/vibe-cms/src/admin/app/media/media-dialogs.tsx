import type { Asset } from "../../index.ts";
import { Toaster } from "../../components/ui/sonner.tsx";
import { useAdmin } from "../context.tsx";
import { TextEditorDialog } from "../text-file.tsx";
import { DeleteDialog } from "./delete-dialog.tsx";
import { notify, quote, TOASTER, type UndoEntry } from "./feedback.ts";
import { FolderNameDialog, FolderPath } from "./folder-name-dialog.tsx";
import { isInside, join, nameOf, parentOf } from "./folder-paths.ts";
import { MoveDialog } from "./move-dialog.tsx";
import type { Bulk } from "./selection.tsx";
import type { Library } from "./use-library.ts";
import type { Go } from "./use-media-location.ts";

/** Which dialog is open, and what it's about. */
export type Dialogs =
  | { kind: "new-folder", parent: string | null }
  | { kind: "rename-folder", path: string }
  | { kind: "move", bulk: Bulk }
  | { kind: "delete", bulk: Bulk };

/** Every dialog the media page opens, plus the page's toaster. */
export function MediaDialogs({ dialog, setDialog, editing, setEditing, library, folder, go, record, bulkMove, bulkDelete }: {
  dialog: Dialogs | null,
  setDialog(dialog: Dialogs | null): void,
  editing: Asset | null,
  setEditing(asset: Asset | null): void,
  library: Library,
  folder: string | null,
  go: Go,
  record(entry: UndoEntry): () => void,
  bulkMove(bulk: Bulk, target: string | null): Promise<void>,
  bulkDelete(bulk: Bulk): Promise<void>
}) {
  const { cms } = useAdmin();
  return (
    <>
      <FolderNameDialog
        open={dialog?.kind === "new-folder" || dialog?.kind === "rename-folder"}
        title={dialog?.kind === "rename-folder" ? "Rename folder" : "New folder"}
        description={dialog?.kind === "new-folder" ? <span className="flex min-w-0 gap-1"><span className="shrink-0">In</span><FolderPath path={dialog.parent} /></span> : undefined}
        initial={dialog?.kind === "rename-folder" ? nameOf(dialog.path) : ""}
        submitLabel={dialog?.kind === "rename-folder" ? "Rename" : "Create"}
        onOpenChange={open => !open && setDialog(null)}
        onSubmit={async name => {
          if(dialog?.kind === "new-folder") {
            const created = await library.createFolder(join(dialog.parent, name));
            if(created) {
              go({ folder: created.path, file: null });
              const undoCreate = record({
                label: "new folder",
                async undo() {
                  await cms.actions.folders.delete({ path: created.path });
                  go({ folder: parentOf(created.path) });
                }
              });
              notify(`Created ${quote(nameOf(created.path))}`, { type: "success", undo: undoCreate });
            }
          } else if(dialog?.kind === "rename-folder") {
            const from = dialog.path;
            const moved = await library.moveFolder(from, join(parentOf(from), name));
            if(moved) {
              if(isInside(folder, from)) go({ folder: moved.path + folder!.slice(from.length) });
              const undoRename = record({
                label: "rename",
                undo: async () => {
                  await cms.actions.folders.move({ from: moved.path, to: from });
                }
              });
              notify(`Renamed to ${quote(nameOf(moved.path))}`, { type: "success", undo: undoRename });
            }
          }
          setDialog(null);
        }}
      />
      {editing && <TextEditorDialog asset={editing} open onOpenChange={open => !open && setEditing(null)} />}
      <MoveDialog
        library={library}
        bulk={dialog?.kind === "move" ? dialog.bulk : null}
        onOpenChange={open => !open && setDialog(null)}
        onMove={async target => {
          if(dialog?.kind === "move") await bulkMove(dialog.bulk, target);
          setDialog(null);
        }}
      />
      <Toaster id={TOASTER} position="bottom-center" />
      <DeleteDialog
        bulk={dialog?.kind === "delete" ? dialog.bulk : null}
        onOpenChange={open => !open && setDialog(null)}
        onDelete={async () => {
          if(dialog?.kind === "delete") await bulkDelete(dialog.bulk);
          setDialog(null);
        }}
      />
    </>
  );
}
