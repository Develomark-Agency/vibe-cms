import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PRESETS } from "../../roles.ts";
import { Badge } from "../../admin/components/ui/badge.tsx";
import { Button } from "../../admin/components/ui/button.tsx";
import { Spinner } from "../../admin/components/ui/spinner.tsx";
import { cn } from "../../admin/lib/utils.ts";
import type { PanelHub, PanelRoleRules, PanelUser } from "../backend.ts";
import { Loading } from "./Loading.tsx";
import { PageHeader } from "./PageHeader.tsx";
import { TemplateEditor } from "./TemplateEditor.tsx";

export function TemplatesPage({ hub, user }: { hub: PanelHub, user: PanelUser }) {
  const queryClient = useQueryClient();
  const templates = useQuery({ queryKey: ["templates"], queryFn: () => hub.templates() });
  const [selected, setSelected] = useState<string | null>(null);
  const canEdit = user.permissions?.includes("templates") ?? false;
  const create = useMutation({
    mutationFn: () => hub.saveTemplate(null, {
      name: "New template",
      roles: Object.fromEntries(PRESETS.filter(p => p.name !== "translator").map(p => [p.name, p.rules as PanelRoleRules])),
      isDefault: !templates.data?.length
    }),
    async onSuccess(template) {
      await queryClient.invalidateQueries({ queryKey: ["templates"] });
      setSelected(template.id);
    },
    onError: (error: Error) => toast.error(error.message)
  });

  useEffect(() => {
    document.title = "Templates";
  }, []);

  if(!templates.data) return <Loading />;
  const list = templates.data;
  const current = list.find(t => t.id === selected) ?? list[0] ?? null;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-12 md:px-10">
      <PageHeader title="Templates" description="Sets of roles you can start a new site with.">
        {canEdit && <Button onClick={() => create.mutate()} disabled={create.isPending}>{create.isPending ? <Spinner /> : <PlusIcon />} New template</Button>}
      </PageHeader>
      {list.length === 0 ? (
        <div className="rounded-[16px] well p-8 text-center text-sm text-muted-foreground">
          No templates yet. New sites start with owners only, and roles are added from the site's editor.
        </div>
      ) : (
        <div className="grid gap-6 md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] md:items-start">
          <nav className="flex flex-col gap-1 rounded-[16px] elevated p-1.5" aria-label="Templates">
            {list.map(template => (
              <button key={template.id} type="button" onClick={() => setSelected(template.id)} aria-current={current?.id === template.id ? "true" : undefined}
                className={cn("flex items-center gap-3 rounded-[12px] px-3 py-2.5 text-left transition-colors hover:bg-accent/60", current?.id === template.id && "bg-accent")}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{template.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {Object.keys(template.roles).length} {Object.keys(template.roles).length === 1 ? "role" : "roles"} · used on {template.usedBy} {template.usedBy === 1 ? "site" : "sites"}
                  </p>
                </div>
                {template.isDefault && <Badge variant="secondary">Default</Badge>}
              </button>
            ))}
          </nav>
          {current && <TemplateEditor key={`${current.id}:${current.updatedAt}`} hub={hub} template={current} canEdit={canEdit} onDeleted={() => setSelected(null)} />}
        </div>
      )}
    </div>
  );
}
