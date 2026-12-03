import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "../../admin/components/ui/button.tsx";
import { Checkbox } from "../../admin/components/ui/checkbox.tsx";
import { Input } from "../../admin/components/ui/input.tsx";
import type { HubPermission, PanelHub } from "../backend.ts";

const PERMISSION_LABELS: Record<HubPermission, { label: string, description: string }> = {
  members: { label: "People", description: "Invite people, change their hub roles (up to your own), remove them" },
  roles: { label: "Hub roles", description: "Create and change hub roles, up to your own permissions" },
  templates: { label: "Templates", description: "Create, edit and delete templates" },
  addSites: { label: "Add sites", description: "Add sites; whoever adds a site manages it" },
  removeSites: { label: "Remove sites", description: "Remove any site from the panel" }
};

/** `mine`: the permissions this person holds, or null for the owner and admins, who may grant any. */
export function HubRoles({ hub, roles, canManage, mine }: { hub: PanelHub, roles: Array<{ name: string, permissions: HubPermission[], builtIn: boolean }>, canManage: boolean, mine: HubPermission[] | null }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const save = useMutation({
    mutationFn: ({ role, permissions }: { role: string, permissions: HubPermission[] }) => hub.saveHubRole(role, permissions),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["members"] }),
    onError: (error: Error) => toast.error(error.message)
  });
  const remove = useMutation({
    mutationFn: (role: string) => hub.deleteHubRole(role),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["members"] }),
    onError: (error: Error) => toast.error(error.message)
  });
  const all = Object.keys(PERMISSION_LABELS) as HubPermission[];
  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-x-auto rounded-[16px] elevated">
        <table className="w-full min-w-[36rem] text-sm">
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th className="px-5 py-3 text-left font-normal">Role</th>
              {all.map(p => <th key={p} className="px-3 py-3 text-center font-normal" title={PERMISSION_LABELS[p].description}>{PERMISSION_LABELS[p].label}</th>)}
              <th className="w-12" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {roles.map(role => (
              <tr key={role.name}>
                <td className="px-5 py-3">
                  <span className="font-medium capitalize">{role.name}</span>
                  <p className="text-xs text-muted-foreground">
                    {role.name === "owner" ? "Everything; can't be removed by anyone else" : role.name === "admin" ? "Everything but the owner; sees every site" : role.name === "member" ? "Only the sites they're given" : "Custom"}
                  </p>
                </td>
                {all.map(p => (
                  <td key={p} className="px-3 py-3 text-center">
                    <Checkbox
                      aria-label={`${role.name}: ${PERMISSION_LABELS[p].label}`}
                      checked={role.permissions.includes(p)}
                      disabled={role.builtIn || !canManage || (mine !== null && (!mine.includes(p) || !role.permissions.every(x => mine.includes(x))))}
                      onCheckedChange={on => save.mutate({ role: role.name, permissions: on ? [...role.permissions, p] : role.permissions.filter(x => x !== p) })}
                    />
                  </td>
                ))}
                <td className="pr-3 text-right">
                  {!role.builtIn && canManage && (mine === null || role.permissions.every(x => mine.includes(x))) && (
                    <Button variant="ghost" size="icon-sm" aria-label={`Delete ${role.name}`} onClick={() => remove.mutate(role.name)}><XIcon /></Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canManage && (
        <form className="flex max-w-md gap-2" onSubmit={event => {
          event.preventDefault();
          save.mutate({ role: name.trim(), permissions: [] }, { onSuccess: () => setName("") });
        }}>
          <Input value={name} onChange={e => setName(e.target.value)} placeholder="Site manager" aria-label="New hub role" />
          <Button type="submit" variant="outline" disabled={!name.trim() || save.isPending}><PlusIcon /> Add role</Button>
        </form>
      )}
    </div>
  );
}
