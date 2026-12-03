import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip.tsx";
import { cn } from "../../lib/utils.ts";
import type { Size } from "./geometry.ts";

const ZOOMS = [0.5, 0.75, 1];
/** The slider's range; the field takes a little more either way. */
const ZOOM_SLIDER = { min: 0.25, max: 2 };
const ZOOM_FIELD = { min: 0.1, max: 4 };

function percent(scale: number): string {
  return `${Math.round(scale * 100)}%`;
}

/**
 * The zoom: the page's size, a slider and a field for any zoom, and the usual ones. A popover, not
 * a menu, since a menu takes typing (type-to-select) and arrow keys for itself.
 */
export function ZoomControl({ scale, zoom, fixed, page, onChange }: {
  scale: number,
  zoom: number | "fit",
  fixed: boolean,
  page: Size,
  onChange(zoom: number | "fit"): void
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const label = percent(scale);
  // The field shows the zoom in effect (a set zoom the screen can't fit is less) until it's typed in.
  useEffect(() => setText(String(Math.round(scale * 100))), [scale, open]);

  function commit() {
    const value = Number(text.replace("%", "").trim()) / 100;
    if(Number.isFinite(value) && value >= ZOOM_FIELD.min && value <= ZOOM_FIELD.max) onChange(value);
    else setText(String(Math.round(scale * 100)));
  }

  const chip = "h-6 flex-1 rounded-[7px] text-xs text-muted-foreground transition-colors hover:text-foreground";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger render={
          <PopoverTrigger render={
            <Button variant="ghost" size="xs" className="px-1.5 font-mono text-[11px] tabular-nums text-muted-foreground" aria-label={`Zoom: ${label}`}>{label}</Button>
          } />
        } />
        <TooltipContent>{page.width} × {page.height} at {label}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-60 gap-3 p-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium">Zoom</span>
          <span className="font-mono text-[11px] text-muted-foreground">{page.width} × {page.height}</span>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="range"
            aria-label="Zoom"
            min={ZOOM_SLIDER.min * 100}
            max={ZOOM_SLIDER.max * 100}
            step={1}
            value={Math.min(Math.max(Math.round(scale * 100), ZOOM_SLIDER.min * 100), ZOOM_SLIDER.max * 100)}
            onChange={event => onChange(Number(event.target.value) / 100)}
            className="h-1.5 min-w-0 flex-1 cursor-pointer accent-primary"
          />
          <form
            className="relative"
            onSubmit={event => {
              event.preventDefault();
              commit();
            }}
          >
            <Input
              aria-label="Zoom percent"
              inputMode="numeric"
              value={text}
              onChange={event => setText(event.target.value)}
              onBlur={commit}
              className="h-7 w-16 pr-5 pl-2 text-right font-mono text-xs tabular-nums"
            />
            <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-xs text-muted-foreground">%</span>
          </form>
        </div>
        <div className="flex gap-0.5 rounded-[9px] well p-0.5">
          {fixed && (
            <button type="button" aria-pressed={zoom === "fit"} onClick={() => onChange("fit")} className={cn(chip, zoom === "fit" && "raised text-foreground")}>Fit</button>
          )}
          {ZOOMS.map(value => (
            <button key={value} type="button" aria-pressed={zoom === value} onClick={() => onChange(value)} className={cn(chip, zoom === value && "raised text-foreground")}>
              {percent(value)}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
