import { PlusIcon } from "lucide-react";
import { useState } from "react";
import type { AnySchema } from "../../../schema/types.ts";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "../../components/ui/command.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";
import { navIcons } from "../icons.ts";
import { variantLabel } from "./union-control.tsx";

/**
 * A searchable menu of a union's variants with their icons and descriptions:
 * how editors pick a block. Radii nest: 4px of menu padding around 10px rows,
 * 4px of row padding around 6px icon tiles.
 */
export function VariantPicker({ variants, onPick, trigger }: { variants: readonly AnySchema[], onPick(index: number): void, trigger: React.ReactElement }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverContent align="start" className="w-[22rem] p-0">
        <Command>
          {variants.length > 6 && <CommandInput placeholder="Find a block…" />}
          <CommandList className="max-h-80">
            <CommandEmpty>Nothing matches.</CommandEmpty>
            {variants.map((variant, i) => {
              const Icon = variant.icon ? navIcons[variant.icon] : PlusIcon;
              return (
                <CommandItem
                  key={i}
                  value={`${variantLabel(variant, i)} ${variant.description ?? ""}`}
                  onSelect={() => {
                    setOpen(false);
                    onPick(i);
                  }}
                  className="gap-3 p-1 pr-2"
                >
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-[6px] raised"><Icon className="size-4" /></span>
                  <span className="min-w-0">
                    <span className="block font-medium">{variantLabel(variant, i)}</span>
                    {variant.description && <span className="line-clamp-2 block text-xs text-muted-foreground">{variant.description}</span>}
                  </span>
                </CommandItem>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
