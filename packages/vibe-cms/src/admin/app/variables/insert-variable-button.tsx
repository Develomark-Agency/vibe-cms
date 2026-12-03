import { AtSignIcon } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { Button } from "../../components/ui/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";
import { cn } from "../../lib/utils.ts";
import { FITTED, popoverBounds } from "./popup-bounds.ts";
import { useCloseOffscreen } from "./useCloseOffscreen.ts";
import { VariablePickerList } from "./variable-picker-list.tsx";

/** The toolbar's “@ Variable” button. */
export function InsertVariableButton({ onPick, className, size = "sm" }: { onPick(key: string): void, className?: string, size?: "sm" | "xs" }) {
  const [open, setOpen] = useState(false);
  const trigger = useCloseOffscreen(open, () => setOpen(false));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger ref={trigger as React.RefObject<HTMLButtonElement>} render={<Button type="button" variant="ghost" size={size} className={cn("gap-1 text-muted-foreground", className)} aria-label="Insert variable" title="Insert variable (@)"><AtSignIcon /> Variable</Button>} />
      <PopoverContent className={cn("w-80", FITTED)} align="start" {...popoverBounds(open)}>
        <VariablePickerList inline onPick={key => {
          onPick(key);
          setOpen(false);
        }} />
      </PopoverContent>
    </Popover>
  );
}
