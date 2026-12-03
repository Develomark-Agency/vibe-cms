import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArchiveIcon,
  BotIcon,
  LayoutGridIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  PlusIcon,
  StarIcon,
  SunIcon,
  UsersIcon
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "../../admin/components/ui/button.tsx";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, Command } from "../../admin/components/ui/command.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from "../../admin/components/ui/dropdown-menu.tsx";
import { Kbd } from "../../admin/components/ui/kbd.tsx";
import { Toaster } from "../../admin/components/ui/sonner.tsx";
import { Spinner } from "../../admin/components/ui/spinner.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../admin/components/ui/tooltip.tsx";
import { cn } from "../../admin/lib/utils.ts";
import { setTheme, useTheme, type Theme } from "../../admin/app/theme.ts";
import { Delayed } from "../../admin/app/delayed.tsx";
import { ConfirmHost } from "../../admin/app/confirm.tsx";
import { BackupDefaultsDialog, BackupsDialog } from "../backups.tsx";
import { go, listeners, useRoute } from "../location.ts";
import { AccessPage, PeoplePage, TemplatesPage } from "../access/index.ts";
import type { PanelBackend, PanelBranding, PanelSite, PanelUser } from "../backend.ts";
import { ReviewPage } from "../review.tsx";
import { AddSiteDialog } from "./AddSiteDialog.tsx";
import { AgentsDialog } from "./AgentsDialog.tsx";
import { PanelMark } from "./PanelMark.tsx";
import { ProblemBadge } from "./ProblemBadge.tsx";
import { SiteFrame } from "./SiteFrame.tsx";
import { SiteList } from "./SiteList.tsx";
import { SiteMark } from "./SiteMark.tsx";
import { SiteSwitcher } from "./SiteSwitcher.tsx";
import { sortSites } from "./sortSites.ts";
import { useCloseOnFrameFocus } from "./useCloseOnFrameFocus.ts";
import { useLiveSites } from "./useLiveSites.ts";

export function Shell({ backend, branding, user }: { backend: PanelBackend, branding: PanelBranding, user: PanelUser }) {
  const queryClient = useQueryClient();
  const { siteId, rest, page, accessId } = useRoute();
  const hub = backend.hub;
  const canAdd = !hub || (user.permissions?.includes("addSites") ?? false);
  const panelPages = hub ? [
    { key: null, label: "Sites", to: "/" },
    ...(backend.review ? [{ key: "review", label: "Review", to: "/review" }] : []),
    ...(user.role ? [{ key: "people", label: "People", to: "/people" }] : []),
    ...(user.permissions?.includes("templates") || user.role ? [{ key: "templates", label: "Templates", to: "/templates" }] : [])
  ] : [];
  const [addOpen, setAddOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [backupsFor, setBackupsFor] = useState<PanelSite | null>(null);
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [defaultsOpen, setDefaultsOpen] = useState(false);
  function openBackups(target: PanelSite) {
    setBackupsFor(target);
    setBackupsOpen(true);
  }
  useCloseOnFrameFocus(accountOpen, () => setAccountOpen(false));
  useCloseOnFrameFocus(paletteOpen, () => setPaletteOpen(false));
  const sites = useQuery({ queryKey: ["sites"], queryFn: () => backend.sites() });
  const live = useLiveSites(sites.data);
  const site = live?.find(s => s.id === siteId) ?? null;
  const [theme] = useTheme();

  const favorite = useMutation({
    mutationFn: ({ id, value }: { id: string, value: boolean }) => backend.setFavorite(id, value),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["sites"] })
  });

  // `?site=http://localhost:1337` adds and opens a site (used by `vibe-cms admin`).
  useEffect(() => {
    const url = new URLSearchParams(location.search).get("site");
    if(!url) return;
    backend.addSite(url).then(
      added => {
        void queryClient.invalidateQueries({ queryKey: ["sites"] });
        history.replaceState(null, "", `/s/${encodeURIComponent(added.id)}/`);
        listeners.forEach(l => l());
      },
      (error: Error) => toast.error(error.message)
    );
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(open => !open);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if(!site) document.title = `Sites · ${branding.name}`;
  }, [site, branding.name]);

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b bg-sidebar px-3">
        <button onClick={() => go("/")} className="flex items-center gap-2 rounded-[10px] py-1 pr-2 pl-1 text-sm font-semibold tracking-tight transition-[background-color,scale] duration-150 hover:bg-foreground/[0.05] active:scale-[0.97]">
          <PanelMark branding={branding} className="size-6 rounded-[7px] text-[11px]" />
          <span className="hidden sm:inline">{branding.name}</span>
        </button>
        <span className="text-muted-foreground/40">/</span>
        <SiteSwitcher sites={live ?? []} current={site} onAdd={canAdd ? () => setAddOpen(true) : undefined} />
        {site && hub && (
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Access" onClick={() => go(`/sites/${encodeURIComponent(site.id)}/access`)}><UsersIcon /></Button>} />
            <TooltipContent>People and roles</TooltipContent>
          </Tooltip>
        )}
        {!site && panelPages.length > 1 && (
          <nav className="ml-2 hidden items-center gap-1 sm:flex" aria-label="Panel">
            {panelPages.map(item => {
              const active = item.key === page && !accessId;
              return (
                <Button key={item.to} variant="ghost" size="sm" aria-current={active ? "page" : undefined} className={cn("text-muted-foreground", active && "bg-foreground/[0.06] text-foreground")} onClick={() => go(item.to)}>
                  {item.label}
                </Button>
              );
            })}
          </nav>
        )}
        {site && (
          <>
            <Tooltip>
              <TooltipTrigger render={
                <Button variant="ghost" size="icon-sm" aria-label={site.favorite ? "Remove from favorites" : "Add to favorites"}
                  onClick={() => favorite.mutate({ id: site.id, value: !site.favorite })}>
                  <StarIcon className={cn(site.favorite && "fill-amber-400 text-amber-400")} />
                </Button>
              } />
              <TooltipContent>{site.favorite ? "Favorite" : "Add to favorites"}</TooltipContent>
            </Tooltip>
            {backend.backups && (
              <Tooltip>
                <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Backups" onClick={() => openBackups(site)}><ArchiveIcon /></Button>} />
                <TooltipContent>Backups</TooltipContent>
              </Tooltip>
            )}
          </>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Button variant="outline" size="sm" className="hidden pr-1 text-muted-foreground sm:flex" onClick={() => setPaletteOpen(true)}>
            Jump to… <Kbd>⌘K</Kbd>
          </Button>
          {backend.mode === "local" && <span className="hidden rounded-full well px-2 py-0.5 text-xs text-muted-foreground sm:inline">Local</span>}
          <DropdownMenu open={accountOpen} onOpenChange={setAccountOpen}>
            <DropdownMenuTrigger render={
              <Button variant="ghost" size="icon-sm" aria-label="Account" className="rounded-full raised text-xs font-medium">
                {(user.name ?? user.email ?? "?").charAt(0).toUpperCase()}
              </Button>
            } />
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuGroup>
                <DropdownMenuLabel className="truncate">{user.email ?? user.name}</DropdownMenuLabel>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>{theme === "dark" ? <MoonIcon /> : theme === "light" ? <SunIcon /> : <MonitorIcon />} Theme</DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuRadioGroup value={theme} onValueChange={next => setTheme(next as Theme)}>
                    <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="system">System</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              {backend.agents && (
                <DropdownMenuItem onClick={() => setAgentsOpen(true)}><BotIcon /> AI agents</DropdownMenuItem>
              )}
              {backend.backups && (
                <DropdownMenuItem onClick={() => setDefaultsOpen(true)}><ArchiveIcon /> Backup schedule</DropdownMenuItem>
              )}
              {backend.signOut && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={async () => {
                    await backend.signOut!();
                    location.href = "/";
                  }}><LogOutIcon /> Sign out</DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <main className="relative min-h-0 flex-1">
        {hub && accessId ? (
          <div className="h-full overflow-y-auto"><AccessPage key={accessId} hub={hub} siteId={accessId} site={live?.find(s => s.id === accessId) ?? null} /></div>
        ) : hub && page === "people" ? (
          <div className="h-full overflow-y-auto"><PeoplePage hub={hub} user={user} /></div>
        ) : backend.review && page === "review" ? (
          <div className="h-full overflow-y-auto"><ReviewPage backend={backend} user={user} /></div>
        ) : hub && page === "templates" ? (
          <div className="h-full overflow-y-auto"><TemplatesPage hub={hub} user={user} /></div>
        ) : siteId === null ? (
          <SiteList backend={backend} sites={live} loading={sites.isLoading} canAdd={canAdd} member={!hub || Boolean(user.role)} onAdd={() => setAddOpen(true)} onBackups={backend.backups ? openBackups : undefined} />
        ) : site ? (
          <SiteFrame key={site.id} backend={backend} branding={branding} site={site} initialPath={rest} onShortcut={() => setPaletteOpen(true)} />
        ) : sites.isLoading ? (
          <Delayed><div className="flex h-full items-center justify-center"><Spinner /></div></Delayed>
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">This site isn't in the list.</div>
        )}
      </main>
      <AddSiteDialog backend={backend} open={addOpen} onOpenChange={setAddOpen} />
      {backend.agents && <AgentsDialog backend={backend} open={agentsOpen} onOpenChange={setAgentsOpen} />}
      {backend.backups && (
        <>
          <BackupsDialog backups={backend.backups} site={backupsFor} open={backupsOpen} onOpenChange={setBackupsOpen} />
          <BackupDefaultsDialog backups={backend.backups} open={defaultsOpen} onOpenChange={setDefaultsOpen} />
        </>
      )}
      <CommandDialog open={paletteOpen} onOpenChange={setPaletteOpen}>
        <Command>
          <CommandInput placeholder="Switch to a site…" />
          <CommandList>
            <CommandEmpty>No sites found.</CommandEmpty>
            <CommandGroup heading="Sites">
              {sortSites(live ?? []).map(s => (
                <CommandItem key={s.id} value={`${s.name} ${s.url}`} onSelect={() => {
                  setPaletteOpen(false);
                  go(`/s/${encodeURIComponent(s.id)}/`);
                }}>
                  <SiteMark site={s} className="size-5" />
                  <span className={cn("min-w-0 flex-1 truncate", s.problem && "text-muted-foreground")}>{s.name}</span>
                  <ProblemBadge site={s} />
                  {s.favorite && <StarIcon className="fill-amber-400 text-amber-400" />}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandGroup heading="Panel">
              <CommandItem onSelect={() => {
                setPaletteOpen(false);
                go("/");
              }}><LayoutGridIcon /> All sites</CommandItem>
              {canAdd && (
                <CommandItem onSelect={() => {
                  setPaletteOpen(false);
                  setAddOpen(true);
                }}><PlusIcon /> Add a site</CommandItem>
              )}
              {panelPages.filter(item => item.key).map(item => (
                <CommandItem key={item.to} onSelect={() => {
                  setPaletteOpen(false);
                  go(item.to);
                }}><UsersIcon /> {item.label}</CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </CommandDialog>
      <Toaster position="bottom-right" />
      <ConfirmHost />
    </div>
  );
}
