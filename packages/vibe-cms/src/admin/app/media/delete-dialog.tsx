import { useState } from "react";
import { Button } from "../../components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { bulkLabel, describeBulk, type Bulk } from "./selection.tsx";

export function DeleteDialog({ bulk, onOpenChange, onDelete }: { bulk: Bulk | null, onOpenChange(open: boolean): void, onDelete(): Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={bulk !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="truncate pr-6">Delete {bulk ? bulkLabel(bulk) : ""}?</DialogTitle>
          <DialogDescription>
            {bulk && describeBulk(bulk)}. Files go to the trash, where they can be restored. Files used by documents, and folders that still have other files in them, are kept.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="destructive" autoFocus disabled={busy} onClick={async () => {
            setBusy(true);
            await onDelete();
            setBusy(false);
          }}>{busy && <Spinner />} Delete</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
