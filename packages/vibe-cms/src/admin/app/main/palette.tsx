import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Fuse from "fuse.js";
import { ActivityIcon, AppWindowIcon, FileTextIcon, HomeIcon, ImageIcon, PlusIcon, SignpostIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Command, CommandDialog, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "../../components/ui/command.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { collectionLabel, collectionSettings, useAdmin } from "../context.tsx";
import { Marked, markTitle } from "../marked.tsx";
import { useDebounced } from "../pages.tsx";
import { showPreview } from "../preview.ts";
import { navigate } from "../router.tsx";
import { allowed } from "./access.tsx";
import { Icon } from "./icon.tsx";

interface PaletteCommand {
  id: string,
  group: "Go to" | "Site" | "Create" | "Commands",
  label: string,
  icon?: ReactNode,
  run(): void
}

export function Palette({ open, onOpenChange }: { open: boolean, onOpenChange(open: boolean): void }) {
  const { config, session, plugins, cms, locale } = useAdmin();
  const [search, setSearch] = useState("");
  const types = Object.keys(config.schemas).filter(t => session.permissions.types[t]?.read);
  const query = search.trim();
  const debounced = useDebounced(query, 120);
  // Ranked on the server (SQLite FTS5); the previous results stay up while the next ones load.
  const found = useQuery({
    queryKey: ["palette", locale, debounced],
    enabled: open && debounced.length > 0,
    queryFn: () => cms.actions.documents.search({ query: debounced, locale, limit: 12 }),
    placeholderData: keepPreviousData,
    staleTime: 10_000
  });
  useEffect(() => {
    if(!open) setSearch("");
  }, [open]);
  function go(to: string) {
    onOpenChange(false);
    navigate(to);
  }
  const commands: PaletteCommand[] = [
    { id: "dashboard", group: "Go to", label: "Dashboard", icon: <HomeIcon />, run: () => go("/") },
    ...types.map((type): PaletteCommand => ({ id: `go-${type}`, group: "Go to", label: collectionLabel(config, type), icon: <Icon name={collectionSettings(config, type).icon} />, run: () => go(`/content/${type}`) })),
    ...(session.permissions.media.read ? [{ id: "media", group: "Go to", label: "Media", icon: <ImageIcon />, run: () => go("/media") } satisfies PaletteCommand] : []),
    ...(session.permissions.redirects === true ? [{ id: "redirects", group: "Go to", label: "Redirects", icon: <SignpostIcon />, run: () => go("/redirects") } satisfies PaletteCommand] : []),
    { id: "activity", group: "Go to", label: "Activity", icon: <ActivityIcon />, run: () => go("/activity") },
    ...(session.permissions.media.delete || types.some(t => session.permissions.types[t]?.delete) ? [{ id: "trash", group: "Go to", label: "Trash", icon: <Trash2Icon />, run: () => go("/trash") } satisfies PaletteCommand] : []),
    { id: "preview", group: "Site", label: "Preview drafts", icon: <AppWindowIcon />, run: () => {
      onOpenChange(false);
      void showPreview(cms);
    } },
    ...types.filter(t => session.permissions.types[t]?.write && !collectionSettings(config, t).singleton).map((type): PaletteCommand => ({
      id: `new-${type}`, group: "Create", label: `New ${collectionLabel(config, type, false).toLowerCase()}`, icon: <PlusIcon />, run: () => go(`/content/${type}/new`)
    })),
    ...plugins.commands.filter(command => allowed(cms, command.permit)).map((command): PaletteCommand => ({ id: `command-${command.id}`, group: "Commands", label: command.label, run: async () => {
      onOpenChange(false);
      try {
        await command.run();
      } catch (error) {
        cms.toast((error as Error).message, { type: "error" });
      }
    } }))
  ];
  const matchedCommands = query ? new Fuse(commands, { keys: ["label"], threshold: 0.3, ignoreLocation: true }).search(query).map(r => r.item) : commands;
  const documents = query ? found.data?.results ?? [] : [];
  const searching = query.length > 0 && (query !== debounced || found.isFetching);
  const groups = query
    ? [matchedCommands.filter(c => c.group === "Go to"), "documents", matchedCommands.filter(c => c.group !== "Go to")] as const
    : (["Go to", "Site", "Create", "Commands"] as const).map(group => commands.filter(c => c.group === group));
  const nothing = query && !searching && !documents.length && !matchedCommands.length;
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      {/* shadcn's CommandDialog doesn't provide the cmdk context itself. Ranking is ours, so cmdk only keeps the order. */}
      <Command shouldFilter={false}>
        <CommandInput placeholder="Search documents or jump to…" value={search} onValueChange={setSearch} />
        <CommandList>
          {nothing && <div className="py-6 text-center text-sm text-muted-foreground">{found.isError ? "Search isn’t available right now." : `No results for “${query}”.`}</div>}
          {groups.map((group, i) => {
            if(group === "documents") {
              return (documents.length > 0 || searching) && (
                <CommandGroup key="documents" heading={<span className="flex items-center gap-2">Documents {searching && <Spinner className="size-3" />}</span>}>
                  {documents.map(doc => (
                    <CommandItem key={`${doc.type}/${doc.id}`} value={`doc-${doc.type}-${doc.id}`} onSelect={() => go(`/content/${doc.type}/${doc.id}`)}>
                      <FileTextIcon className={doc.excerpt ? "mt-0.5 self-start" : undefined} />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate"><Marked text={doc.title ? markTitle(doc.title, debounced) : "Untitled"} /></span>
                        {doc.excerpt && <span className="truncate text-xs text-muted-foreground"><Marked text={doc.excerpt} /></span>}
                      </span>
                      <CommandShortcut className={doc.excerpt ? "self-start" : undefined}>{collectionLabel(config, doc.type, false)}</CommandShortcut>
                    </CommandItem>
                  ))}
                </CommandGroup>
              );
            }
            return group.length > 0 && (
              <CommandGroup key={i} heading={query && group[0]!.group !== "Go to" ? "Actions" : group[0]!.group}>
                {group.map(command => (
                  <CommandItem key={command.id} value={command.id} onSelect={command.run}>{command.icon} {command.label}</CommandItem>
                ))}
              </CommandGroup>
            );
          })}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
