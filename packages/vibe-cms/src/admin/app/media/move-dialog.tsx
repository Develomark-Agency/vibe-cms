import { FolderIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { cn } from "../../lib/utils.ts";
import { isInside, nameOf, parentOf } from "./folder-paths.ts";
import { bulkLabel, type Bulk } from "./selection.tsx";
import type { Library } from "./use-library.ts";

/** Picks a destination folder. A folder can't go into itself or its own subfolders. */
export function MoveDialog({ library, bulk, onOpenChange, onMove }: {
  library: Library,
  bulk: Bulk | null,
  onOpenChange(open: boolean): void,
  onMove(target: string | null): Promise<void>
}) {
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Where everything currently is, if that's one place.
  const places = bulk ? new Set([...bulk.files.map(f => f.folder), ...bulk.folders.map(parentOf)]) : new Set<string | null>();
  const current = places.size === 1 ? [...places][0]! : undefined;
  useEffect(() => {
    if(bulk) setTarget(current ?? null);
  }, [bulk]);
  const name = bulk ? bulkLabel(bulk) : "";
  const options: Array<{ path: string | null, depth: number }> = [
    { path: null, depth: 0 },
    ...library.folders
      .filter(f => !bulk?.folders.some(moving => isInside(f.path, moving)))
      .map(f => ({ path: f.path, depth: f.path.split("/").length }))
  ];
  return (
    <Dialog open={bulk !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="truncate pr-6">Move “{name}”</DialogTitle>
          <DialogDescription>{bulk && bulk.files.length + bulk.folders.length > 1 ? "Choose where they should live." : "Choose where it should live."}</DialogDescription>
        </DialogHeader>
        {/* 4px of well around 10px rows: a 14px well. */}
        <div role="listbox" aria-label="Destination" className="flex max-h-72 flex-col gap-px overflow-y-auto rounded-[14px] well p-1">
          {options.map(option => (
            <button
              key={option.path ?? ""}
              type="button"
              role="option"
              aria-selected={target === option.path}
              onClick={() => setTarget(option.path)}
              className={cn(
                "flex h-8 shrink-0 items-center gap-2 rounded-[10px] pr-2 text-left text-sm transition-colors",
                target === option.path ? "raised font-medium" : "hover:bg-foreground/[0.05]"
              )}
              style={{ paddingLeft: 8 + option.depth * 16 }}
            >
              <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{option.path ? nameOf(option.path) : "All files"}</span>
              {option.path === current && <span className="ml-auto text-xs text-muted-foreground">Current</span>}
            </button>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={target === current || busy} onClick={async () => {
            setBusy(true);
            await onMove(target);
            setBusy(false);
          }}>{busy && <Spinner />} Move here</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
