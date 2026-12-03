import type { DragControls } from "motion/react";
import { ExternalLinkIcon, GitCompareIcon, LinkIcon, MoreHorizontalIcon, RotateCwIcon, RotateCwSquareIcon, SquareMousePointerIcon, XIcon } from "lucide-react";
import { Button } from "../../components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "../../components/ui/dropdown-menu.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip.tsx";
import { cn } from "../../lib/utils.ts";
import { closePreview, popOutPreview, reloadPreview, setPreviewHighlight, setPreviewPicking, setPreviewSynced, type getPreview } from "../preview.ts";
import { HEADER, type Size } from "./geometry.ts";
import { ShapePicker } from "./shape-picker.tsx";
import type { Shape } from "./shapes.ts";
import { ZoomControl } from "./zoom-control.tsx";

/** The window's title bar: the drag handle, the shape and zoom pickers, and the preview's own controls. */
export function TitleBar({ preview, full, busy, controls, band, shape, zoom, scale, page, setShape, rotate, setZoom }: {
  preview: ReturnType<typeof getPreview>,
  full: boolean,
  busy: null | "drag" | "resize",
  controls: DragControls,
  band: "narrow" | "medium" | "wide",
  shape: Shape | null,
  zoom: number | "fit",
  scale: number,
  page: Size,
  setShape(shape: Shape | null): void,
  rotate(): void,
  setZoom(zoom: number | "fit"): void
}) {
  return (
    <div
      className={cn("flex shrink-0 touch-none items-center gap-1 border-b pr-1.5 pl-3 select-none", !full && "cursor-grab", busy === "drag" && "cursor-grabbing")}
      style={{ height: HEADER }}
      onPointerDown={event => {
        // Menus are portalled elsewhere but their events still bubble here through React; only presses on the bar itself drag.
        const target = event.target as HTMLElement;
        if(full || event.button !== 0 || !event.currentTarget.contains(target) || target.closest("button, input")) return;
        // Otherwise the drag also selects the editor's text.
        event.preventDefault();
        controls.start(event);
      }}
    >
      {/* Narrow windows (a phone) keep the title bar for the controls. */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {(full || band === "wide") && (
          <>
            <span className="shrink-0 text-xs font-medium">Preview</span>
            <span className="truncate font-mono text-[11px] text-muted-foreground">{preview.path ?? ""}</span>
          </>
        )}
      </div>
      {!full && <ShapePicker shape={shape} onChange={setShape} pageWidth={page.width} compact={band === "narrow"} />}
      {!full && shape && (
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Rotate" onClick={rotate}><RotateCwSquareIcon /></Button>} />
          <TooltipContent>Rotate</TooltipContent>
        </Tooltip>
      )}
      {!full && <ZoomControl scale={scale} zoom={zoom} fixed={shape !== null} page={page} onChange={setZoom} />}
      <Tooltip>
        <TooltipTrigger render={
          <Button variant="ghost" size="icon-xs" aria-label="Pick in preview" aria-pressed={preview.picking} disabled={!preview.ready && !preview.picking}
            className={cn(preview.picking && "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary")} onClick={() => setPreviewPicking(!preview.picking)}>
            <SquareMousePointerIcon />
          </Button>
        } />
        <TooltipContent>{preview.picking ? "Stop picking (Esc in the preview)" : "Pick a block or field to edit"}</TooltipContent>
      </Tooltip>
      {/* Always a menu, so the bar fits at a phone's width; reloading is rarely needed, since saves reload it. */}
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label="More"><MoreHorizontalIcon /></Button>} />
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuCheckboxItem checked={preview.synced} onCheckedChange={setPreviewSynced}>
            <LinkIcon /> Follow the editor
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem checked={preview.highlight} onCheckedChange={setPreviewHighlight}>
            <GitCompareIcon /> Outline unpublished changes
          </DropdownMenuCheckboxItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={reloadPreview}><RotateCwIcon /> Reload</DropdownMenuItem>
          <DropdownMenuItem onClick={() => void popOutPreview()}><ExternalLinkIcon /> Open in a new window</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button variant="ghost" size="icon-xs" aria-label="Close preview" onClick={closePreview}><XIcon /></Button>
    </div>
  );
}
