import { useState } from "react";
import { Button } from "../../admin/components/ui/button.tsx";
import { Input } from "../../admin/components/ui/input.tsx";
import { Spinner } from "../../admin/components/ui/spinner.tsx";
import type { PanelBackend } from "../backend.ts";
import { useAddSite } from "./useAddSite.ts";

/** The sidebar's inline version of the add dialog. */
export function AddSiteForm({ backend }: { backend: PanelBackend }) {
  const [url, setUrl] = useState("");
  const add = useAddSite(backend, url, () => setUrl(""));
  const hosted = backend.mode === "hosted";
  return (
    <form onSubmit={e => {
      e.preventDefault();
      add.mutate();
    }} className="grid gap-3">
      <div className="space-y-1">
        <h2 className="text-sm font-medium">Add a site</h2>
        <p className="text-sm text-muted-foreground">
          {hosted
            ? <>Paste the address of a site running <span className="whitespace-nowrap">Vibe CMS</span>, or the claim link from a new site.</>
            : "Enter the address of a running dev server."}
        </p>
      </div>
      <div className="flex gap-2">
        <Input value={url} onChange={e => {
          setUrl(e.target.value);
          if(add.isError) add.reset();
        }} placeholder={hosted ? "client-site.com" : "localhost:4321"} aria-label="Site URL or claim link" className="min-w-0 flex-1" />
        <Button type="submit" disabled={!url.trim() || add.isPending}>{add.isPending && <Spinner />} Add</Button>
      </div>
      {add.isError && <p className="text-sm text-destructive">{(add.error as Error).message}</p>}
    </form>
  );
}
