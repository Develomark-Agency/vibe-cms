import { mergeAttributes, Node, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import type React from "react";
import { useRef, useState } from "react";
import { serializeUse, type FormatStep, type VariableUse } from "../../../variables/index.ts";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";
import { cn } from "../../lib/utils.ts";
import { FITTED, popoverBounds } from "./popup-bounds.ts";
import { useCloseOffscreen } from "./useCloseOffscreen.ts";
import { VariableChip } from "./variable-chip.tsx";
import { UseEditor } from "./variable-use-editor.tsx";

/** A variable inline: an atom carrying the use, shown as a chip. Shared by text fields and rich text. */
export const VariableNode = Node.create({
  name: "variable",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return {
      key: { default: "" },
      format: { default: null },
      fallback: { default: null }
    };
  },
  parseHTML() {
    return [{
      tag: "span[data-vibe-variable]",
      getAttrs: element => {
        const raw = (element as HTMLElement).getAttribute("data-vibe-variable") ?? "";
        try {
          return JSON.parse(raw) as Record<string, unknown>;
        } catch {
          return false;
        }
      }
    }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const use = attrsUse(node.attrs);
    return ["span", mergeAttributes(HTMLAttributes, { "data-vibe-variable": JSON.stringify(use) }), serializeUse(use)];
  },
  renderText({ node }) {
    return serializeUse(attrsUse(node.attrs));
  },
  addNodeView() {
    return ReactNodeViewRenderer(ChipView, { as: "span" });
  }
});

/** A node's attributes as a use. */
export function attrsUse(attrs: Record<string, unknown>): VariableUse {
  return {
    key: String(attrs.key ?? ""),
    ...(Array.isArray(attrs.format) && attrs.format.length ? { format: attrs.format as FormatStep[] } : {}),
    ...(typeof attrs.fallback === "string" && attrs.fallback ? { fallback: attrs.fallback } : {})
  };
}

/** A use as a node's attributes. */
export function attrsFor(use: VariableUse): Record<string, unknown> {
  return { key: use.key, format: use.format?.length ? use.format : null, fallback: use.fallback ?? null };
}

function ChipView({ node, updateAttributes, deleteNode, selected, editor }: NodeViewProps) {
  const [open, setOpen] = useState(false);
  const trigger = useCloseOffscreen(open, () => setOpen(false));
  const popup = useRef<HTMLDivElement>(null);
  const use = attrsUse(node.attrs);
  return (
    <NodeViewWrapper as="span" className="inline">
      <Popover open={open} onOpenChange={next => setOpen(next && editor.isEditable)}>
        <PopoverTrigger ref={trigger as React.RefObject<HTMLButtonElement>} nativeButton={false} render={<span className="inline" />}>
          <VariableChip use={use} selected={selected} />
        </PopoverTrigger>
        <PopoverContent
          ref={popup}
          className={cn("w-80 overflow-y-auto", FITTED)}
          align="start"
          // The formatter picker, not the remove button first in the tab order: Enter mustn't delete the chip.
          initialFocus={() => popup.current?.querySelector<HTMLElement>("[role=combobox]") ?? true}
          {...popoverBounds(open)}
        >
          <UseEditor
            use={use}
            onChange={next => updateAttributes(attrsFor(next))}
            onRemove={() => {
              deleteNode();
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </NodeViewWrapper>
  );
}
