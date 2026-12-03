/**
 * The part of the page a popup may cover: the scrolling content panel below its sticky header, so a
 * popup never sits over the navigation bars or the page header. The window when there's no panel.
 */
export function contentBounds(): { collisionBoundary?: Element, collisionPadding: { top: number, right: number, bottom: number, left: number }, visible(rect: DOMRect): boolean } {
  const root = document.querySelector<HTMLElement>("[data-scroll-root]");
  if(!root) return { collisionPadding: { top: 8, right: 8, bottom: 8, left: 8 }, visible: () => true };
  const box = root.getBoundingClientRect();
  const header = [...root.querySelectorAll<HTMLElement>("header")].find(el => getComputedStyle(el).position === "sticky");
  const covered = header ? Math.max(0, header.getBoundingClientRect().bottom - box.top) : 0;
  return {
    collisionBoundary: root,
    collisionPadding: { top: covered + 8, right: 8, bottom: 8, left: 8 },
    visible: rect => rect.bottom > box.top + covered && rect.top < box.bottom
  };
}

/** `contentBounds` for a `PopoverContent`; only worked out while it's open. */
export function popoverBounds(open: boolean): { collisionBoundary?: Element, collisionPadding?: { top: number, right: number, bottom: number, left: number } } {
  if(!open) return {};
  const { collisionBoundary, collisionPadding } = contentBounds();
  return { collisionBoundary, collisionPadding };
}

/** Popup classes that keep it inside the room it has, scrolling its list instead of the page. */
export const FITTED = "max-h-(--available-height) min-h-0";
