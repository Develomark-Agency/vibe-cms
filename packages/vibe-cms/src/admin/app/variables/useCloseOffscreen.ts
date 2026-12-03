import type React from "react";
import { useEffect, useRef } from "react";
import { contentBounds } from "./popup-bounds.ts";

/**
 * Closes a button's popup once the button scrolls out of the content panel (under the page header or
 * off the bottom), instead of leaving the popup floating with nothing to point at.
 */
export function useCloseOffscreen(open: boolean, close: () => void): React.RefObject<HTMLElement | null> {
  const trigger = useRef<HTMLElement | null>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if(!open) return;
    function check() {
      const el = trigger.current;
      if(el && !contentBounds().visible(el.getBoundingClientRect())) closeRef.current();
    }
    addEventListener("scroll", check, true);
    return () => removeEventListener("scroll", check, true);
  }, [open]);
  return trigger;
}
