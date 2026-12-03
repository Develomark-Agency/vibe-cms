import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDownIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { PRESETS, describeRules } from "../../roles.ts";
import { Button } from "../../admin/components/ui/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../admin/components/ui/dropdown-menu.tsx";
import { Input } from "../../admin/components/ui/input.tsx";
import { Spinner } from "../../admin/components/ui/spinner.tsx";
import { askConfirm } from "../../admin/app/confirm.tsx";
import { editableRules, RoleRulesEditor } from "../../admin/app/role-rules.tsx";
import type { PanelHub, PanelRoleRules, RoleTemplate } from "../backend.ts";
import { relative } from "./relative.ts";
import { RuleChips } from "./RuleChips.tsx";

export function TemplateEditor({ hub, template, canEdit, onDeleted }: { hub: PanelHub, template: RoleTemplate, canEdit: boolean, onDeleted(): void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(template.name);
  const [roles, setRoles] = useState<Record<string, PanelRoleRules>>(template.roles);
  const [editing, setEditing] = useState<string | null>(null);
  const [newRole, setNewRole] = useState("");
  const dirty = name !== template.name || JSON.stringify(roles) !== JSON.stringify(template.roles);
  function refresh() {
    return queryClient.invalidateQueries({ queryKey: ["templates"] });
  }
  const save = useMutation({
    mutationFn: (input: { name?: string, roles?: Record<string, PanelRoleRules>, isDefault?: boolean }) => hub.saveTemplate(template.id, input),
    onSuccess: async () => {
      await refresh();
      toast.success("Template saved");
    },
    onError: (error: Error) => toast.error(error.message)
  });
  const remove = useMutation({
    mutationFn: () => hub.deleteTemplate(template.id),
    onSuccess: async () => {
      await refresh();
      onDeleted();
    },
    onError: (error: Error) => toast.error(error.message)
  });

  return (
    <section className="flex flex-col rounded-[16px] elevated">
      <div className="flex items-center justify-between gap-3 border-b px-5 py-4">
        {canEdit
          ? <Input value={name} onChange={e => setName(e.target.value)} aria-label="Template name" className="max-w-sm text-base font-medium" />
          : <h2 className="text-lg font-medium">{template.name}</h2>}
        <p className="shrink-0 text-sm text-muted-foreground">Edited {relative(template.updatedAt)}</p>
      </div>
      <p className="mx-5 mt-4 rounded-[10px] well px-3 py-2.5 text-sm text-muted-foreground">
        Templates are copied onto a site when it's added. Editing one later doesn't change sites that already use it.
      </p>
      <ul className="mt-2 divide-y">
        {Object.entries(roles).map(([role, rules]) => (
          <li key={role} className="px-5 py-4">
            <div className="flex items-start gap-4">
              <p className="w-36 shrink-0 font-medium">{role}</p>
              <div className="min-w-0 flex-1">
                <p className="text-sm text-muted-foreground">{describeRules(rules)}</p>
                <RuleChips rules={rules} />
              </div>
              {canEdit && (
                <div className="flex shrink-0 gap-1">
                  <Button variant="ghost" size="sm" onClick={() => setEditing(editing === role ? null : role)}>{editing === role ? "Done" : "Edit"}</Button>
                  <Button variant="ghost" size="icon-sm" aria-label={`Remove ${role}`} onClick={() => setRoles(({ [role]: _gone, ...rest }) => rest)}><XIcon /></Button>
                </div>
              )}
            </div>
            {editing === role && (
              <div className="mt-4 overflow-hidden rounded-[12px] border">
                <RoleRulesEditor rules={editableRules(rules)} onChange={next => setRoles(previous => ({ ...previous, [role]: next }))} types={null} locales={null} />
              </div>
            )}
          </li>
        ))}
        {Object.keys(roles).length === 0 && <li className="px-5 py-4 text-sm text-muted-foreground">No roles: sites start with owners only.</li>}
      </ul>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2 border-t px-5 py-3">
          <Input value={newRole} onChange={e => setNewRole(e.target.value)} placeholder="client-editor" aria-label="New role name" className="w-48" />
          <Button variant="outline" size="sm" disabled={!/^[a-z][a-z0-9_-]{0,39}$/i.test(newRole.trim()) || newRole.trim() === "owner" || newRole.trim() in roles} onClick={() => {
            setRoles(previous => ({ ...previous, [newRole.trim()]: {} }));
            setEditing(newRole.trim());
            setNewRole("");
          }}><PlusIcon /> Add role</Button>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="sm">From preset <ChevronDownIcon /></Button>} />
            <DropdownMenuContent>
              {PRESETS.map(preset => (
                <DropdownMenuItem key={preset.name} onClick={() => setRoles(previous => ({ ...previous, [preset.name in previous ? `${preset.name}-2` : preset.name]: preset.rules as PanelRoleRules }))}>
                  <div className="flex flex-col"><span>{preset.label}</span><span className="text-xs text-muted-foreground">{preset.description}</span></div>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      <div className="flex flex-col gap-3 border-t px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">Types a site doesn't have are skipped and reported when applied.</p>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {!template.isDefault && <Button variant="outline" disabled={save.isPending} onClick={() => save.mutate({ isDefault: true })}>Make default</Button>}
            <Button variant="outline" disabled={remove.isPending} onClick={async () => {
              if(await askConfirm({ title: `Delete ${template.name}?`, description: "Sites that started from it keep their roles.", action: "Delete", destructive: true })) remove.mutate();
            }}>Delete</Button>
            <Button disabled={!dirty || save.isPending} onClick={() => save.mutate({ name, roles })}>{save.isPending && <Spinner />} Save template</Button>
          </div>
        )}
      </div>
    </section>
  );
}
