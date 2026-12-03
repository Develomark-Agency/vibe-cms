import type { Shape } from "./shapes.ts";

export type Corner = "tl" | "tr" | "bl" | "br";

/** Saved per browser. The window always sits in a corner, so it stays put when the editor resizes. */
export interface Layout {
  corner: Corner,
  /** The whole window, title bar included. */
  width: number,
  height: number,
  /** Null is freeform: the page is as wide as the window allows at the zoom. */
  shape: Shape | null,
  /** Page pixels to screen pixels. "fit" (fixed shapes only) scales the page to whatever size the window is. */
  zoom: number | "fit",
  /** Pushed into the bottom-right corner, showing only its top-left, like a macOS Quick Note. */
  tucked?: boolean
}

export const STORAGE_KEY = "vibe-cms:preview-window";

export function loadLayout(): Layout {
  const fallback: Layout = { corner: "br", width: 480, height: 360, shape: null, zoom: 1 };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<Layout> | null;
    const layout = { ...fallback, ...saved };
    return { ...layout, zoom: layout.zoom === "fit" || (typeof layout.zoom === "number" && layout.zoom > 0) ? layout.zoom : 1 };
  } catch {
    return fallback;
  }
}
