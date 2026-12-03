import { useMemo, useState } from "react";
import type { AnySchema } from "../../../schema/types.ts";
import { fitsField, type VariableInfo } from "../../../variables/index.ts";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";
import { popoverBounds, useCloseOffscreen, useVariables, VariablePickerList } from "../variables/index.tsx";

/** The variables that can stand in for a field: same type, and for objects, the fields it needs. */
function useFittingVariables(schema: AnySchema): VariableInfo[] {
  const { list } = useVariables();
  return useMemo(() => list.filter(info => fitsField(schema, info.schema)), [list, schema]);
}

/** “Use variable…”: makes the field follow a variable of a matching type. */
export function BindButton({ schema, onBind }: { schema: AnySchema, onBind(key: string): void }) {
  const fitting = useFittingVariables(schema);
  const [open, setOpen] = useState(false);
  const trigger = useCloseOffscreen(open, () => setOpen(false));
  if(!fitting.length) return null;
  const keys = new Set(fitting.map(info => info.key));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger ref={trigger as React.RefObject<HTMLButtonElement>} render={
        <button type="button" className="text-xs text-muted-foreground opacity-0 transition-opacity group-hover/field:opacity-100 group-focus-within/field:opacity-100 hover:text-foreground focus-visible:opacity-100 data-popup-open:opacity-100">
          Use variable…
        </button>
      } />
      <PopoverContent className="max-h-(--available-height) min-h-0 w-80" align="end" {...popoverBounds(open)}>
        <p className="shrink-0 text-xs text-muted-foreground">The field follows the variable: change the variable and it changes here too.</p>
        <VariablePickerList filter={info => keys.has(info.key)} onPick={key => {
          onBind(key);
          setOpen(false);
        }} />
      </PopoverContent>
    </Popover>
  );
}
