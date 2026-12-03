import { useState } from "react";
import { Button } from "../../admin/components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../admin/components/ui/dialog.tsx";
import { Input } from "../../admin/components/ui/input.tsx";
import { Spinner } from "../../admin/components/ui/spinner.tsx";
import { TemplatePicker } from "../access/index.ts";
import { isClaimLink, type PanelBackend } from "../backend.ts";
import { useAddSite } from "./useAddSite.ts";

export function AddSiteDialog({ backend, open, onOpenChange }: { backend: PanelBackend, open: boolean, onOpenChange(open: boolean): void }) {
  const [url, setUrl] = useState("");
  const [templateId, setTemplateId] = useState<string | null | undefined>(undefined);
  const add = useAddSite(backend, url, () => {
    onOpenChange(false);
    setUrl("");
    setTemplateId(undefined);
  }, templateId);
  return (
    <Dialog open={open} onOpenChange={next => {
      onOpenChange(next);
      if(!next) add.reset();
    }}>
      <DialogContent>
        <form onSubmit={e => {
          e.preventDefault();
          add.mutate();
        }} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Add a site</DialogTitle>
            <DialogDescription>
              Paste the site's address. The panel reads its <code className="text-xs">/.well-known/vibe-cms</code> and checks that it trusts this panel's org.
              {backend.attachSite && <> A site deployed without an org logs a claim link instead (ending in <code className="text-xs">#claim=…</code>): paste that, and the panel attaches it to your org.</>}
            </DialogDescription>
          </DialogHeader>
          <Input autoFocus value={url} onChange={e => setUrl(e.target.value)} placeholder={backend.attachSite ? "https://client-site.com, or its claim link" : "https://client-site.com"} aria-label="Site URL or claim link" />
          {add.isError && <p className="text-sm text-destructive">{(add.error as Error).message}</p>}
          {backend.hub && open && <TemplatePicker hub={backend.hub} value={templateId} onChange={setTemplateId} />}
          {backend.hub && <p className="text-xs text-muted-foreground">You'll own this site and can change its roles at any time. The panel's admins can too.</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!url.trim() || add.isPending}>{add.isPending && <Spinner />} {isClaimLink(url) ? "Attach site" : "Add site"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
