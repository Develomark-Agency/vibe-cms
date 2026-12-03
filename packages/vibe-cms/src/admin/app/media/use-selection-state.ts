import { useRef, useState, type DragEvent, type MouseEvent, type RefObject } from "react";
import { ITEMS_TYPE, setDragPreview } from "./drag-and-drop.ts";
import { itemKey, toBulk, type Item, type Selection } from "./selection.tsx";

/**
 * What's picked on the media page and how clicks, drags and keys change it (see `Selection`).
 * `browser` is the element holding the rows, which carry `data-pick`, in on-screen order.
 */
export function useSelectionState(browser: RefObject<HTMLDivElement | null>, canWrite: boolean) {
  const [picked, setPicked] = useState<Map<string, Item>>(() => new Map());
  const [multi, setMulti] = useState(false);
  const anchor = useRef<string | null>(null);
  const registry = useRef(new Map<string, Item>());

  function clearSelection() {
    setPicked(new Map());
    setMulti(false);
  }

  function visibleKeys(): string[] {
    return [...(browser.current?.querySelectorAll<HTMLElement>("[data-pick]") ?? [])].map(el => el.dataset.pick!);
  }

  function selectVisible() {
    const next = new Map<string, Item>();
    for(const key of visibleKeys()) {
      const found = registry.current.get(key);
      if(found) next.set(key, found);
    }
    setPicked(next);
    setMulti(next.size > 0);
  }

  function toggleItem(item: Item) {
    const key = itemKey(item);
    const next = new Map(picked);
    if(next.has(key)) next.delete(key);
    else next.set(key, item);
    anchor.current = key;
    setPicked(next);
    setMulti(next.size > 0);
  }

  const selection: Selection = {
    picked,
    multi,
    has: item => picked.has(itemKey(item)),
    register(item) {
      registry.current.set(itemKey(item), item);
    },
    click(item, event: MouseEvent, plain) {
      const key = itemKey(item);
      if(event.shiftKey && anchor.current) {
        const keys = visibleKeys();
        const from = keys.indexOf(anchor.current);
        const to = keys.indexOf(key);
        if(from !== -1 && to !== -1) {
          event.preventDefault();
          const next = new Map(event.metaKey || event.ctrlKey ? picked : []);
          for(const k of keys.slice(Math.min(from, to), Math.max(from, to) + 1)) {
            const found = registry.current.get(k);
            if(found) next.set(k, found);
          }
          setPicked(next);
          setMulti(true);
          return;
        }
      }
      if(event.metaKey || event.ctrlKey) {
        event.preventDefault();
        toggleItem(item);
        return;
      }
      anchor.current = key;
      setPicked(item.kind === "file" ? new Map([[key, item]]) : new Map());
      setMulti(false);
      plain();
    },
    toggle: toggleItem,
    drag(item) {
      if(!canWrite) return {};
      return {
        draggable: true,
        onDragStart(event: DragEvent) {
          event.stopPropagation();
          const key = itemKey(item);
          const items = multi && picked.has(key) ? [...picked.values()] : [item];
          // Always the full description, so a drop knows where things came from (for undo).
          event.dataTransfer.setData(ITEMS_TYPE, JSON.stringify(toBulk(items)));
          event.dataTransfer.effectAllowed = "move";
          setDragPreview(event, items);
        }
      };
    }
  };

  return { picked, multi, selection, registry, clearSelection, selectVisible };
}
