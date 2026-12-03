import { ChevronsUpDownIcon, LayoutGridIcon, PlusIcon, StarIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../../admin/components/ui/button.tsx";
import { CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, Command } from "../../admin/components/ui/command.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../admin/components/ui/popover.tsx";
import { cn } from "../../admin/lib/utils.ts";
import { go } from "../location.ts";
import { ProblemBadge } from "./ProblemBadge.tsx";
import { SiteMark } from "./SiteMark.tsx";
import { sortSites } from "./sortSites.ts";
import { useCloseOnFrameFocus } from "./useCloseOnFrameFocus.ts";
import type { LiveSite } from "./useLiveSites.ts";

export function SiteSwitcher({ sites, current, onAdd }: { sites: LiveSite[], current: LiveSite | null, onAdd?(): void }) {
  const [open, setOpen] = useState(false);
  useCloseOnFrameFocus(open, () => setOpen(false));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={
        <Button variant="ghost" size="sm" className="min-w-0 max-w-72 gap-2 px-1.5 font-medium">
          {current ? <SiteMark site={current} /> : <LayoutGridIcon />}
          <span className="truncate">{current?.name ?? "All sites"}</span>
          <ChevronsUpDownIcon className="text-muted-foreground" />
        </Button>
      } />
      <PopoverContent className="w-72 p-0" align="start">
        <Command>
          <CommandInput placeholder="Find a site…" />
          <CommandList>
            <CommandEmpty>No sites.</CommandEmpty>
            <CommandGroup>
              {sortSites(sites).map(site => (
                <CommandItem key={site.id} value={`${site.name} ${site.url}`} data-checked={current?.id === site.id} onSelect={() => {
                  setOpen(false);
                  go(`/s/${encodeURIComponent(site.id)}/`);
                }}>
                  <SiteMark site={site} className="size-5" />
                  <span className={cn("min-w-0 flex-1 truncate", site.problem && "text-muted-foreground")}>{site.name}</span>
                  <ProblemBadge site={site} />
                  {site.favorite && <StarIcon className="fill-amber-400 text-amber-400" />}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandGroup>
              <CommandItem onSelect={() => {
                setOpen(false);
                go("/");
              }}><LayoutGridIcon /> All sites</CommandItem>
              {onAdd && (
                <CommandItem onSelect={() => {
                  setOpen(false);
                  onAdd();
                }}><PlusIcon /> Add a site…</CommandItem>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
