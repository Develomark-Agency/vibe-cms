import { FileIcon } from "lucide-react";
import type { Asset } from "../../index.ts";
import { cn } from "../../lib/utils.ts";
import type { Focal } from "./asset-labels.ts";

export function AssetPreview({ asset, focal, inherited, onFocal, className }: {
  asset: Asset,
  focal?: Focal,
  /** The marker shows a point that comes from elsewhere (the library's default, or the center), drawn hollow. */
  inherited?: boolean,
  onFocal?: (focal: Focal) => void,
  className?: string
}) {
  if(asset.mime.startsWith("image/")) {
    return (
      <div className={cn("relative", className)}>
        <img
          src={asset.url}
          alt=""
          draggable={false}
          className={cn("block max-h-64 w-full object-contain", onFocal && "cursor-crosshair")}
          onClick={event => {
            if(!onFocal) return;
            const rect = event.currentTarget.getBoundingClientRect();
            onFocal({
              x: Math.round(((event.clientX - rect.left) / rect.width) * 1000) / 1000,
              y: Math.round(((event.clientY - rect.top) / rect.height) * 1000) / 1000
            });
          }}
        />
        {focal && (
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,.4),0_2px_6px_rgba(0,0,0,.4)] transition-[left,top] duration-150 ease-out",
              inherited ? "border-dashed opacity-70" : "bg-white/30"
            )}
            style={{ left: `${focal.x * 100}%`, top: `${focal.y * 100}%` }}
          />
        )}
      </div>
    );
  }
  if(asset.mime.startsWith("video/")) return <video src={asset.url} controls className={cn("max-h-64 w-full", className)} />;
  return (
    <div className={cn("flex flex-col items-center gap-2 p-6 text-muted-foreground", className)}>
      <FileIcon className="size-8" />
      <span className="text-xs">{asset.mime}</span>
    </div>
  );
}
