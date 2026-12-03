import { useEffect, useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { cn } from "../../lib/utils.ts";
import { CollapsedPath } from "../collapsed-path.tsx";

export function FolderNameDialog({ open, title, description, initial, submitLabel, onOpenChange, onSubmit }: {
  open: boolean,
  title: string,
  description?: ReactNode,
  initial: string,
  submitLabel: string,
  onOpenChange(open: boolean): void,
  onSubmit(name: string): Promise<void>
}) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if(open) setName(initial);
  }, [open, initial]);
  const valid = name.trim() && !name.includes("/");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        {/* min-w-0: a long path wraps inside the dialog instead of widening the form past it. */}
        <form className="flex min-w-0 flex-col gap-4" onSubmit={async event => {
          event.preventDefault();
          if(!valid) return;
          setBusy(true);
          await onSubmit(name.trim());
          setBusy(false);
        }}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <Input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Folder name" aria-label="Folder name" />
          {name.includes("/") && <p className="text-xs text-destructive">Folder names can't contain “/”.</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!valid || busy}>{busy && <Spinner />} {submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A folder path on one line: "All files" at the top; a long path folds its middle into "…". */
export function FolderPath({ path }: { path: string | null }) {
  if(!path) return <span className="font-medium text-foreground">All files</span>;
  return (
    <CollapsedPath
      items={path.split("/")}
      label={part => part}
      separator="/"
      renderItem={(part, last) => <span className={cn("truncate", last && "font-medium text-foreground")} title={last ? path : undefined}>{part}</span>}
    />
  );
}
