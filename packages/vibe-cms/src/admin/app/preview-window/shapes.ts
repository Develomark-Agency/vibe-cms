import { DEVICES, type Device } from "../devices.ts";

/** The big three newest first, as Playwright lists them; everyone else by name. */
export const GROUPS = (["Apple", "Google", "Samsung", "Other"] as const).map(maker => {
  const devices = DEVICES.filter(device => device.maker === maker);
  return { maker, devices: maker === "Other" ? devices.sort((a, b) => a.name.localeCompare(b.name)) : devices };
});

/**
 * A fixed shape for the page's viewport, and the width the page renders at in it (the frame is
 * scaled to the window). Rotating swaps both sides, so a phone's 390 × 845 becomes 845 × 390.
 */
export interface Shape {
  w: number,
  h: number,
  width: number,
  /** Picked from the device list: its name and pixel density, shown, not emulated. */
  device?: string,
  density?: number
}

export const PRESETS: Array<Shape & { label: string }> = [
  { label: "Desktop", w: 16, h: 9, width: 1280 },
  { label: "Laptop", w: 16, h: 10, width: 1280 },
  { label: "Tablet", w: 4, h: 3, width: 1024 },
  { label: "Classic", w: 3, h: 2, width: 1080 },
  { label: "Square", w: 1, h: 1, width: 800 },
  { label: "Phone", w: 9, h: 19.5, width: 390 }
];

export const RECENT_KEY = "vibe-cms:preview-devices";

export function shapeLabel(shape: Shape): string {
  return shape.device ?? `${shape.w}:${shape.h}`;
}

export function loadRecent(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(saved) ? saved.filter((name): name is string => DEVICES.some(d => d.name === name)) : [];
  } catch {
    return [];
  }
}

export function deviceShape(device: Device): Shape {
  return { w: device.width, h: device.height, width: device.width, device: device.name, density: device.scale };
}
