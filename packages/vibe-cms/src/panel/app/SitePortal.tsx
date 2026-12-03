import { motion, useSpring } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { spring } from "./siteMotion.ts";
import type { LiveSite } from "./useLiveSites.ts";
import { PORTAL, type PortalHover } from "./usePortalHover.ts";

export function SitePortal({ state }: { state: PortalHover }) {
  const springy = { stiffness: 400, damping: 40, mass: 0.6 };
  const x = useSpring(state.x, springy);
  const y = useSpring(state.y, springy);
  // The pages that have been hovered, oldest first. Each is fetched once, on its first hover, and its frame stays
  // mounted (the window only hides) so hovering it again shows the page already there instead of asking the site again.
  // A page can't be turned into an image: the browser doesn't let this panel read pixels from another origin.
  const [loaded, setLoaded] = useState<LiveSite[]>([]);
  const site = state.site;
  const ready = useRef(new Set<string>());
  if(site && !loaded.some(s => s.id === site.id)) {
    // The oldest page is dropped once there are eight, and fetched again if it's hovered later.
    for(const old of loaded.slice(0, -7)) ready.current.delete(old.id);
    setLoaded([...loaded.slice(-7), site]);
  }
  // The page on show. It changes once the next one has loaded, so the old page stays until the new one can replace it.
  const [shownId, setShownId] = useState<string | null>(null);
  const wanted = useRef<string | null>(null);
  wanted.current = site?.id ?? null;
  useEffect(() => {
    if(site && ready.current.has(site.id)) setShownId(site.id);
  }, [site?.id]);
  // Jump to the cursor rather than gliding in from wherever it was last hidden.
  const visible = useRef(false);
  if(site && !visible.current) {
    x.jump(state.x.get());
    y.jump(state.y.get());
  }
  visible.current = !!site;
  return createPortal(
    <motion.div
      aria-hidden
      className="pointer-events-none fixed top-0 left-0 z-50 overflow-hidden rounded-[14px] bg-background shadow-2xl ring-1 ring-foreground/10"
      style={{ x, y, width: PORTAL.width, height: PORTAL.height }}
      initial={false}
      animate={site ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.92 }}
      transition={spring}
    >
      {loaded.map(s => {
        const shown = s.id === shownId;
        return (
          <iframe
            key={s.id}
            src={s.url}
            title={`${s.name} preview`}
            tabIndex={-1}
            loading="eager"
            onLoad={() => {
              ready.current.add(s.id);
              if(wanted.current === s.id) setShownId(s.id);
            }}
            className="absolute top-0 left-0 origin-top-left border-0"
            style={{
              width: PORTAL.width / PORTAL.scale,
              height: PORTAL.height / PORTAL.scale,
              transform: `scale(${PORTAL.scale})`,
              // Blur and fade together: the old page softens as it goes, the new one sharpens as it arrives.
              opacity: shown ? 1 : 0,
              filter: shown ? "blur(0px)" : "blur(12px)",
              transition: "opacity 260ms ease-out, filter 260ms ease-out"
            }}
          />
        );
      })}
    </motion.div>,
    document.body
  );
}
