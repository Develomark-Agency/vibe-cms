import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "../../admin/components/ui/button.tsx";
import { Checkbox } from "../../admin/components/ui/checkbox.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../admin/components/ui/dialog.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../admin/components/ui/select.tsx";
import { Spinner } from "../../admin/components/ui/spinner.tsx";
import { cn } from "../../admin/lib/utils.ts";
import type { PanelHub, PanelRoleRules } from "../backend.ts";
import { Loading } from "./Loading.tsx";

/** Re-applying is explicit: it shows what would change against the site's roles, and asks before overwriting. */
export function ApplyTemplateDialog({ hub, siteId, current, open, onOpenChange, onApplied }: {
  hub: PanelHub,
  siteId: string,
  current: Array<{ name: string, rules: PanelRoleRules }>,
  open: boolean,
  onOpenChange(open: boolean): void,
  onApplied(): void
}) {
  const templates = useQuery({ queryKey: ["templates"], queryFn: () => hub.templates(), enabled: open });
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [replace, setReplace] = useState(false);
  const template = templates.data?.find(t => t.id === templateId) ?? templates.data?.[0] ?? null;
  const diff = useMemo(() => {
    if(!template) return null;
    const existing = new Map(current.map(role => [role.name, JSON.stringify(role.rules)]));
    const names = Object.keys(template.roles);
    return {
      added: names.filter(name => !existing.has(name)),
      changed: names.filter(name => existing.has(name) && existing.get(name) !== JSON.stringify(template.roles[name])),
      removed: current.map(role => role.name).filter(name => !names.includes(name))
    };
  }, [template, current]);
  const apply = useMutation({
    mutationFn: () => hub.applyTemplate(siteId, template!.id, replace),
    onSuccess(result) {
      if(result.state === "applied") toast.success(result.skipped.length ? `Applied; skipped ${result.skipped.length}` : "Template applied");
      else toast.error(result.error ?? "The site couldn't be reached");
      onApplied();
      onOpenChange(false);
    },
    onError: (error: Error) => toast.error(error.message)
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Apply a template</DialogTitle>
          <DialogDescription>Writes the template's roles onto the site. Roles with the same name are overwritten.</DialogDescription>
        </DialogHeader>
        {!templates.data ? <Loading /> : templates.data.length === 0 ? <p className="text-sm text-muted-foreground">There are no templates yet.</p> : (
          <div className="grid gap-4">
            <Select items={templates.data.map(t => ({ value: t.id, label: t.name }))} value={template?.id ?? null} onValueChange={value => setTemplateId(value as string)}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{templates.data.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
            </Select>
            {diff && (
              <ul className="grid gap-1 text-sm">
                {diff.added.map(name => <li key={name}><span className="text-emerald-600">Adds</span> {name}</li>)}
                {diff.changed.map(name => <li key={name}><span className="text-amber-600">Overwrites</span> {name}</li>)}
                {diff.removed.map(name => <li key={name} className={cn(!replace && "text-muted-foreground")}>{replace ? <span className="text-destructive">Removes</span> : "Keeps"} {name}</li>)}
                {!diff.added.length && !diff.changed.length && (!replace || !diff.removed.length) && <li className="text-muted-foreground">No changes.</li>}
              </ul>
            )}
            {diff && diff.removed.length > 0 && (
              <label className="flex items-center gap-2 text-sm"><Checkbox checked={replace} onCheckedChange={on => setReplace(on)} /> Remove the site's roles that aren't in the template</label>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!template || apply.isPending} onClick={() => apply.mutate()}>{apply.isPending && <Spinner />} Apply</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
