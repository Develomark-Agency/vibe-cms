import { FolderIcon, FolderOpenIcon } from "lucide-react";
import { Kbd } from "../../components/ui/kbd.tsx";
import { cn } from "../../lib/utils.ts";
import { formatBytes } from "../pickers/index.tsx";
import { FileGlyph } from "./file-glyph.tsx";
import { nameOf } from "./folder-paths.ts";
import { describeBulk, itemKey, toBulk, type Item } from "./selection.tsx";

/** Takes the preview pane's place while several things are selected. */
export function SelectionSummary({ items }: { items: Item[] }) {
  const bulk = toBulk(items);
  const size = bulk.files.reduce((sum, f) => sum + f.size, 0);
  const images = items.filter((i): i is Extract<Item, { kind: "file" }> => i.kind === "file" && i.asset.mime.startsWith("image/")).slice(0, 4);
  const shown = items.slice(0, 8);
  return (
    <div className="flex flex-col gap-4 rounded-[18px] elevated p-2 pb-4">
      {/* 4px of well around 6px tiles: a 10px well, 8px inside the 18px card. */}
      <div className="grid aspect-[4/3] grid-cols-2 gap-1 overflow-hidden rounded-[10px] well p-1">
        {images.length > 0 ? images.map(i => (
          <img key={i.asset.id} src={i.asset.url} alt="" className={cn("size-full rounded-[6px] object-cover", images.length === 1 && "col-span-2 row-span-2", images.length === 3 && i === images[0] && "row-span-2")} />
        )) : (
          <div className="col-span-2 row-span-2 flex items-center justify-center text-muted-foreground"><FolderOpenIcon className="size-8" /></div>
        )}
      </div>
      <div className="flex flex-col gap-3 px-2">
        <div className="space-y-0.5">
          <p className="font-medium tabular-nums">{items.length} selected</p>
          <p className="text-xs text-muted-foreground">{describeBulk(bulk)}{bulk.files.length ? ` · ${formatBytes(size)}` : ""}</p>
        </div>
        <ul className="grid gap-0.5 text-sm">
          {shown.map(item => (
            <li key={itemKey(item)} className="flex min-w-0 items-center gap-2 px-1 py-0.5">
              {item.kind === "file" ? <FileGlyph asset={item.asset} className="size-4 rounded-[3px]" /> : <FolderIcon className="size-4 shrink-0 text-muted-foreground" />}
              <span className="truncate">{item.kind === "file" ? item.asset.filename : nameOf(item.path)}</span>
            </li>
          ))}
          {items.length > shown.length && <li className="px-1 text-xs text-muted-foreground">and {items.length - shown.length} more</li>}
        </ul>
        <p className="text-xs text-muted-foreground">Drag any of them to move them all. <Kbd>Esc</Kbd> clears.</p>
      </div>
    </div>
  );
}
