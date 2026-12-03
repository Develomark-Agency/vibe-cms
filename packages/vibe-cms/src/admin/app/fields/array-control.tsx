import { ChevronRightIcon, ChevronsDownUpIcon, ChevronsUpDownIcon, CopyIcon, LocateFixedIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { JsonValue, UnionSchema, ArraySchema } from "../../../schema/types.ts";
import { emptyValue } from "../../../schema/validate/index.ts";
import { Button } from "../../components/ui/button.tsx";
import { Tip } from "../../components/ui/tooltip.tsx";
import { cn } from "../../lib/utils.ts";
import { ChangedInside } from "../field-changes.tsx";
import { navIcons } from "../icons.ts";
import { focusPreviewBlock, getPreview, subscribePreview } from "../preview.ts";
import { DragHandle, DropLine, MoveButtons, useReorder } from "../reorder.tsx";
import { getReveal, subscribeReveal } from "../reveal.ts";
import type { ControlProps } from "./builtin-control.tsx";
import { Collapse } from "./collapse.tsx";
import { Field } from "./field.tsx";
import { issuesUnder, startsWith } from "./field-paths.ts";
import { InsertPoint } from "./insert-point.tsx";
import { itemSummary, summarize } from "./item-summary.ts";
import { ListContext } from "./list-context.ts";
import { unwrap } from "./unwrap.ts";
import { variantIndex, variantLabel } from "./union-control.tsx";
import { useItemKeys } from "./useItemKeys.ts";
import { VariantPicker } from "./variant-picker.tsx";

function moveItem(items: JsonValue[], from: number, to: number): JsonValue[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

export function ArrayControl({ schema, value, onChange, path, issues, readOnly, doc }: ControlProps) {
  const s = schema as ArraySchema;
  const items = Array.isArray(value) ? value : [];
  const { keys, insert, remove, move } = useItemKeys(items.length);
  // Blocks start collapsed so a long page is a scannable list; ones added later open so you can fill them in.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => path.length === 1 && unwrap(s.item).type === "union" ? new Set(keys) : new Set());
  // Items glide to their new places when the order changes; dragging and Move up / down are shared with ordered collections.
  const reorder = useReorder({
    count: items.length,
    onMove(from, to) {
      move(from, to);
      onChange(moveItem(items, from, to));
    }
  });
  const item = unwrap(s.item);
  const variants = item.type === "union" ? (item as UnionSchema).options : null;
  const atMax = s.max !== undefined && items.length >= s.max;
  const simple = ["ref", "asset", "link", "text", "number", "date", "enum"].includes(item.type);
  // A document's top-level blocks are what the site's <Blocks> renders, in this order.
  const previewing = useSyncExternalStore(subscribePreview, () => getPreview().ready) && variants !== null && path.length === 1;

  // A field picked in the preview opens the card it's in.
  const reveal = useSyncExternalStore(subscribeReveal, getReveal);
  useEffect(() => {
    if(!reveal || reveal.path.length <= path.length || !startsWith(reveal.path, path)) return;
    const key = keys[Number(reveal.path[path.length])];
    if(key && collapsed.has(key)) setCollapsed(prev => new Set([...prev].filter(k => k !== key)));
  }, [reveal]);

  function add(next: JsonValue | undefined) {
    insert(items.length);
    onChange([...items, next ?? null]);
  }

  function insertAt(at: number, next: JsonValue | undefined) {
    insert(at);
    onChange([...items.slice(0, at), next ?? null, ...items.slice(at)]);
  }

  const addLabel = variants ? (s.item.label ?? "block").toLowerCase() : s.item.label?.toLowerCase() ?? "item";
  const addButton = readOnly || atMax ? null : variants ? (
    <VariantPicker
      variants={variants}
      onPick={index => add(emptyValue(variants[index]!))}
      trigger={<Button variant="outline" size="sm" className="w-fit"><PlusIcon /> Add {addLabel === "item" ? "block" : addLabel}</Button>}
    />
  ) : (
    <Button variant="outline" size="sm" className="w-fit" onClick={() => add(emptyValue(item))}>
      <PlusIcon /> Add {s.item.label?.toLowerCase() ?? "item"}
    </Button>
  );

  const cards = !simple;
  return (
    <ListContext.Provider value={{ path, schema: s, items }}>
      <div className="flex flex-col gap-2">
        {variants && items.length > 1 && (
          <div className="-mt-1 flex justify-end">
            <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => setCollapsed(collapsed.size === items.length ? new Set() : new Set(keys))}>
              {collapsed.size === items.length ? <><ChevronsUpDownIcon /> Expand all</> : <><ChevronsDownUpIcon /> Collapse all</>}
            </Button>
          </div>
        )}
        {items.length === 0 && <p className="rounded-[14px] well px-3 py-4 text-center text-sm text-muted-foreground">{variants ? "No blocks yet" : "No items yet"}</p>}
        {items.map((entry, i) => {
          const key = keys[i]!;
          const itemPath = [...path, i];
          const hasIssues = issuesUnder(issues, itemPath).length > 0;
          const isCollapsed = collapsed.has(key);
          const controls = !readOnly && (
            <div className="relative z-10 flex shrink-0 items-center opacity-60 transition-opacity group-hover/item:opacity-100">
              <MoveButtons reorder={reorder} index={i} />
              {!simple && (
                <Tip label="Duplicate">
                  <Button variant="ghost" size="icon-xs" aria-label="Duplicate" disabled={atMax} onClick={() => {
                    insert(i + 1);
                    onChange([...items.slice(0, i + 1), structuredClone(entry), ...items.slice(i + 1)]);
                  }}><CopyIcon /></Button>
                </Tip>
              )}
              <Tip label="Remove">
                <Button variant="ghost" size="icon-xs" aria-label="Remove" onClick={() => {
                  remove(i);
                  onChange(items.filter((_, j) => j !== i));
                }}><Trash2Icon /></Button>
              </Tip>
            </div>
          );
          if(simple) {
            return (
              <motion.div key={key} {...reorder.layout} className="group/item flex items-start gap-1">
                <div className="min-w-0 flex-1">
                  <Field bare schema={s.item} name={String(i)} path={itemPath} value={entry} issues={issues} readOnly={readOnly} doc={doc}
                    onChange={next => onChange(items.map((v, j) => (j === i ? next ?? null : v)))} />
                </div>
                {controls}
              </motion.div>
            );
          }
          const variant = variants ? variants[variantIndex(item as UnionSchema, entry)] : undefined;
          const VariantIcon = variant?.icon ? navIcons[variant.icon] : null;
          const title = variant ? variantLabel(variant, i) : itemSummary(s.item, entry, i);
          const detail = variant ? summarize(variant, entry) : undefined;
          return (
            // The drop zone is out here, not on the card, so the gaps and insert points between cards are valid drop spots too.
            <motion.div key={key} {...reorder.layout} className="relative flex flex-col" {...reorder.dropZone(i)}>
              {!readOnly && cards && i > 0 && (
                <InsertPoint
                  variants={variants}
                  disabled={atMax}
                  onInsert={next => insertAt(i, next)}
                  fallback={() => emptyValue(item)}
                />
              )}
              <DropLine reorder={reorder} index={i} />
              <div
                className={cn(
                  "group/item overflow-hidden rounded-[14px] elevated transition-opacity",
                  hasIssues && "shadow-[0_0_0_1px_var(--destructive),var(--shadow-card)]",
                  reorder.dragFrom === i && "opacity-40"
                )}
              >
                <div className="group/head relative flex items-center gap-1.5 border-b py-1.5 pr-2 pl-1 transition-colors duration-200 hover:bg-foreground/[0.04] data-[collapsed=true]:border-transparent" data-collapsed={isCollapsed}>
                  <DragHandle reorder={reorder} index={i} label={title} chip={detail ? `${title}: ${detail}` : title} disabled={readOnly} />
                  <button
                    type="button"
                    className="group/toggle flex min-w-0 flex-1 cursor-pointer items-center gap-2 self-stretch text-left text-sm outline-none after:absolute after:inset-0"
                    aria-expanded={!isCollapsed}
                    onClick={() => setCollapsed(prev => {
                      const next = new Set(prev);
                      if(next.has(key)) next.delete(key);
                      else next.add(key);
                      return next;
                    })}
                  >
                    <ChevronRightIcon className={cn("-mr-2 size-3.5 w-0 shrink-0 text-muted-foreground opacity-0 transition-[opacity,rotate,width,margin] duration-200 group-hover/head:mr-0 group-hover/head:w-3.5 group-hover/head:opacity-100 group-focus-visible/toggle:mr-0 group-focus-visible/toggle:w-3.5 group-focus-visible/toggle:opacity-100", !isCollapsed && "rotate-90")} />
                    {VariantIcon && <VariantIcon className="size-4 shrink-0 text-muted-foreground" />}
                    <span className="shrink-0 font-medium">{title}</span>
                    <ChangedInside path={itemPath} />
                    {detail && <span className="min-w-0 truncate text-muted-foreground">{detail}</span>}
                    {hasIssues && <span className="size-1.5 shrink-0 rounded-full bg-destructive" />}
                  </button>
                  {previewing && (
                    <Tip label="Show in preview (as last saved)">
                      <Button variant="ghost" size="icon-xs" className="relative z-10" aria-label="Show in preview" onClick={() => focusPreviewBlock(i, typeof (entry as { _key?: unknown } | null)?._key === "string" ? (entry as { _key: string })._key : undefined)}>
                        <LocateFixedIcon />
                      </Button>
                    </Tip>
                  )}
                  {controls}
                </div>
                <Collapse open={!isCollapsed}>
                  <div className="p-4">
                    <Field
                      bare
                      schema={variant ?? s.item}
                      name={String(i)}
                      path={itemPath}
                      value={entry}
                      issues={issues}
                      readOnly={readOnly}
                      doc={doc}
                      onChange={next => onChange(items.map((v, j) => (j === i ? next ?? null : v)))}
                    />
                  </div>
                </Collapse>
              </div>
            </motion.div>
          );
        })}
        {addButton}
      </div>
    </ListContext.Provider>
  );
}
