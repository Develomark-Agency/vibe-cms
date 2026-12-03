import { FileIcon, FilmIcon, FolderIcon } from "lucide-react";
import type { CSSProperties } from "react";
import type { Asset } from "../../index.ts";
import { cn } from "../../lib/utils.ts";
import { describeAsset } from "./asset-labels.ts";

export function AssetThumb({ asset, selected, onClick, style, folder, nav }: {
  asset: Asset,
  /** A row for the media library's arrow keys. */
  nav?: boolean,
  selected?: boolean,
  onClick?(event: React.MouseEvent): void,
  style?: CSSProperties,
  /** Shown above the details, e.g. where a search result lives. */
  folder?: string
}) {
  return (
    <button
      type="button"
      data-nav={nav ? "file" : undefined}
      onClick={onClick}
      style={style}
      className={cn(
        "group/thumb flex flex-col overflow-hidden rounded-[14px] elevated text-left transition-[box-shadow,scale] duration-150 hover:shadow-(--shadow-raised-hover) active:scale-[0.98] focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        selected && "shadow-[0_0_0_2px_var(--brand),var(--shadow-card)]"
      )}
    >
      <div className="flex aspect-[4/3] items-center justify-center overflow-hidden bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:12px_12px]">
        {asset.mime.startsWith("image/") ? (
          <img src={asset.url} alt="" loading="lazy" className="size-full object-cover transition-transform group-hover/thumb:scale-[1.03]" />
        ) : asset.mime.startsWith("video/") ? (
          <FilmIcon className="size-8 text-muted-foreground" />
        ) : (
          <FileIcon className="size-8 text-muted-foreground" />
        )}
      </div>
      <div className="min-w-0 px-2.5 py-2">
        <p className="truncate text-xs font-medium">{asset.filename}</p>
        {folder && <p className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground"><FolderIcon className="size-3 shrink-0" /><span className="truncate">{folder}</span></p>}
        <p className="truncate text-[11px] text-muted-foreground">{describeAsset(asset)}</p>
      </div>
    </button>
  );
}
