import { useEffect } from "react";

/**
 * Clicks inside the framed editor never reach this document, so popups can't
 * see them as outside clicks, and focus (and Escape) moves into the frame.
 * Close when the window loses focus to an iframe.
 */
export function useCloseOnFrameFocus(open: boolean, close: () => void) {
  useEffect(() => {
    if(!open) return;
    function onBlur() {
      // activeElement updates after blur fires.
      setTimeout(() => {
        if(document.activeElement instanceof HTMLIFrameElement) close();
      });
    }
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [open]);
}
