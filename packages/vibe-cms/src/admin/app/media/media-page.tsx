import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type DragEvent } from "react";
import type { Asset } from "../../index.ts";
import { cn } from "../../lib/utils.ts";
import { useAdmin } from "../context.tsx";
import { readDrop } from "../dropped-files.ts";
import { Page } from "../page.tsx";
import { useDebounced } from "../pages.tsx";
import { assetTextKind } from "../text-file.tsx";
import { Breadcrumb } from "./breadcrumb.tsx";
import { ASSET_TYPE, FOLDER_TYPE, ITEMS_TYPE } from "./drag-and-drop.ts";
import { notify, quote } from "./feedback.ts";
import { isInside, nameOf, parentOf } from "./folder-paths.ts";
import { GridView } from "./grid-view.tsx";
import { MediaDialogs, type Dialogs } from "./media-dialogs.tsx";
import { MediaHeader, type View } from "./media-header.tsx";
import { PreviewPane } from "./preview-pane.tsx";
import { SearchResults } from "./search-results.tsx";
import { SelectionBar } from "./selection-bar.tsx";
import { SelectionSummary } from "./selection-summary.tsx";
import { SelectionContext, toBulk, type Bulk } from "./selection.tsx";
import { store, stored } from "./stored-choice.ts";
import { TreeView } from "./tree-view.tsx";
import type { FolderActions } from "./use-drop-target.ts";
import { useBulkActions } from "./use-bulk-actions.ts";
import { useLibrary } from "./use-library.ts";
import { useMediaLocation } from "./use-media-location.ts";
import { useMediaShortcuts } from "./use-media-shortcuts.ts";
import { useMediaUpload } from "./use-media-upload.tsx";
import { useSelectionState } from "./use-selection-state.ts";
import { useUndoHistory } from "./use-undo-history.ts";

export function MediaPage() {
  const { cms, site } = useAdmin();
  const library = useLibrary();
  const { folder, selected, go } = useMediaLocation();
  const [view, setView] = useState<View>(() => stored("vibe:media-view", "tree", ["tree", "grid"] as const));
  const [paneOpen, setPaneOpen] = useState(() => stored("vibe:media-preview", "open", ["open", "closed"] as const) === "open");
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<Dialogs | null>(null);
  const [editing, setEditing] = useState<Asset | null>(null);
  const [dragging, setDragging] = useState(false);
  const browser = useRef<HTMLDivElement>(null);
  const { picked, multi, selection, registry, clearSelection, selectVisible } = useSelectionState(browser, library.canWrite);
  const { history, record, undo } = useUndoHistory(library.refresh);
  const { uploadInto, uploading, revealed } = useMediaUpload({ library, go, record });
  const { bulkMove, bulkDelete } = useBulkActions({ library, folder, selected, go, record, clearSelection });
  const query = useDebounced(search);
  const results = useQuery({
    queryKey: ["assets", { search: query }],
    enabled: query.length > 0,
    queryFn: () => cms.assets.list({ search: query, limit: 200 }),
    placeholderData: keepPreviousData
  });

  useEffect(() => {
    document.title = `Media · ${site.name}`;
  }, [site.name]);

  // What's on screen changes wholesale: start over. (The tree keeps its selection as folders open and close.)
  useEffect(clearSelection, [view, view === "grid" ? folder : null, query]);

  useMediaShortcuts({
    blocked: Boolean(dialog || editing),
    picked,
    multi,
    canDelete: library.canDelete,
    undo,
    selectVisible,
    clearSelection,
    onDelete: bulk => setDialog({ kind: "delete", bulk })
  });

  function select(id: string) {
    go({ file: id });
    if(!paneOpen) togglePane(true);
  }

  function togglePane(open = !paneOpen) {
    setPaneOpen(open);
    store("vibe:media-preview", open ? "open" : "closed");
  }

  async function renameFile(asset: Asset, filename: string) {
    const renamed = await library.renameAsset(asset.id, filename);
    if(!renamed) return;
    const undoRename = record({
      label: "rename",
      undo: async () => {
        await cms.actions.assets.update({ id: asset.id, filename: asset.filename });
      }
    });
    notify(`Renamed to ${quote(renamed.filename)}`, { type: "success", undo: undoRename });
  }

  /** Drops onto a folder (or the root, null): desktop files upload into it, files and folders move into it. */
  async function dropInto(target: string | null, event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    // Read now: a dropped folder's contents are only reachable while the event is being handled.
    const desktop = event.dataTransfer.types.includes("Files") ? readDrop(event.dataTransfer) : null;
    const items = event.dataTransfer.getData(ITEMS_TYPE);
    const assetId = event.dataTransfer.getData(ASSET_TYPE);
    const folderPath = event.dataTransfer.getData(FOLDER_TYPE);
    if(items) {
      await bulkMove(JSON.parse(items) as Bulk, target);
    } else if(assetId || folderPath) {
      // From an older drag source: look up where the file was so the move can be undone.
      const known = assetId ? registry.current.get(`f:${assetId}`) : undefined;
      const file = known?.kind === "file" ? known.asset : assetId ? await cms.assets.get(assetId) : null;
      await bulkMove({ files: file ? [{ id: file.id, folder: file.folder, size: file.size, name: file.filename }] : [], folders: folderPath ? [folderPath] : [] }, target);
    } else if(desktop && library.canWrite) {
      await uploadInto(target, await desktop);
    }
  }

  const actions: FolderActions = {
    open: path => go({ folder: path, file: null }),
    // Double-click: text files open in the editor.
    openFile(asset) {
      if(assetTextKind(asset) && library.canWrite) setEditing(asset);
    },
    newFolder: parent => setDialog({ kind: "new-folder", parent }),
    rename: path => setDialog({ kind: "rename-folder", path }),
    move: path => setDialog({ kind: "move", bulk: { files: [], folders: [path] } }),
    async remove(path) {
      if(await library.deleteFolder(path) && isInside(folder, path)) go({ folder: parentOf(path) });
    },
    dropInto
  };

  const searching = query.length > 0;

  return (
    <Page
      className="min-h-full"
      // Capture: folders and the list stop the event, and while one of them is highlighted this outline steps aside.
      onDragOverCapture={event => {
        if(!library.canWrite || !event.dataTransfer.types.includes("Files")) return;
        setDragging(!(event.target as Element).closest?.("[data-drop-target]"));
      }}
      onDragOver={event => {
        if(!library.canWrite || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
      }}
      onDragLeave={event => event.currentTarget === event.target && setDragging(false)}
      onDrop={event => void dropInto(folder, event)}
    >
      {/* The breadcrumb gets its own line so the toolbar doesn't jump as paths get longer. */}
      <MediaHeader
        search={search}
        onSearch={setSearch}
        view={view}
        onView={next => {
          setView(next);
          store("vibe:media-view", next);
        }}
        canWrite={library.canWrite}
        history={history}
        onUndo={() => void undo()}
        onNewFolder={() => setDialog({ kind: "new-folder", parent: folder })}
        uploading={uploading}
        onUpload={files => void uploadInto(folder, files)}
        paneOpen={paneOpen}
        onTogglePane={() => togglePane()}
      />
      <Breadcrumb folder={folder} onOpen={path => go({ folder: path, file: null })} onDrop={dropInto} />

      <SelectionContext.Provider value={selection}>
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
          <div ref={browser} className={cn("relative min-w-0 flex-1", dragging && "[&_[data-drop-area]]:drop-glow")}>
            {searching ? (
              <SearchResults loading={results.isLoading} assets={results.data?.assets} selected={selected} onSelect={id => select(id)} query={query} />
            ) : view === "tree" ? (
              <TreeView library={library} folder={folder} reveal={revealed} selected={selected} onSelect={(id, inFolder) => go({ folder: inFolder, file: id })} actions={actions} />
            ) : (
              <GridView library={library} folder={folder} selected={selected} onSelect={id => select(id)} actions={actions} />
            )}
            {library.canWrite && <p className="mt-3 text-xs text-muted-foreground">Drop files anywhere to upload them{folder ? ` into ${nameOf(folder)}` : ""}. Drag files and folders onto a folder to move them. ⌘-click or Shift-click to select several.</p>}
            {multi && picked.size > 0 && (
              <SelectionBar
                bulk={toBulk(picked.values())}
                canWrite={library.canWrite}
                canDelete={library.canDelete}
                onMove={() => setDialog({ kind: "move", bulk: toBulk(picked.values()) })}
                onDelete={() => setDialog({ kind: "delete", bulk: toBulk(picked.values()) })}
                onClear={clearSelection}
              />
            )}
          </div>
          {paneOpen && (
            <aside className="w-full shrink-0 lg:sticky lg:top-16 lg:w-80">
              {multi && picked.size > 0 ? <SelectionSummary items={[...picked.values()]} /> : <PreviewPane
                id={selected}
                folder={folder}
                library={library}
                onMove={asset => setDialog({ kind: "move", bulk: toBulk([{ kind: "file", asset }]) })}
                onEdit={asset => setEditing(asset)}
                onRename={(asset, filename) => renameFile(asset, filename)}
                onDeleted={(asset, trash) => {
                  go({ file: null });
                  const undoDelete = record({
                    label: "delete",
                    async undo() {
                      await cms.actions.trash.restore({ id: trash });
                      go({ file: asset.id });
                    }
                  });
                  notify(`Moved ${quote(asset.filename)} to the trash`, { type: "success", undo: undoDelete });
                }}
                onOpenFolder={path => go({ folder: path })}
              />}
            </aside>
          )}
        </div>
      </SelectionContext.Provider>

      <MediaDialogs
        dialog={dialog}
        setDialog={setDialog}
        editing={editing}
        setEditing={setEditing}
        library={library}
        folder={folder}
        go={go}
        record={record}
        bulkMove={bulkMove}
        bulkDelete={bulkDelete}
      />
    </Page>
  );
}
