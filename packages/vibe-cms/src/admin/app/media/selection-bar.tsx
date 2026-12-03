import { FolderInputIcon, Trash2Icon, XIcon } from "lucide-react";
import { Button } from "../../components/ui/button.tsx";
import { Kbd } from "../../components/ui/kbd.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip.tsx";
import { describeBulk, type Bulk } from "./selection.tsx";

/**
 * Floats at the bottom of the browser while several things are selected.
 * Radii nest: 6px of bar padding around 10px buttons makes a 16px bar.
 */
export function SelectionBar({ bulk, canWrite, canDelete, onMove, onDelete, onClear }: {
  bulk: Bulk,
  canWrite: boolean,
  canDelete: boolean,
  onMove(): void,
  onDelete(): void,
  onClear(): void
}) {
  const count = bulk.files.length + bulk.folders.length;
  return (
    <div role="toolbar" aria-label="Selection" className="sticky bottom-4 z-30 mx-auto mt-4 flex w-fit items-center gap-1 rounded-[16px] floating p-1.5 duration-150 animate-in fade-in slide-in-from-bottom-2">
      <div className="px-2.5 leading-tight">
        <p className="text-sm font-medium tabular-nums">{count} selected</p>
        <p className="text-[11px] text-muted-foreground">{describeBulk(bulk)}</p>
      </div>
      {canWrite && <Button variant="ghost" onClick={onMove}><FolderInputIcon /> Move…</Button>}
      {canDelete && <Button variant="ghost" className="text-destructive" onClick={onDelete}><Trash2Icon /> Delete</Button>}
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Clear selection" onClick={onClear}><XIcon /></Button>} />
        <TooltipContent>Clear selection <Kbd>Esc</Kbd></TooltipContent>
      </Tooltip>
    </div>
  );
}
