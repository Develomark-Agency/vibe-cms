import { FolderPlusIcon, LayoutGridIcon, ListTreeIcon, PanelRightCloseIcon, PanelRightOpenIcon, SearchIcon, Undo2Icon, UploadIcon } from "lucide-react";
import { useRef } from "react";
import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Kbd } from "../../components/ui/kbd.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip.tsx";
import { PageHeader } from "../page.tsx";
import { Segmented } from "../segmented.tsx";
import type { UndoEntry } from "./feedback.ts";

export type View = "tree" | "grid";

/** The title and the toolbar: search, view, undo, new folder, upload, and the preview pane's toggle. */
export function MediaHeader({ search, onSearch, view, onView, canWrite, history, onUndo, onNewFolder, uploading, onUpload, paneOpen, onTogglePane }: {
  search: string,
  onSearch(search: string): void,
  view: View,
  onView(view: View): void,
  canWrite: boolean,
  history: UndoEntry[],
  onUndo(): void,
  onNewFolder(): void,
  uploading: boolean,
  onUpload(files: FileList): void,
  paneOpen: boolean,
  onTogglePane(): void
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  return (
    <PageHeader eyebrow="Library" title="Media" actions={<>
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={search} onChange={e => onSearch(e.target.value)} placeholder="Search all files" className="w-48 pl-8" />
      </div>
      <Segmented<View>
        label="View"
        value={view}
        onChange={onView}
        options={[
          { value: "tree", label: <><ListTreeIcon className="size-4" /> Tree</> },
          { value: "grid", label: <><LayoutGridIcon className="size-4" /> Folders</> }
        ]}
      />
      {canWrite && (
        <>
          <Tooltip>
            <TooltipTrigger render={
              <Button variant="ghost" size="icon" aria-label={history.length ? `Undo ${history.at(-1)!.label}` : "Nothing to undo"} disabled={history.length === 0} onClick={onUndo}>
                <Undo2Icon />
              </Button>
            } />
            <TooltipContent>{history.length ? <>Undo {history.at(-1)!.label} <Kbd>⌘Z</Kbd></> : "Nothing to undo"}</TooltipContent>
          </Tooltip>
          <Button variant="outline" onClick={onNewFolder}><FolderPlusIcon /> New folder</Button>
          <input ref={fileInput} type="file" multiple hidden onChange={e => {
            if(e.target.files) onUpload(e.target.files);
            e.target.value = "";
          }} />
          <Button onClick={() => fileInput.current?.click()} disabled={uploading}>{uploading ? <Spinner /> : <UploadIcon />} Upload</Button>
        </>
      )}
      <Tooltip>
        <TooltipTrigger render={
          <Button variant="ghost" size="icon" aria-label={paneOpen ? "Hide preview" : "Show preview"} aria-pressed={paneOpen} onClick={onTogglePane} className="hidden lg:inline-flex">
            {paneOpen ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />}
          </Button>
        } />
        <TooltipContent>{paneOpen ? "Hide preview" : "Show preview"}</TooltipContent>
      </Tooltip>
    </>} />
  );
}
