import type { MotionValue } from "motion/react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { fit, HEADER, MARGIN, nearestCorner, type Size } from "./geometry.ts";
import type { Corner, Layout } from "./layout.ts";
import type { Shape } from "./shapes.ts";

export type Edge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export const EDGES: Array<{ edge: Edge, className: string }> = [
  { edge: "n", className: "inset-x-3 -top-1 h-2 cursor-ns-resize" },
  { edge: "s", className: "inset-x-3 -bottom-1 h-2 cursor-ns-resize" },
  { edge: "w", className: "inset-y-3 -left-1 w-2 cursor-ew-resize" },
  { edge: "e", className: "inset-y-3 -right-1 w-2 cursor-ew-resize" },
  { edge: "nw", className: "-top-1 -left-1 size-4 cursor-nwse-resize" },
  { edge: "se", className: "-right-1 -bottom-1 size-4 cursor-nwse-resize" },
  { edge: "ne", className: "-top-1 -right-1 size-4 cursor-nesw-resize" },
  { edge: "sw", className: "-bottom-1 -left-1 size-4 cursor-nesw-resize" }
];

/** Resizes from an edge or corner; the opposite side stays put. With a fixed shape, the axis dragged further leads. */
export function startResize(event: ReactPointerEvent<HTMLDivElement>, edge: Edge, { x, y, width, height, size, shape, settle, setBusy, setLayout }: {
  x: MotionValue<number>,
  y: MotionValue<number>,
  width: MotionValue<number>,
  height: MotionValue<number>,
  size: Size,
  shape: Shape | null,
  settle(corner: Corner, next: Size): void,
  setBusy(busy: null | "drag" | "resize"): void,
  setLayout(update: (current: Layout) => Layout): void
}) {
  if(event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  const handle = event.currentTarget;
  handle.setPointerCapture(event.pointerId);
  const start = { px: event.clientX, py: event.clientY, x: x.get(), y: y.get(), ...size };
  const west = edge.includes("w");
  const north = edge.includes("n");
  const horizontal = west || edge.includes("e");
  const vertical = north || edge.includes("s");
  // Up to the screen's edge on the sides that move.
  const room = {
    width: west ? start.x + start.width - MARGIN : horizontal ? innerWidth - MARGIN - start.x : innerWidth - 2 * MARGIN,
    height: north ? start.y + start.height - MARGIN : vertical ? innerHeight - MARGIN - start.y : innerHeight - 2 * MARGIN
  };
  let latest: Size = { width: start.width, height: start.height };
  setBusy("resize");

  function onMove(move: PointerEvent) {
    if(move.buttons === 0) return onUp();
    const dx = horizontal ? (move.clientX - start.px) * (west ? -1 : 1) : 0;
    const dy = vertical ? (move.clientY - start.py) * (north ? -1 : 1) : 0;
    let nextWidth = start.width + dx;
    if(shape && (!horizontal || (vertical && Math.abs(dy) > Math.abs(dx)))) {
      nextWidth = (start.height + dy - HEADER) * shape.w / shape.h;
    }
    latest = fit({ width: nextWidth, height: start.height + dy }, shape, room);
    // All four in the same frame, so the side that doesn't move stays exactly where it was.
    x.set(west ? start.x + start.width - latest.width : start.x);
    y.set(north ? start.y + start.height - latest.height : start.y);
    width.set(latest.width);
    height.set(latest.height);
  }
  function onUp() {
    handle.removeEventListener("pointermove", onMove);
    handle.removeEventListener("pointerup", onUp);
    handle.removeEventListener("pointercancel", onUp);
    handle.removeEventListener("lostpointercapture", onUp);
    const corner = nearestCorner(x.get(), y.get(), latest);
    settle(corner, latest);
    setBusy(null);
    // Resizing a fixed shape picks its zoom; freeform keeps its zoom and gains page width.
    setLayout(current => ({ ...current, ...latest, corner, zoom: current.shape ? "fit" : current.zoom }));
  }
  handle.addEventListener("pointermove", onMove);
  handle.addEventListener("pointerup", onUp);
  handle.addEventListener("pointercancel", onUp);
  handle.addEventListener("lostpointercapture", onUp);
}
