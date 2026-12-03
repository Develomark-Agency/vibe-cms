import { CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, ScalingIcon, SmartphoneIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button.tsx";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "../../components/ui/command.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";
import { cn } from "../../lib/utils.ts";
import { DEVICES, matchesDevice, type Device } from "../devices.ts";
import { deviceShape, GROUPS, loadRecent, PRESETS, RECENT_KEY, shapeLabel, type Shape } from "./shapes.ts";

/** Freeform, or fixed: a ratio preset, a device, or a ratio of your own. */
export function ShapePicker({ shape, onChange, pageWidth, compact }: { shape: Shape | null, onChange(shape: Shape | null): void, pageWidth: number, compact: boolean }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"shapes" | "devices">("shapes");
  const [custom, setCustom] = useState({ w: "", h: "" });
  const [recent, setRecent] = useState(loadRecent);
  const [search, setSearch] = useState("");
  const w = Number(custom.w);
  const h = Number(custom.h);
  const valid = w > 0 && h > 0 && w / h <= 10 && h / w <= 10;

  function pick(next: Shape) {
    onChange(next);
    setOpen(false);
    if(next.device) {
      const names = [next.device, ...recent.filter(name => name !== next.device)].slice(0, 4);
      setRecent(names);
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(names));
      } catch {}
    }
  }

  /** A rotated shape is still the shape it came from. */
  function isCurrent(candidate: Shape) {
    if(!shape) return false;
    if(candidate.device || shape.device) return candidate.device === shape.device;
    return (candidate.w === shape.w && candidate.h === shape.h) || (candidate.w === shape.h && candidate.h === shape.w);
  }

  const segment = "flex h-6 items-center gap-1 rounded-[7px] px-2 text-xs text-muted-foreground transition-colors hover:text-foreground";
  const row = "flex h-8 w-full items-center gap-2 rounded-[8px] px-2 text-left text-sm hover:bg-foreground/[0.05]";
  const recentDevices = recent.map(name => DEVICES.find(d => d.name === name)!);
  return (
    <div className="flex min-w-0 items-center rounded-[9px] well p-0.5">
      {/* Narrow, Freeform is an icon, leaving room for a device's name. */}
      <button type="button" aria-pressed={!shape} aria-label="Freeform" title={compact ? "Freeform" : undefined} onClick={() => onChange(null)} className={cn(segment, compact && "px-1.5", !shape && "raised text-foreground")}>
        {compact ? <ScalingIcon className="size-3.5" /> : "Freeform"}
      </button>
      <Popover open={open} onOpenChange={next => {
        setOpen(next);
        if(next) {
          setView(shape?.device ? "devices" : "shapes");
          setSearch("");
        }
      }}>
        <PopoverTrigger render={
          <button type="button" aria-pressed={Boolean(shape)} className={cn(segment, "min-w-0", shape && "raised text-foreground")}>
            <span className="max-w-28 truncate">{shape ? shapeLabel(shape) : "Fixed"}</span> <ChevronDownIcon className="size-3 shrink-0" />
          </button>
        } />
        <PopoverContent align="end" className="w-72 gap-0.5 p-1.5">
          {view === "shapes" ? (
            <>
              {PRESETS.map(preset => (
                <button key={preset.label} type="button" onClick={() => pick(preset)} className={row}>
                  <span className="flex w-5 justify-center text-muted-foreground">
                    <span
                      className="rounded-[2px] border-[1.5px] border-current"
                      style={preset.w >= preset.h ? { width: 16, height: 16 * preset.h / preset.w } : { width: 16 * preset.w / preset.h, height: 16 }}
                    />
                  </span>
                  <span className="flex-1">{preset.label}</span>
                  <span className="font-mono text-xs text-muted-foreground">{preset.w}:{preset.h}</span>
                  {isCurrent(preset) ? <CheckIcon className="size-3.5" /> : <span className="size-3.5" />}
                </button>
              ))}
              <button type="button" onClick={() => setView("devices")} className={cn(row, "mt-1 border-t pt-1")}>
                <span className="flex w-5 justify-center text-muted-foreground"><SmartphoneIcon className="size-4" /></span>
                <span className="flex-1">Devices</span>
                {shape?.device && <span className="max-w-24 truncate text-xs text-muted-foreground">{shape.device}</span>}
                <ChevronRightIcon className="size-3.5 text-muted-foreground" />
              </button>
              <form
                className="mt-1 flex items-center gap-1.5 border-t px-1 pt-2"
                onSubmit={event => {
                  event.preventDefault();
                  // A ratio of your own renders at the page's current width.
                  if(valid) pick({ w, h, width: Math.max(320, pageWidth) });
                }}
              >
                <Input aria-label="Ratio width" inputMode="decimal" placeholder="W" value={custom.w} onChange={e => setCustom(c => ({ ...c, w: e.target.value }))} className="h-7 w-12 px-2 text-center text-xs" />
                <span className="text-xs text-muted-foreground">:</span>
                <Input aria-label="Ratio height" inputMode="decimal" placeholder="H" value={custom.h} onChange={e => setCustom(c => ({ ...c, h: e.target.value }))} className="h-7 w-12 px-2 text-center text-xs" />
                <Button type="submit" variant="outline" size="xs" className="ml-auto" disabled={!valid}>Use</Button>
              </form>
            </>
          ) : (
            // Our own matching (`matchesDevice`), not cmdk's fuzzy filter, which finds "pixel" in "iPhone X Apple".
            <Command className="bg-transparent p-0" shouldFilter={false}>
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="icon-xs" aria-label="Back to shapes" onClick={() => setView("shapes")}><ChevronLeftIcon /></Button>
                <span className="text-xs font-medium">Devices</span>
              </div>
              <CommandInput placeholder="Search devices…" autoFocus value={search} onValueChange={setSearch} />
              <CommandList className="max-h-72">
                <CommandEmpty>No devices found.</CommandEmpty>
                {!search && recentDevices.length > 0 && (
                  <CommandGroup heading="Recent">
                    {recentDevices.map(device => <DeviceItem key={`recent-${device.name}`} device={device} value={`recent ${device.name}`} checked={shape?.device === device.name} onPick={pick} />)}
                  </CommandGroup>
                )}
                {GROUPS.map(({ maker, devices }) => {
                  const shown = devices.filter(device => matchesDevice(device, search));
                  return shown.length > 0 && (
                    <CommandGroup key={maker} heading={maker}>
                      {shown.map(device => (
                        <DeviceItem key={device.name} device={device} value={device.name} checked={shape?.device === device.name} onPick={pick} />
                      ))}
                    </CommandGroup>
                  );
                })}
              </CommandList>
            </Command>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

function DeviceItem({ device, value, checked, onPick }: { device: Device, value: string, checked: boolean, onPick(shape: Shape): void }) {
  return (
    <CommandItem value={value} keywords={[device.maker]} data-checked={checked} onSelect={() => onPick(deviceShape(device))}>
      {/* The name gets the whole row; the specs sit under it. */}
      <span className="flex min-w-0 flex-1 flex-col">
        <span>{device.name}</span>
        <span className="font-mono text-[11px] text-muted-foreground">{device.width} × {device.height} · @{device.scale}x</span>
      </span>
    </CommandItem>
  );
}
