import { useState } from "react";
import type { DocumentState } from "../../../handler/engine/index.ts";
import { Button } from "../../components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { formatDate, useAdmin } from "../context.tsx";
import { Segmented } from "../segmented.tsx";

function toLocalInput(date: Date): string {
  function pad(n: number) {
    return String(n).padStart(2, "0");
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Taking a page off the site: now, or at a time. (Publishing, now or later, is decided on the review page.) */
export function UnpublishDialog({ open, onOpenChange, type, id, onDone, onError }: {
  open: boolean,
  onOpenChange(open: boolean): void,
  type: string,
  id: string,
  onDone(doc: DocumentState): void,
  onError(error: unknown): void
}) {
  const { cms, locale } = useAdmin();
  const [mode, setMode] = useState<"now" | "later">("now");
  const [when, setWhen] = useState(() => toLocalInput(new Date(Date.now() + 24 * 3600 * 1000)));
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Unpublish</DialogTitle>
          <DialogDescription>The page comes off the site. Its changes and history are kept, and you can publish it again.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Segmented<"now" | "later"> label="When" value={mode} onChange={setMode} options={[{ value: "now", label: "Now" }, { value: "later", label: "At a time" }]} />
          {mode === "later" && (
            <label className="grid gap-1.5 text-sm font-medium">
              Date and time
              <Input type="datetime-local" value={when} onChange={event => setWhen(event.target.value)} />
            </label>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="destructive" disabled={busy || (mode === "later" && !when)} onClick={async () => {
            setBusy(true);
            try {
              if(mode === "now") {
                onDone(await cms.actions.documents.unpublish({ type, id, locale }));
                cms.toast("Unpublished", { type: "success" });
              } else {
                const runAt = new Date(when).toISOString();
                onDone(await cms.actions.documents.schedule({ type, id, locale, action: "unpublish", runAt }));
                cms.toast(`Scheduled to unpublish ${formatDate(runAt)}`, { type: "success" });
              }
              onOpenChange(false);
            } catch (error) {
              onError(error);
            } finally {
              setBusy(false);
            }
          }}>{busy && <Spinner />} {mode === "now" ? "Unpublish" : "Schedule unpublish"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
