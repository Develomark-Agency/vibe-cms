import { ChevronRightIcon, FolderIcon, FolderOpenIcon } from "lucide-react";
import { useEffect, useState } from "react";
import type { Asset } from "../../index.ts";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { cn } from "../../lib/utils.ts";
import { Delayed } from "../delayed.tsx";
import { formatBytes } from "../pickers/index.tsx";
import { EmptyLibrary } from "./empty-library.tsx";
import { FileGlyph } from "./file-glyph.tsx";
import { FolderMenu } from "./folder-menu.tsx";
import { nameOf, parentOf } from "./folder-paths.ts";
import { KEY_FOCUS, focusRow, navigateRows } from "./row-navigation.ts";
import { PickBox, usePick, type Item } from "./selection.tsx";
import { useDropTarget, type FolderActions } from "./use-drop-target.ts";
import { useFolderFiles, type Library } from "./use-library.ts";

/**
 * A file tree (after shadcn's AI Elements one) on the editor's material: a
 * 16px card with 6px padding around 10px rows, 16px of indent per level.
 * A 22px gutter on the left holds the selection checkboxes, so they line up
 * whatever the depth.
 */
const GUTTER = 22;

function indent(depth: number, file = false): number {
  // Files sit 20px further in than folders: past the chevron, so their icon lines up under the folder's name.
  return 6 + GUTTER + depth * 16 + (file ? 20 : 0);
}

export function TreeView({ library, folder, reveal, selected, onSelect, actions }: {
  library: Library,
  folder: string | null,
  /** Folders to open, e.g. everything a dropped folder brought in. */
  reveal: string[],
  selected: string | null,
  onSelect(id: string, folder: string | null): void,
  actions: FolderActions
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(folder ? folder.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/")) : []));
  const root = useDropTarget(null, actions.dropInto, library.canWrite);
  const rootFiles = useFolderFiles(null);

  useEffect(() => {
    if(reveal.length) setExpanded(prev => new Set([...prev, ...reveal]));
  }, [reveal]);

  // Keep the current folder visible when it changes from elsewhere (breadcrumb, new folder).
  useEffect(() => {
    if(!folder) return;
    setExpanded(prev => {
      const next = new Set(prev);
      folder.split("/").forEach((_, i, parts) => next.add(parts.slice(0, i + 1).join("/")));
      return next;
    });
  }, [folder]);

  function toggle(path: string) {
    setExpanded(prev => {
      const next = new Set(prev);
      if(next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  if(library.loading || rootFiles.isLoading) {
    return <Delayed><div className="flex flex-col gap-1 rounded-[16px] elevated p-1.5">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-8 rounded-[10px]" />)}</div></Delayed>;
  }
  const topFolders = library.childrenOf(null);
  const files = rootFiles.data?.assets ?? [];
  return (
    <div
      role="tree"
      aria-label="Files"
      onKeyDown={event => navigateRows(event, {
        right(row) {
          if(row.dataset.nav !== "folder") return;
          // Closed: open it (as a click does). Open: step to its first row.
          if(row.dataset.open !== "true") row.click();
          else focusRow(row.closest("[role=treeitem]")?.querySelector<HTMLElement>("[role=group] [data-nav]"));
        },
        left(row) {
          // An open folder closes (as a click does, stepping out of it); anything else goes to its folder.
          if(row.dataset.nav === "folder" && row.dataset.open === "true") row.click();
          else focusRow(row.closest("[role=treeitem]")?.parentElement?.closest("[role=treeitem]")?.querySelector<HTMLElement>("[data-nav]"));
        }
      })}
      {...root.props}
      data-drop-area=""
      className={cn("flex min-h-64 flex-col gap-px rounded-[16px] elevated p-1.5 transition-shadow duration-300", root.over && "drop-glow")}
    >
      {topFolders.length === 0 && files.length === 0 && <EmptyLibrary />}
      {topFolders.map(f => (
        <TreeFolder key={f.path} path={f.path} depth={0} library={library} expanded={expanded} toggle={toggle} current={folder} selected={selected} onSelect={onSelect} actions={actions} />
      ))}
      {files.map(asset => (
        <TreeFile key={asset.id} asset={asset} depth={0} selected={selected === asset.id} onSelect={() => onSelect(asset.id, null)} onOpen={() => actions.openFile(asset)} />
      ))}
    </div>
  );
}

function TreeFolder({ path, depth, library, expanded, toggle, current, selected, onSelect, actions }: {
  path: string,
  depth: number,
  library: Library,
  expanded: Set<string>,
  toggle(path: string): void,
  current: string | null,
  selected: string | null,
  onSelect(id: string, folder: string | null): void,
  actions: FolderActions
}) {
  const open = expanded.has(path);
  const files = useFolderFiles(path, open);
  const drop = useDropTarget(path, actions.dropInto, library.canWrite);
  const subfolders = library.childrenOf(path);
  const item: Item = { kind: "folder", path };
  const { key, picked, selection } = usePick(item);
  return (
    <div role="treeitem" aria-expanded={open} aria-selected={picked || current === path}>
      <div
        data-pick={key}
        {...drop.props}
        {...selection.drag(item)}
        className={cn(
          "group/row group/pick relative flex h-8 items-center gap-1.5 rounded-[10px] pr-1 text-sm transition-[background-color,box-shadow] duration-150",
          KEY_FOCUS,
          picked ? "raised font-medium" : current === path ? "bg-foreground/[0.06] font-medium" : "hover:bg-foreground/[0.04]",
          drop.over && "bg-foreground/[0.1] shadow-[inset_0_0_0_1px_var(--brand)]"
        )}
        style={{ paddingLeft: indent(depth) }}
      >
        <PickBox item={item} className="absolute top-1/2 left-2 -translate-y-1/2" />
        <button
          type="button"
          data-nav="folder"
          data-open={open}
          className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch text-left outline-none"
          onClick={event => selection.click(item, event, () => {
            toggle(path);
            // Closing a folder steps out of it, so uploads and the preview don't stay in a folder you can't see.
            actions.open(open ? parentOf(path) : path);
          })}
        >
          <ChevronRightIcon className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-150", open && "rotate-90")} />
          {open ? <FolderOpenIcon className="size-4 shrink-0 text-muted-foreground" /> : <FolderIcon className="size-4 shrink-0 text-muted-foreground" />}
          <span className="truncate">{nameOf(path)}</span>
        </button>
        <span className="text-xs text-muted-foreground tabular-nums group-focus-within/row:hidden group-hover/row:hidden">{library.itemCount(path) || ""}</span>
        <FolderMenu path={path} library={library} actions={actions} className="hidden size-6 rounded-[6px] group-focus-within/row:flex group-hover/row:flex data-popup-open:flex" />
      </div>
      {open && (
        <div role="group" className="flex flex-col gap-px pt-px">
          {subfolders.map(f => (
            <TreeFolder key={f.path} path={f.path} depth={depth + 1} library={library} expanded={expanded} toggle={toggle} current={current} selected={selected} onSelect={onSelect} actions={actions} />
          ))}
          {files.isLoading && <div className="h-8 px-2 py-1.5" style={{ paddingLeft: indent(depth + 1, true) }}><Spinner className="size-3.5" /></div>}
          {files.data?.assets.map(asset => (
            <TreeFile key={asset.id} asset={asset} depth={depth + 1} selected={selected === asset.id} onSelect={() => onSelect(asset.id, path)} onOpen={() => actions.openFile(asset)} />
          ))}
          {!files.isLoading && subfolders.length === 0 && files.data?.assets.length === 0 && (
            <p className="h-8 py-1.5 text-xs text-muted-foreground" style={{ paddingLeft: indent(depth + 1, true) }}>Empty</p>
          )}
        </div>
      )}
    </div>
  );
}

function TreeFile({ asset, depth, selected, onSelect, onOpen }: { asset: Asset, depth: number, selected: boolean, onSelect(): void, onOpen(): void }) {
  const item: Item = { kind: "file", asset };
  const { key, picked, selection } = usePick(item);
  const highlighted = picked || (selected && !selection.multi);
  return (
    <div
      role="treeitem"
      aria-selected={highlighted}
      data-pick={key}
      {...selection.drag(item)}
      className={cn(
        "group/pick relative flex h-8 items-center rounded-[10px] text-sm transition-[background-color,box-shadow] duration-150",
        KEY_FOCUS,
        highlighted ? "raised font-medium" : "hover:bg-foreground/[0.04]"
      )}
    >
      <PickBox item={item} className="absolute top-1/2 left-2 -translate-y-1/2" />
      <button
        type="button"
        data-nav="file"
        onClick={event => selection.click(item, event, onSelect)}
        onDoubleClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-2 self-stretch pr-2 text-left outline-none"
        style={{ paddingLeft: indent(depth, true) }}
      >
        <FileGlyph asset={asset} className="size-5 rounded-[4px]" />
        <span className="min-w-0 flex-1 truncate">{asset.filename}</span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatBytes(asset.size)}</span>
      </button>
    </div>
  );
}
