import { ChevronDownIcon, ChevronUpIcon, GripVerticalIcon } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useState, type DragEvent } from "react";
import { Button } from "../components/ui/button.tsx";
import { Tip } from "../components/ui/tooltip.tsx";
import { cn } from "../lib/utils.ts";
import { setDragChip } from "./drag-chip.ts";

const EASE = [0.32, 0.72, 0, 1] as const;
/** How reordered items glide to their new places. */
export const REORDER_TRANSITION = { duration: 0.3, ease: EASE };

/**
 * Reordering for a vertical list, shared by array fields and ordered collections so both move the same way:
 * items glide to their new places (not under reduced motion), a drag shows a chip and a line where it lands,
 * and Move up / Move down do the same from the keyboard.
 *
 * `onMove(from, to)` gets the item's index and its index once moved. `to` may be -1 or `count` when a list
 * shows a window onto a longer one (a page of a collection): the item leaves the window across that edge.
 */
export function useReorder({ count, onMove, data = "application/x-vibe-item", dependency }: {
  count: number,
  onMove(from: number, to: number): void,
  /** The drag's data type, so drops elsewhere (media, files) don't take it. */
  data?: string,
  /**
   * What changes when the order does, for items whose new order shows a render after `onMove` (a list from a
   * query cache): their ids, joined. Otherwise each move counts, which suits items `onMove` reorders at once.
   */
  dependency?: unknown
}) {
  // `layoutDependency` limits layout animation to reorders, so an item opening or closing doesn't drag its neighbours along.
  // Motion measures items in the render where it changes, so it has to change in the render that moves them.
  const [order, setOrder] = useState(0);
  const reduceMotion = useReducedMotion();
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  // Where a drop lands, as an insertion index; null when it wouldn't move anything.
  const target = dragFrom === null || dropAt === null || dropAt === dragFrom || dropAt === dragFrom + 1 ? null : dropAt;

  function move(from: number, to: number) {
    setOrder(n => n + 1);
    onMove(from, to);
  }

  function end() {
    setDragFrom(null);
    setDropAt(null);
  }

  return {
    move,
    /** The index being dragged, shown faded. */
    dragFrom,
    /** Insertion index a drop would land at (`count` is after the last), or null. */
    target,
    count,
    /** For each item's `motion` element. */
    layout: { layout: reduceMotion ? false : "position", layoutDependency: dependency ?? order, transition: REORDER_TRANSITION } as const,
    /** For each item's element: the whole item (and the gaps around it) takes a drop. */
    dropZone(i: number) {
      return {
        onDragOver(event: DragEvent<HTMLElement>) {
          if(dragFrom === null) return;
          event.preventDefault();
          // Nested lists: the innermost one being dragged within handles it.
          event.stopPropagation();
          const rect = event.currentTarget.getBoundingClientRect();
          setDropAt(event.clientY < rect.top + rect.height / 2 ? i : i + 1);
        },
        onDrop(event: DragEvent<HTMLElement>) {
          if(dragFrom === null) return;
          event.preventDefault();
          event.stopPropagation();
          if(target !== null) move(dragFrom, target > dragFrom ? target - 1 : target);
          end();
        }
      };
    },
    /** For an item's drag handle. */
    handle(i: number, label: string) {
      return {
        onDragStart(event: DragEvent<HTMLElement>) {
          setDragFrom(i);
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData(data, String(i));
          setDragChip(event, label);
        },
        onDragEnd: end
      };
    }
  };
}

export type Reorder = ReturnType<typeof useReorder>;

/** The grip an item is dragged by. */
export function DragHandle({ reorder, index, label, chip, disabled }: {
  reorder: Reorder,
  index: number,
  /** What's being dragged, for screen readers. */
  label: string,
  /** The drag chip's text; defaults to `label`. */
  chip?: string,
  disabled?: boolean
}) {
  return (
    <Tip label="Drag to reorder">
      <button
        type="button"
        aria-label={`Drag to reorder ${label}`}
        disabled={disabled}
        draggable={!disabled}
        {...reorder.handle(index, chip ?? label)}
        className="relative z-10 flex size-6 shrink-0 cursor-grab items-center justify-center rounded-[6px] text-muted-foreground/50 hover:bg-foreground/[0.05] hover:text-muted-foreground active:cursor-grabbing disabled:cursor-default"
      >
        <GripVerticalIcon className="size-3.5" />
      </button>
    </Tip>
  );
}

/**
 * Move up and Move down: the keyboard's way to reorder. At the list's ends they're off, unless the list is a
 * window onto a longer one with more beyond that end (`before` / `after`).
 */
export function MoveButtons({ reorder, index, label, before = false, after = false }: {
  reorder: Reorder,
  index: number,
  /** The item, for screen readers: "Move Ada up". */
  label?: string,
  before?: boolean,
  after?: boolean
}) {
  return <>
    <Tip label="Move up">
      <Button variant="ghost" size="icon-xs" aria-label={label ? `Move ${label} up` : "Move up"} disabled={index === 0 && !before}
        onClick={() => reorder.move(index, index - 1)}><ChevronUpIcon /></Button>
    </Tip>
    <Tip label="Move down">
      <Button variant="ghost" size="icon-xs" aria-label={label ? `Move ${label} down` : "Move down"} disabled={index === reorder.count - 1 && !after}
        onClick={() => reorder.move(index, index + 1)}><ChevronDownIcon /></Button>
    </Tip>
  </>;
}

/**
 * Where a drag would land: a line above item `index`, or below the last item. Goes inside the item's
 * (positioned) element: centred in the gap between spaced cards, or on the border between `flush` rows.
 */
export function DropLine({ reorder, index, flush = false }: { reorder: Reorder, index: number, flush?: boolean }) {
  const above = reorder.target === index;
  const below = index === reorder.count - 1 && reorder.target === reorder.count;
  if(!above && !below) return null;
  const edge = flush ? (above ? "-top-px" : "bottom-0") : above ? "-top-[5px]" : "-bottom-[5px]";
  return <div aria-hidden className={cn("pointer-events-none absolute inset-x-2 z-10 h-0.5 rounded-full bg-foreground/60", edge)} />;
}
