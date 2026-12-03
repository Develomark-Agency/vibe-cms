import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightIcon, PlusIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { describeRules } from "../../roles.ts";
import { Badge } from "../../admin/components/ui/badge.tsx";
import { Button } from "../../admin/components/ui/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../admin/components/ui/dropdown-menu.tsx";
import { Person, SitePeople } from "../../admin/app/site-people.tsx";
import { cn } from "../../admin/lib/utils.ts";
import type { PanelHub, PanelSite } from "../backend.ts";
import { go } from "../location.ts";
import { ApplyTemplateDialog } from "./ApplyTemplateDialog.tsx";
import { Loading } from "./Loading.tsx";

export function AccessPage({ hub, siteId, site }: { hub: PanelHub, siteId: string, site: PanelSite | null }) {
  const queryClient = useQueryClient();
  const access = useQuery({ queryKey: ["access", siteId], queryFn: () => hub.siteAccess(siteId) });
  const members = useQuery({ queryKey: ["members"], queryFn: () => hub.members(), enabled: access.data?.me.admin === true, retry: false });
  const [applying, setApplying] = useState(false);
  function refresh() {
    return queryClient.invalidateQueries({ queryKey: ["access", siteId] });
  }
  const assign = useMutation({
    mutationFn: ({ who, roles }: { who: { email?: string, sub?: string }, roles: string[] }) => hub.assign(siteId, who, roles),
    onSuccess: refresh,
    onError: (error: Error) => toast.error(error.message)
  });
  const unassign = useMutation({
    mutationFn: (principal: string) => hub.unassign(siteId, principal),
    onSuccess: refresh,
    onError: (error: Error) => toast.error(error.message)
  });
  const owners = useMutation({
    mutationFn: ({ sub, add }: { sub: string, add: boolean }) => (add ? hub.addOwner(siteId, sub) : hub.removeOwner(siteId, sub)),
    onSuccess: refresh,
    onError: (error: Error) => toast.error(error.message)
  });

  useEffect(() => {
    document.title = `Access · ${site?.name ?? "Site"}`;
  }, [site?.name]);

  if(access.isError) return <p className="p-12 text-center text-sm text-muted-foreground">{(access.error as Error).message}</p>;
  if(!access.data) return <Loading />;
  const data = access.data;
  const roleNames = data.roles?.map(r => r.name) ?? [];
  const candidates = (members.data?.members ?? []).filter(m => m.sub && m.role !== "owner" && m.role !== "admin" && !data.owners.some(o => o.sub === m.sub));

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-12 md:px-10">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <button type="button" onClick={() => go("/")} className="text-sm text-muted-foreground hover:text-foreground">Sites</button>
          <span className="text-sm text-muted-foreground"> / {data.site.name}</span>
          <h1 className="text-3xl font-medium tracking-[-0.03em]">{data.site.name}</h1>
          <p className="text-sm text-muted-foreground">{new URL(data.site.url).host}</p>
        </div>
        <Button variant="outline" onClick={() => go(`/s/${encodeURIComponent(siteId)}/`)}>Open editor</Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="flex flex-col gap-6">
          <section className="rounded-[16px] elevated">
            <div className="flex items-center justify-between gap-3 border-b px-5 py-4">
              <h2 className="font-medium">Site owners</h2>
              <p className="text-sm text-muted-foreground">Can edit this site's roles and people</p>
            </div>
            <ul className="divide-y">
              {data.owners.map(owner => (
                <li key={owner.sub} className="flex items-center justify-between gap-3 px-5 py-3">
                  <Person name={owner.name} email={owner.email} detail={owner.kind === "owner" ? "Panel owner" : owner.kind === "admin" ? "Panel admin" : owner.adder ? `Added the site${owner.grantedAt ? ` · ${new Date(owner.grantedAt).toLocaleDateString()}` : ""}` : "Site owner"} />
                  {owner.kind === "grant"
                    ? data.me.admin
                      ? <Button variant="ghost" size="sm" onClick={() => owners.mutate({ sub: owner.sub, add: false })}>Remove</Button>
                      : <Badge variant="secondary">Owner</Badge>
                    : <Badge>Always</Badge>}
                </li>
              ))}
            </ul>
            {data.me.admin && candidates.length > 0 && (
              <div className="border-t px-5 py-3">
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button variant="outline" size="sm"><PlusIcon /> Add site owner</Button>} />
                  <DropdownMenuContent align="start" className="w-64">
                    {candidates.map(m => <DropdownMenuItem key={m.id} onClick={() => owners.mutate({ sub: m.sub!, add: true })}>{m.name ?? m.email}</DropdownMenuItem>)}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
          </section>

          <SitePeople
            data={{ people: data.people, roles: roleNames, canAssign: data.canAssign, assignable: data.assignable }}
            pending={assign.isPending || unassign.isPending}
            onAssign={(who, roles) => assign.mutateAsync({ who, roles })}
            onUnassign={principal => unassign.mutateAsync(principal)}
          />
        </div>

        <aside className="flex flex-col gap-4">
          <section className="flex flex-col gap-2 rounded-[16px] elevated p-5">
            <h2 className="font-medium">Roles</h2>
            <p className="text-sm text-muted-foreground">Defined on the site, so changes apply the moment they're saved. The pickers list the site's own roles.</p>
            {data.rolesError && <p className="text-sm text-destructive">{data.rolesError}</p>}
            {data.roles && (
              <ul className="flex flex-col gap-1 py-1">
                {data.roles.map(role => (
                  <li key={role.name} className="flex items-center gap-2 text-sm">
                    <span className="font-medium">{role.name}</span>
                    <span className="truncate text-xs text-muted-foreground">{describeRules(role.rules)}</span>
                    {role.stale.length > 0 && <TriangleAlertIcon className="size-3.5 shrink-0 text-amber-600" aria-label="Has rules for missing types" />}
                  </li>
                ))}
              </ul>
            )}
            {data.canManage && (
              <button type="button" className="flex items-center gap-1 self-start text-sm font-medium text-primary hover:underline" onClick={() => go(`/s/${encodeURIComponent(siteId)}/roles`)}>
                Edit roles in the site editor <ArrowRightIcon className="size-3.5" />
              </button>
            )}
          </section>

          <section className="flex flex-col gap-2 rounded-[16px] elevated p-5">
            <h2 className="font-medium">Starting template</h2>
            {data.template ? (
              <>
                <p className="text-sm text-muted-foreground">{data.template.name ?? "A deleted template"}</p>
                <p className="flex items-center gap-2 text-sm">
                  <span className={cn("size-2 rounded-full", data.template.state === "applied" ? "bg-emerald-500" : data.template.state === "pending" ? "bg-amber-500" : "bg-destructive")} />
                  {data.template.state === "applied" ? "Applied" : data.template.state === "pending" ? `Waiting for the site (try ${data.template.attempts})` : "Failed"}
                </p>
                {data.template.error && data.template.state !== "applied" && <p className="text-xs text-muted-foreground">{data.template.error}</p>}
                {data.template.skipped.length > 0 && (
                  <div className="rounded-[10px] bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
                    {data.template.skipped.length} {data.template.skipped.length === 1 ? "rule" : "rules"} skipped: {data.template.skipped.join("; ")}
                  </div>
                )}
              </>
            ) : <p className="text-sm text-muted-foreground">None: the site started with owners only.</p>}
            {data.canManage && <button type="button" className="self-start text-sm font-medium text-primary hover:underline" onClick={() => setApplying(true)}>{data.template ? "Re-apply a template…" : "Apply a template…"}</button>}
          </section>
        </aside>
      </div>

      {data.canManage && <ApplyTemplateDialog hub={hub} siteId={siteId} current={data.roles ?? []} open={applying} onOpenChange={setApplying} onApplied={refresh} />}
    </div>
  );
}
