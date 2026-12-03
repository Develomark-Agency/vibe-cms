import type { Asset } from "../../index.ts";
import { staggerIndex } from "../pages.tsx";
import { AssetThumb } from "../pickers/index.tsx";
import { PickBox, usePick, type Item } from "./selection.tsx";

export function GridFile({ asset, index, selected, onSelect, onOpen, caption }: {
  asset: Asset,
  index: number,
  selected: boolean,
  onSelect(): void,
  onOpen?(): void,
  caption?: string
}) {
  const item: Item = { kind: "file", asset };
  const { key, picked, selection } = usePick(item);
  return (
    <div data-pick={key} {...selection.drag(item)} onDoubleClick={onOpen} style={staggerIndex(index)} className="group/pick relative grid gap-1">
      <AssetThumb asset={asset} nav selected={picked || (selected && !selection.multi)} onClick={event => selection.click(item, event, onSelect)} />
      {/* 8px into the 14px thumbnail corner: a 6px checkbox corner. */}
      <PickBox item={item} className="absolute top-2 left-2 z-10 rounded-[6px] shadow-[0_1px_3px_rgb(0_0_0/0.3)]" />
      {caption && <span className="truncate px-1 text-[11px] text-muted-foreground">{caption}</span>}
    </div>
  );
}
