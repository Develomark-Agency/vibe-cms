import type { Editor } from "@tiptap/react";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { cn } from "../../lib/utils.ts";
import { contentBounds, FITTED } from "./popup-bounds.ts";

/**
 * The menu, positioned like every popover: anchored to the caret through a virtual element read live, so
 * it follows scrolling and flips to fit. It stays inside the content panel, below the page header, and
 * hides while the caret is scrolled out of sight.
 */
export function MentionPopup({ editor, from, children }: { editor: Editor, from: number, children: ReactNode }) {
  const caret = useMemo(() => () => {
    const at = editor.view.coordsAtPos(Math.min(from, editor.state.doc.content.size));
    return new DOMRect(at.left, at.top, 0, at.bottom - at.top);
  }, [editor, from]);
  const anchor = useMemo(() => ({ contextElement: editor.view.dom, getBoundingClientRect: caret }), [editor, caret]);
  const [bounds, setBounds] = useState(contentBounds);
  const [hidden, setHidden] = useState(() => !bounds.visible(caret()));
  useEffect(() => {
    function update() {
      const next = contentBounds();
      setBounds(next);
      setHidden(!next.visible(caret()));
    }
    update();
    // Capture: the panel scrolls, not the window.
    addEventListener("scroll", update, true);
    addEventListener("resize", update);
    return () => {
      removeEventListener("scroll", update, true);
      removeEventListener("resize", update);
    };
  }, [caret]);
  return (
    <PopoverPrimitive.Root open modal={false}>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          anchor={anchor}
          side="bottom"
          align="start"
          sideOffset={4}
          positionMethod="fixed"
          collisionBoundary={bounds.collisionBoundary}
          collisionPadding={bounds.collisionPadding}
          className={cn("isolate z-50", hidden && "invisible")}
        >
          <PopoverPrimitive.Popup
            initialFocus={false}
            finalFocus={false}
            className={cn("flex w-80 flex-col rounded-[14px] floating p-1.5 text-sm text-popover-foreground outline-hidden", FITTED)}
          >
            <p className="shrink-0 px-2 pt-0.5 pb-1 text-[11px] font-medium text-muted-foreground">Insert a variable</p>
            {children}
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
