import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontalIcon, UserPlusIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "../../admin/components/ui/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../admin/components/ui/dropdown-menu.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../admin/components/ui/select.tsx";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../admin/components/ui/tabs.tsx";
import { Person } from "../../admin/app/site-people.tsx";
import { askConfirm } from "../../admin/app/confirm.tsx";
import type { HubPermission, PanelHub, PanelUser } from "../backend.ts";
import { HubRoles } from "./HubRoles.tsx";
import { InviteDialog } from "./InviteDialog.tsx";
import { Loading } from "./Loading.tsx";
import { PageHeader } from "./PageHeader.tsx";
import { relative } from "./relative.ts";
import { RoleBadge } from "./RoleBadge.tsx";

export function PeoplePage({ hub, user }: { hub: PanelHub, user: PanelUser }) {
  const queryClient = useQueryClient();
  const data = useQuery({ queryKey: ["members"], queryFn: () => hub.members() });
  const [inviteOpen, setInviteOpen] = useState(false);
  const canManage = user.permissions?.includes("members") ?? false;
  const canEditRoles = user.permissions?.includes("roles") ?? false;
  /** Hub roles this person may hand out: any for the owner and admins, else those within their own permissions. */
  const mine = user.permissions ?? [];
  function within(role: { name: string, permissions: HubPermission[] }) {
    return user.admin || (role.name !== "owner" && role.name !== "admin" && role.permissions.every(p => mine.includes(p)));
  }
  function refresh() {
    return queryClient.invalidateQueries({ queryKey: ["members"] });
  }
  const setRole = useMutation({
    mutationFn: ({ id, role }: { id: string, role: string }) => hub.setMemberRole(id, role),
    onSuccess: refresh,
    onError: (error: Error) => toast.error(error.message)
  });
  const remove = useMutation({
    mutationFn: (id: string) => hub.removeMember(id),
    onSuccess: refresh,
    onError: (error: Error) => toast.error(error.message)
  });

  useEffect(() => {
    document.title = "People";
  }, []);

  if(data.isError) return <p className="p-12 text-center text-sm text-muted-foreground">{(data.error as Error).message}</p>;
  if(!data.data) return <Loading />;
  const { members, roles, sites, me } = data.data;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-12 md:px-10">
      <PageHeader title="People" description="Who can sign in to the panel, and what they can do here.">
        {canManage && <Button onClick={() => setInviteOpen(true)}><UserPlusIcon /> Invite person</Button>}
      </PageHeader>
      <Tabs defaultValue="members">
        <TabsList variant="line">
          <TabsTrigger value="members">Members</TabsTrigger>
          <TabsTrigger value="roles">Hub roles</TabsTrigger>
        </TabsList>
        <TabsContent value="members" className="pt-4">
          <div className="overflow-hidden rounded-[16px] elevated">
            <div className="hidden grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.2fr)_3rem] gap-4 border-b px-5 py-3 text-xs text-muted-foreground sm:grid">
              <span>Person</span><span>Hub role</span><span>Sites</span><span />
            </div>
            <ul className="divide-y">
              {members.map(member => {
                const self = member.sub === me.sub;
                const current = roles.find(r => r.name === member.role);
                const editable = canManage && !self && member.role !== "owner" && (!current || within(current));
                const choices = roles.filter(r => r.name !== "owner" && (within(r) || r.name === member.role));
                const siteSummary = member.role === "owner" || member.role === "admin"
                  ? `All ${sites} ${sites === 1 ? "site" : "sites"}`
                  : [member.managedSites ? `Manages ${member.managedSites}` : null, member.assignedSites.length ? (member.assignedSites.length > 2 ? `Role on ${member.assignedSites.length}` : member.assignedSites.join(", ")) : null].filter(Boolean).join(" · ") || "No sites";
                return (
                  <li key={member.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-5 py-3 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.2fr)_3rem]">
                    <Person name={member.name} email={member.email} invited={member.invited} detail={member.invited ? `Invited ${relative(member.addedAt)}` : undefined} />
                    <div className="sm:order-none">
                      {editable ? (
                        <Select items={choices.map(r => ({ value: r.name, label: r.name }))} value={member.role} onValueChange={role => role && setRole.mutate({ id: member.id, role })}>
                          <SelectTrigger size="sm" className="w-40 capitalize"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {choices.map(r => <SelectItem key={r.name} value={r.name} className="capitalize">{r.name}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      ) : <RoleBadge role={member.role} />}
                    </div>
                    <span className="col-span-2 truncate text-sm text-muted-foreground sm:col-span-1">{siteSummary}</span>
                    <div className="hidden justify-end sm:flex">
                      {self ? <span className="text-sm text-muted-foreground">You</span> : editable && (
                        <DropdownMenu>
                          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${member.email ?? member.name}`}><MoreHorizontalIcon /></Button>} />
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem variant="destructive" onClick={async () => {
                              if(await askConfirm({ title: `Remove ${member.email ?? member.name} from the panel?`, description: "They lose every site role the panel gave them, and are signed out of the panel. Sites stop letting them in within about 10 minutes.", action: "Remove", destructive: true })) remove.mutate(member.id);
                            }}>Remove from panel</DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">People who aren't listed can still sign in if your identity provider allows them; they only see sites they've been given a role on.</p>
        </TabsContent>
        <TabsContent value="roles" className="pt-4">
          <HubRoles hub={hub} roles={roles} canManage={canEditRoles} mine={user.admin ? null : mine} />
        </TabsContent>
      </Tabs>
      <InviteDialog hub={hub} roles={roles.filter(r => r.name !== "owner" && within(r)).map(r => r.name)} open={inviteOpen} onOpenChange={setInviteOpen} onDone={refresh} />
    </div>
  );
}
