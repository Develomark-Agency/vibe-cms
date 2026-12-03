import type { Corner, Layout } from "./layout.ts";
import type { Shape } from "./shapes.ts";

export interface Size {
  width: number,
  height: number
}

export const MARGIN = 16;
export const HEADER = 40;
const MIN_WIDTH = 300;
const MIN_BODY = 160;
/** Below this screen width there is no room beside the preview, so it takes the whole screen. */
export const FULLSCREEN_BELOW = 640;
/** How much of a tucked window shows, and how much more on hover. */
export const PEEK = { width: 168, height: 96 };
const PEEK_HOVER = 32;
/** Released with this much of it past the bottom or right edge, near the bottom-right corner, it tucks away. */
export const TUCK_OVERFLOW = 0.25;
/** Pixels per second a settle may inherit from a throw. */
const MAX_VELOCITY = 800;
/** Critically damped: it settles into the corner without bouncing. */
export const SETTLE = { type: "spring", stiffness: 520, damping: 46 } as const;

/** The room the window has on screen. */
export function screenRoom(): Size {
  return { width: innerWidth - 2 * MARGIN, height: innerHeight - 2 * MARGIN };
}

/**
 * A window size that fits within `room` (the screen, by default) and, with a fixed shape, keeps it:
 * too big shrinks both sides.
 */
export function fit(size: Size, shape: Shape | null, room: Size = screenRoom()): Size {
  if(!shape) {
    return {
      width: Math.min(Math.max(size.width, MIN_WIDTH), room.width),
      height: Math.min(Math.max(size.height, MIN_BODY + HEADER), room.height)
    };
  }
  const aspect = shape.h / shape.w;
  const width = Math.min(Math.max(size.width, MIN_WIDTH, MIN_BODY / aspect), room.width, (room.height - HEADER) / aspect);
  return { width, height: width * aspect + HEADER };
}

/** The window's size for a layout: a fixed shape at a set zoom sizes the window to the page. */
export function layoutSize(layout: Layout): Size {
  const { shape, zoom } = layout;
  if(shape && zoom !== "fit") {
    const width = shape.width * zoom;
    return fit({ width, height: width * shape.h / shape.w + HEADER }, shape);
  }
  return fit(layout, shape);
}

/** Page pixels to screen pixels: a fixed shape scales its width to the window's; freeform uses the zoom. */
export function frameScale({ shape, zoom }: { shape: Shape | null, zoom: number | "fit" }, windowWidth: number): number {
  if(shape) return windowWidth > 0 ? windowWidth / shape.width : 1;
  return zoom === "fit" ? 1 : zoom;
}

/** The title bar shows the path from "wide", and makes Freeform an icon below "narrow". */
export function widthBand(width: number): "narrow" | "medium" | "wide" {
  return width < 400 ? "narrow" : width < 440 ? "medium" : "wide";
}

/** Where a window of this size sits in a corner. */
export function cornerPosition(corner: Corner, size: Size) {
  return {
    x: corner.endsWith("l") ? MARGIN : innerWidth - size.width - MARGIN,
    y: corner.startsWith("t") ? MARGIN : innerHeight - size.height - MARGIN
  };
}

export function capVelocity(v: number): number {
  return Math.max(-MAX_VELOCITY, Math.min(MAX_VELOCITY, v));
}

/** Where a tucked window sits: off the bottom-right, its top-left showing. */
export function tuckPosition(hover: boolean) {
  const extra = hover ? PEEK_HOVER : 0;
  return { x: innerWidth - PEEK.width - extra, y: innerHeight - PEEK.height - extra };
}

/** The corner nearest a window's centre. */
export function nearestCorner(x: number, y: number, size: Size): Corner {
  const top = y + size.height / 2 < innerHeight / 2;
  const left = x + size.width / 2 < innerWidth / 2;
  return `${top ? "t" : "b"}${left ? "l" : "r"}`;
}
