import { FileIcon, FilmIcon } from "lucide-react";
import type { Asset } from "../../index.ts";
import { cn } from "../../lib/utils.ts";

export function FileGlyph({ asset, className }: { asset: Asset, className?: string }) {
  if(asset.mime.startsWith("image/")) return <img src={asset.url} alt="" loading="lazy" draggable={false} className={cn("shrink-0 object-cover shadow-[0_0_0_1px_rgb(0_0_0/0.08)]", className)} />;
  const Icon = asset.mime.startsWith("video/") ? FilmIcon : FileIcon;
  return <span className={cn("flex shrink-0 items-center justify-center text-muted-foreground", className)}><Icon className="size-4" /></span>;
}
