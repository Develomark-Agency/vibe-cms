import { useQuery } from "@tanstack/react-query";
import { ChevronsUpDownIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button.tsx";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "../../components/ui/command.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { cn } from "../../lib/utils.ts";
import { collectionLabel, documentTitle, useAdmin } from "../context.tsx";
import { Delayed } from "../delayed.tsx";
import { StatusDot } from "../status.tsx";

function useDocumentTitle(type: string | undefined, id: string | undefined) {
  const { cms, config, locale } = useAdmin();
  return useQuery({
    queryKey: ["document", type, id, locale],
    enabled: Boolean(type && id),
    queryFn: () => cms.actions.documents.get({ type: type!, id: id!, locale }),
    select: doc => ({ title: documentTitle(config, type!, doc.draft ?? doc.fallback), status: doc.status }),
    retry: false
  });
}

export function DocumentPicker({ id, type, selected, onSelect, readOnly, invalid, source, hidden }: {
  id: string,
  type: string,
  selected: { type: string, id: string } | null,
  onSelect(id: string): void,
  readOnly: boolean,
  invalid: boolean,
  /** The field picked for: the server offers what its `where` allows, and says where `exclusive` items are. */
  source: { type: string, id: string | null, field: string, target?: string },
  /** Documents to leave out: ones a `unique` list already has. */
  hidden(id: string): boolean
}) {
  const { cms, config, locale } = useAdmin();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const title = useDocumentTitle(selected?.type, selected?.id);
  const choices = useQuery({
    queryKey: ["choices", source.type, source.field, source.id, type, locale, search],
    enabled: open,
    queryFn: () => cms.actions.documents.choices({
      type: source.type,
      field: source.field,
      ...(source.id ? { id: source.id } : {}),
      ...(source.target ? { target: source.target } : {}),
      locale,
      search,
      limit: 40
    })
  });
  const shown = choices.data?.results.filter(doc => doc.id === selected?.id || !hidden(doc.id)).slice(0, 20);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button id={id} variant="outline" disabled={readOnly} aria-invalid={invalid} className="w-72 justify-between font-normal">
            <span className={cn("truncate", !selected && "text-muted-foreground")}>
              {!selected ? `Choose ${collectionLabel(config, type, false).toLowerCase()}…`
                : title.isError ? <span className="text-destructive">Missing document</span>
                  : title.data?.title ?? "Loading…"}
            </span>
            <ChevronsUpDownIcon className="opacity-50" />
          </Button>
        }
      />
      <PopoverContent className="w-80 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder={`Search ${collectionLabel(config, type).toLowerCase()}…`} value={search} onValueChange={setSearch} />
          <CommandList>
            {choices.isLoading ? <Delayed><div className="flex justify-center p-4"><Spinner /></div></Delayed> : <CommandEmpty>Nothing found.</CommandEmpty>}
            <CommandGroup>
              {shown?.map(doc => (
                <CommandItem
                  key={doc.id}
                  value={doc.id}
                  data-checked={selected?.id === doc.id}
                  onSelect={() => {
                    onSelect(doc.id);
                    setOpen(false);
                  }}
                >
                  <StatusDot status={doc.status} />
                  <span className="min-w-0 flex-1 truncate">{doc.title}</span>
                  {doc.owner && <span className="max-w-32 shrink-0 truncate text-xs text-muted-foreground">in {doc.owner.title}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
