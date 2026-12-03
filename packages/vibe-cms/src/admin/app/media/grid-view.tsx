import { CornerLeftUpIcon, FolderIcon } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent } from "react";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { cn } from "../../lib/utils.ts";
import { Delayed } from "../delayed.tsx";
import { staggerIndex } from "../pages.tsx";
import { EmptyLibrary } from "./empty-library.tsx";
import { FolderMenu } from "./folder-menu.tsx";
import { nameOf, parentOf } from "./folder-paths.ts";
import { GridFile } from "./grid-file.tsx";
import { KEY_FOCUS, focusRow, moveInGrid, navigateRows } from "./row-navigation.ts";
import { PickBox, usePick, type Item } from "./selection.tsx";
import { useDropTarget, type FolderActions } from "./use-drop-target.ts";
import { useFolderFiles, type Library } from "./use-library.ts";

/** The current folder's subfolders as a list, its files as a grid. */
export function GridView({ library, folder, selected, onSelect, actions }: {
  library: Library,
  folder: string | null,
  selected: string | null,
  onSelect(id: string): void,
  actions: FolderActions
}) {
  const files = useFolderFiles(folder);
  const subfolders = library.childrenOf(folder);
  const loading = library.loading || files.isLoading;
  const view = useRef<HTMLDivElement>(null);
  // Moving between folders with the keyboard keeps the keyboard in the view: on the folder just
  // left (going up), else the first thing inside (not the "Parent folder" row).
  const keyed = useRef<{ from: string | null } | null>(null);
  useEffect(() => {
    const pending = keyed.current;
    if(!pending || loading) return;
    keyed.current = null;
    const rows = [...(view.current?.querySelectorAll<HTMLElement>("[data-nav]") ?? [])];
    const target = rows.find(r => pending.from !== null && r.dataset.path === pending.from) ?? rows.find(r => r.dataset.nav !== "parent") ?? rows[0];
    target?.focus();
  }, [folder, loading]);
  function go(path: string | null) {
    keyed.current = { from: folder };
    actions.open(path);
  }
  // The file the keyboard left the grid from, going up into the folder list; Down returns to it.
  const gridSpot = useRef<string | null>(null);
  useEffect(() => {
    gridSpot.current = null;
  }, [folder]);
  /** Down from the last folder row: back to the file Up left from, if it's still there. */
  function returnToGrid(event: KeyboardEvent<HTMLElement>): boolean {
    if(event.key !== "ArrowDown" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !gridSpot.current) return false;
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-nav]");
    const above = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-nav]:not([data-nav=file])")];
    if(!row || row !== above.at(-1)) return false;
    const file = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-nav=file]")]
      .find(f => f.closest<HTMLElement>("[data-pick]")?.dataset.pick === gridSpot.current);
    if(!file) return false;
    event.preventDefault();
    focusRow(file);
    return true;
  }
  return (
    <div
      ref={view}
      data-drop-area=""
      className="flex flex-col gap-5 rounded-[16px] transition-shadow duration-300"
      onKeyDown={event => {
        if(returnToGrid(event)) return;
        if(moveInGrid(event, file => {
          gridSpot.current = file.closest<HTMLElement>("[data-pick]")?.dataset.pick ?? null;
        })) return;
        navigateRows(event, {
          right(row) {
            if(row.dataset.nav === "folder") go(row.dataset.path!);
          },
          left() {
            if(folder !== null) go(parentOf(folder));
          }
        });
      }}
    >
      {(folder !== null || subfolders.length > 0) && (
        // 4px of card padding around 12px rows: a 16px card.
        <div className="stagger flex flex-col gap-0.5 rounded-[16px] elevated p-1">
          {folder !== null && <ParentRow folder={folder} library={library} actions={actions} />}
          {subfolders.map((f, i) => <FolderRow key={f.path} path={f.path} index={i + 1} library={library} actions={actions} />)}
        </div>
      )}
      {loading ? (
        <Delayed><div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="aspect-[4/3.6] rounded-[14px]" />)}</div></Delayed>
      ) : files.data?.assets.length ? (
        <div className="stagger grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
          {files.data.assets.map((asset, i) => (
            <GridFile key={asset.id} asset={asset} index={i} selected={selected === asset.id} onSelect={() => onSelect(asset.id)} onOpen={() => actions.openFile(asset)} />
          ))}
        </div>
      ) : subfolders.length === 0 ? <EmptyLibrary folder={folder} /> : (
        <p className="px-1 text-sm text-muted-foreground">No files directly in this folder.</p>
      )}
    </div>
  );
}

/** Always first inside a folder: up one level. Also a drop target for moving things there. */
function ParentRow({ folder, library, actions }: { folder: string, library: Library, actions: FolderActions }) {
  const parent = parentOf(folder);
  const drop = useDropTarget(parent, actions.dropInto, library.canWrite);
  return (
    <button
      type="button"
      data-nav="parent"
      {...drop.props}
      onClick={() => actions.open(parent)}
      style={staggerIndex(0)}
      className={cn(
        "flex h-11 items-center gap-3 rounded-[12px] px-3 text-left text-sm text-muted-foreground transition-[background-color,color,scale] duration-150 outline-none hover:bg-foreground/[0.04] hover:text-foreground focus-visible:bg-foreground/[0.06] focus-visible:text-foreground focus-visible:shadow-[inset_0_0_0_1.5px_var(--ring)] active:scale-[0.995]",
        drop.over && "bg-foreground/[0.08] text-foreground shadow-[inset_0_0_0_1px_var(--brand)]"
      )}
    >
      <CornerLeftUpIcon className="size-4 shrink-0" />
      <span className="truncate">{parent ? nameOf(parent) : "All files"}</span>
      <span className="ml-auto pr-1 text-xs">Parent folder</span>
    </button>
  );
}

function FolderRow({ path, index, library, actions }: { path: string, index: number, library: Library, actions: FolderActions }) {
  const drop = useDropTarget(path, actions.dropInto, library.canWrite);
  const count = library.itemCount(path);
  const item: Item = { kind: "folder", path };
  const { key, picked, selection } = usePick(item);
  return (
    <div
      data-pick={key}
      {...drop.props}
      {...selection.drag(item)}
      style={staggerIndex(index)}
      className={cn(
        "group/pick flex h-11 items-center gap-1 rounded-[12px] pr-1.5 pl-2 transition-[background-color,box-shadow,scale] duration-150 active:scale-[0.995]",
        KEY_FOCUS,
        picked ? "raised" : "hover:bg-foreground/[0.04]",
        drop.over && "bg-foreground/[0.08] shadow-[inset_0_0_0_1px_var(--brand)]"
      )}
    >
      <PickBox item={item} />
      <button type="button" data-nav="folder" data-path={path} onClick={event => selection.click(item, event, () => actions.open(path))} className="flex min-w-0 flex-1 items-center gap-3 self-stretch pl-2.5 text-left text-sm outline-none">
        <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate font-medium">{nameOf(path)}</span>
        <span className="ml-auto pr-1 text-xs text-muted-foreground tabular-nums">{count === 1 ? "1 item" : `${count} items`}</span>
      </button>
      {/* 6px in from the 12px row's edge: a 6px corner. */}
      <FolderMenu path={path} library={library} actions={actions} className="size-8 rounded-[6px]" />
    </div>
  );
}
