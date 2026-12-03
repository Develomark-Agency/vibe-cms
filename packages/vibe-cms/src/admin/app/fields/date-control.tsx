import { CalendarIcon, XIcon } from "lucide-react";
import { useState } from "react";
import type { DateSchema } from "../../../schema/types.ts";
import { Button } from "../../components/ui/button.tsx";
import { Calendar } from "../../components/ui/calendar.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";
import { cn } from "../../lib/utils.ts";
import type { ControlProps } from "./builtin-control.tsx";
import { fieldId } from "./field-paths.ts";

export function DateControl({ schema, value, onChange, path, readOnly, optional, field }: ControlProps) {
  const s = schema as DateSchema;
  const [open, setOpen] = useState(false);
  const date = typeof value === "string" && value ? new Date(s.time ? value : `${value}T00:00:00`) : undefined;
  const valid = date && !Number.isNaN(date.getTime()) ? date : undefined;
  function set(next: Date | undefined, time?: string) {
    if(!next) return onChange(optional ? undefined : value);
    if(!s.time) {
      const y = next.getFullYear();
      const m = String(next.getMonth() + 1).padStart(2, "0");
      const d = String(next.getDate()).padStart(2, "0");
      return onChange(`${y}-${m}-${d}`);
    }
    const [hh, mm] = (time ?? (valid ? `${valid.getHours()}:${valid.getMinutes()}` : "09:00")).split(":").map(Number);
    const out = new Date(next);
    out.setHours(hh ?? 0, mm ?? 0, 0, 0);
    onChange(out.toISOString());
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button id={fieldId(path)} variant="outline" disabled={readOnly} aria-invalid={field.errors.length > 0} className={cn("w-56 justify-start font-normal", !valid && "text-muted-foreground")}>
              <CalendarIcon />
              {valid ? valid.toLocaleDateString(undefined, { dateStyle: "medium" }) : "Pick a date"}
            </Button>
          }
        />
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="single"
            selected={valid}
            defaultMonth={valid}
            captionLayout="dropdown"
            onSelect={next => {
              set(next);
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
      {s.time && (
        <Input
          type="time"
          className="w-32"
          disabled={readOnly || !valid}
          value={valid ? `${String(valid.getHours()).padStart(2, "0")}:${String(valid.getMinutes()).padStart(2, "0")}` : ""}
          onChange={e => valid && set(valid, e.target.value)}
        />
      )}
      {valid && optional && !readOnly ? (
        <Button variant="ghost" size="icon-sm" aria-label="Clear date" onClick={() => onChange(undefined)}><XIcon /></Button>
      ) : null}
    </div>
  );
}
