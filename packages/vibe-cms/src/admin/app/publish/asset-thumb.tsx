import {
  ExternalLinkIcon,
  FileArchiveIcon,
  FileAudioIcon,
  FileIcon,
  FileTextIcon,
  FileVideoIcon,
  PlayIcon
} from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip.tsx";
import { cn } from "../../lib/utils.ts";
import { describeAsset, useAsset } from "../pickers/index.tsx";
import { Link } from "../router.tsx";
import { Quiet } from "./quiet.tsx";

function assetId(value: unknown): string | undefined {
  return typeof value === "object" && value !== null ? (value as { asset?: string }).asset : undefined;
}

export function AssetMini({ value }: { value: unknown }) {
  const asset = useAsset(assetId(value));
  if(!asset.data) return <span className="inline-block size-10 rounded-[8px] well align-middle" />;
  if(asset.data.mime.startsWith("image/")) return <img src={asset.data.url} alt={asset.data.filename} className="inline-block size-10 rounded-[8px] object-cover align-middle" />;
  return <span className="inline-flex items-center gap-1 align-middle"><FileGlyph mime={asset.data.mime} className="size-3.5" />{asset.data.filename}</span>;
}

/** An icon for a kind of file. */
function FileGlyph({ mime, className }: { mime: string, className?: string }) {
  const Icon = mime.startsWith("video/") ? FileVideoIcon
    : mime.startsWith("audio/") ? FileAudioIcon
      : mime === "application/pdf" || mime.startsWith("text/") ? FileTextIcon
        : /zip|tar|compressed/.test(mime) ? FileArchiveIcon : FileIcon;
  return <Icon className={cn("shrink-0 text-muted-foreground", className)} aria-hidden />;
}

/** "Blog/2024/…/brief-02.pdf": the start and the end, which say the most, with the middle left out. */
function middleTruncate(text: string, max = 48): string {
  if(text.length <= max) return text;
  const keep = max - 1;
  return `${text.slice(0, Math.ceil(keep * 0.4))}…${text.slice(text.length - Math.floor(keep * 0.6))}`;
}

/**
 * A file: a preview (the image, a video's first frame, or an icon for its kind) beside its name, kind
 * and size. Not a control itself, so it sits quietly inside a choice; the small link beside it opens the
 * file in the media library, and hovering that link shows where the file lives.
 */
/** `stretch`: fill the width, with the link at the far end, so files in a list of choices line up. */
export function AssetThumb({ value, stretch }: { value: unknown, stretch?: boolean }) {
  const asset = useAsset(assetId(value));
  if(value === undefined || value === null) return <Quiet>No file</Quiet>;
  if(!asset.data) return <span className="inline-block h-10 w-48 rounded-[8px] well" />;
  const file = asset.data;
  const tile = "relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-[7px] bg-background shadow-[0_0_0_1px] shadow-foreground/10";
  const path = file.folder ? `${file.folder}/${file.filename}` : file.filename;
  return (
    <span className={cn("flex min-w-0 items-center gap-2.5", stretch ? "w-full" : "max-w-80")}>
      {file.mime.startsWith("image/") ? (
        <img src={file.url} alt="" className={cn(tile, "object-cover")} />
      ) : file.mime.startsWith("video/") ? (
        <span className={cn(tile, "bg-black")}>
          <video src={`${file.url}#t=0.1`} preload="metadata" muted playsInline className="absolute inset-0 size-full object-cover" />
          <PlayIcon className="relative size-4 fill-white text-white drop-shadow" aria-hidden />
        </span>
      ) : (
        <span className={tile}><FileGlyph mime={file.mime} className="size-5" /></span>
      )}
      <span className={cn("flex min-w-0 flex-col", stretch && "flex-1")}>
        <span className="truncate text-sm">{file.filename}</span>
        <span className="truncate text-[11px] text-muted-foreground tabular-nums">{describeAsset(file)}</span>
      </span>
      <Tooltip>
        <TooltipTrigger render={
          <Link to={`/media?file=${encodeURIComponent(file.id)}`} target="_blank" rel="noreferrer"
            onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}
            aria-label={`Open ${file.filename} in the media library`}
            className="grid size-6 shrink-0 place-items-center rounded-[6px] text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground">
            <ExternalLinkIcon className="size-3.5" />
          </Link>
        } />
        <TooltipContent className="whitespace-nowrap">{middleTruncate(path)}</TooltipContent>
      </Tooltip>
    </span>
  );
}
