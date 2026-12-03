import { useMotionValue } from "motion/react";
import { useRef, useState } from "react";
import type { LiveSite } from "./useLiveSites.ts";

// Hover preview: one floating window shared by every card, so moving between sites
// swaps the page inside it instead of tearing it down. Pages stay loaded once seen.
export const PORTAL = { width: 268, height: 168, scale: 268 / 1280, gap: 20 };

export type PortalHover = ReturnType<typeof usePortalHover>;

export function usePortalHover() {
  const [site, setSite] = useState<LiveSite | null>(null);
  const leave = useRef<ReturnType<typeof setTimeout>>(undefined);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  function place(e: { clientX: number, clientY: number }) {
    // Right of and below the cursor, flipped when that would leave the viewport.
    const right = e.clientX + PORTAL.gap + PORTAL.width > window.innerWidth;
    const below = e.clientY + PORTAL.gap + PORTAL.height > window.innerHeight;
    x.set(right ? e.clientX - PORTAL.gap - PORTAL.width : e.clientX + PORTAL.gap);
    y.set(below ? Math.max(8, e.clientY - PORTAL.gap - PORTAL.height) : e.clientY + PORTAL.gap);
  }
  return {
    site, x, y,
    enter(next: LiveSite, e: React.PointerEvent) {
      if(e.pointerType !== "mouse") return;
      clearTimeout(leave.current);
      if(!site) place(e);
      setSite(next);
    },
    move(e: React.PointerEvent) {
      if(e.pointerType === "mouse") place(e);
    },
    // A short grace period, so crossing the gap between cards doesn't blink the window.
    leave() {
      clearTimeout(leave.current);
      leave.current = setTimeout(() => setSite(null), 120);
    }
  };
}
