import { useQuery } from "@tanstack/react-query";
import { CopyIcon, CrosshairIcon, FolderIcon, FolderOpenIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { hasMetadataSupport } from "../../../media/metadata.ts";
import type { Asset } from "../../index.ts";
import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { cn } from "../../lib/utils.ts";
import { ApiError } from "../client.ts";
import { formatDate, useAdmin } from "../context.tsx";
import { Delayed } from "../delayed.tsx";
import { UsageLink } from "../pages.tsx";
import { AssetPreview, CENTER, describeAsset, focalLabel, type Focal } from "../pickers/index.tsx";
import { assetTextKind, TextPreview } from "../text-file.tsx";
import { StoredMetadata } from "../upload-metadata.tsx";
import { nameOf } from "./folder-paths.ts";
import type { Library } from "./use-library.ts";

/**
 * Sticky beside the browser. Radii nest: an 18px card with 8px of padding
 * around the 10px preview well.
 */
export function PreviewPane({ id, folder, library, onMove, onEdit, onRename, onDeleted, onOpenFolder }: {
  id: string | null,
  folder: string | null,
  library: Library,
  onMove(asset: Asset): void,
  onEdit(asset: Asset): void,
  onRename(asset: Asset, filename: string): Promise<void>,
  onDeleted(asset: Asset, trash: string): void,
  onOpenFolder(path: string | null): void
}) {
  const { cms } = useAdmin();
  const detail = useQuery({
    queryKey: ["asset-detail", id],
    enabled: id !== null,
    queryFn: () => cms.actions.assets.get({ id: id! }),
    retry: false
  });
  const [filename, setFilename] = useState("");
  useEffect(() => {
    if(detail.data) setFilename(detail.data.filename);
  }, [detail.data?.filename]);
  // Shown while a new focal point saves, so the marker moves at once.
  const [pendingFocal, setPendingFocal] = useState<{ id: string, focal: Focal | null } | null>(null);

  if(!id || detail.isError) {
    const subfolders = library.childrenOf(folder).length;
    const files = folder ? library.folders.find(f => f.path === folder)?.files ?? 0 : null;
    return (
      <div className="flex flex-col items-center gap-3 rounded-[18px] elevated px-6 py-10 text-center">
        <div className="flex size-12 items-center justify-center rounded-[14px] well text-muted-foreground"><FolderOpenIcon className="size-5" /></div>
        <div className="space-y-1">
          <p className="font-medium">{folder ? nameOf(folder) : "All files"}</p>
          <p className="text-xs text-muted-foreground">
            {files !== null ? `${files} ${files === 1 ? "file" : "files"} · ` : ""}{subfolders} {subfolders === 1 ? "folder" : "folders"}
          </p>
        </div>
        <p className="text-sm text-balance text-muted-foreground">Select a file to preview it here.</p>
      </div>
    );
  }
  const asset = detail.data;
  if(!asset) return <div className="flex justify-center rounded-[18px] elevated p-10"><Delayed><Spinner /></Delayed></div>;
  const url = new URL(asset.url, location.href).href;

  const isImage = asset.mime.startsWith("image/");
  const focal = pendingFocal?.id === asset.id ? pendingFocal.focal ?? undefined : asset.meta.focal;

  async function saveFocal(next: Focal | null) {
    setPendingFocal({ id: asset!.id, focal: next });
    try {
      await cms.actions.assets.update({ id: asset!.id, focal: next });
      if(!next) cms.toast("Focal point reset to the center");
    } catch (error) {
      cms.toast(error instanceof ApiError ? error.message : "Couldn't save the focal point", { type: "error" });
    }
    library.refresh();
    await detail.refetch();
    setPendingFocal(null);
  }

  async function saveName() {
    const next = filename.trim();
    if(!next || next === asset!.filename) {
      setFilename(asset!.filename);
      return;
    }
    await onRename(asset!, next);
  }

  return (
    <div className="flex flex-col gap-4 rounded-[18px] elevated p-2 pb-4">
      {/* The checkerboard shows transparency in images; text gets a plain well. */}
      <div className={cn("overflow-hidden rounded-[10px] well", !assetTextKind(asset) && "bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px]")}>
        {assetTextKind(asset) ? <TextPreview asset={asset} /> : (
          <AssetPreview
            asset={asset}
            focal={isImage && (focal || library.canWrite) ? focal ?? CENTER : undefined}
            inherited={!focal}
            onFocal={isImage && library.canWrite ? next => void saveFocal(next) : undefined}
          />
        )}
      </div>
      <div className="flex flex-col gap-4 px-2">
        {assetTextKind(asset) && library.canWrite && (
          <Button variant="outline" onClick={() => onEdit(asset)}><PencilIcon /> Edit {assetTextKind(asset) === "csv" ? "table" : "text"}</Button>
        )}
        <div className="flex flex-col gap-1">
          <Input
            aria-label="File name"
            value={filename}
            readOnly={!library.canWrite}
            onChange={e => setFilename(e.target.value)}
            onBlur={() => void saveName()}
            onKeyDown={e => {
              if(e.key === "Enter") e.currentTarget.blur();
              if(e.key === "Escape") setFilename(asset.filename);
            }}
            className="h-8 font-medium"
          />
          <p className="px-1 text-xs text-muted-foreground">{describeAsset(asset)}</p>
        </div>

        {isImage && (
          <div className="flex flex-col gap-1">
            <div className="flex min-h-7 items-center justify-between gap-3">
              <h4 className="eyebrow px-1">Focal point</h4>
              {library.canWrite && (
                <Button variant="ghost" size="xs" disabled={!focal} onClick={() => void saveFocal(null)}>
                  <CrosshairIcon /> Reset to center
                </Button>
              )}
            </div>
            <p className="px-1 text-sm">{focalLabel(focal)}</p>
            <p className="px-1 text-xs text-pretty text-muted-foreground">
              {library.canWrite ? "Click the image to choose the part kept in view when it's cropped. " : ""}
              Every use of this image gets it, unless that use sets its own.
            </p>
          </div>
        )}

        <Row label="Folder">
          <div className="flex min-w-0 items-center gap-1">
            <button type="button" onClick={() => onOpenFolder(asset.folder)} className="flex min-w-0 items-center gap-1.5 rounded-[8px] px-1.5 py-1 text-sm hover:bg-foreground/[0.05]">
              <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{asset.folder ?? "All files"}</span>
            </button>
            {library.canWrite && <Button variant="ghost" size="xs" onClick={() => onMove(asset)}>Move</Button>}
          </div>
        </Row>
        <Row label="Uploaded"><span className="px-1.5 text-sm">{formatDate(asset.createdAt)}</span></Row>

        <div className="flex items-center gap-1.5">
          <Input readOnly value={url} className="h-8 font-mono text-xs" onFocus={e => e.target.select()} aria-label="File URL" />
          <Button variant="outline" size="icon" aria-label="Copy URL" onClick={() => {
            void navigator.clipboard.writeText(url);
            cms.toast("URL copied");
          }}><CopyIcon /></Button>
        </div>

        <div className="flex flex-col gap-1">
          <h4 className="eyebrow px-1">Used in</h4>
          {asset.usage.length === 0 ? <p className="px-1 text-sm text-muted-foreground">Not used by any document.</p> : (
            <ul className="-mx-0.5 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-0.5 text-sm">
              {asset.usage.map(u => <li key={`${u.id}/${u.locale}`}><UsageLink type={u.type} id={u.id} locale={u.locale} /></li>)}
            </ul>
          )}
        </div>

        {hasMetadataSupport(asset.mime) && (
          <div className="flex flex-col gap-1.5">
            <h4 className="eyebrow px-1">Metadata</h4>
            <div className="px-1">
              <StoredMetadata
                url={url}
                mime={asset.mime}
                canWrite={library.canWrite}
                onRemove={async () => {
                  try {
                    await cms.actions.assets.stripMetadata({ id: asset.id });
                    cms.toast("Removed location and camera details", { type: "success" });
                  } catch (error) {
                    cms.toast(error instanceof ApiError ? error.message : "Couldn't remove the details", { type: "error" });
                  }
                  library.refresh();
                  await detail.refetch();
                }}
              />
            </div>
          </div>
        )}

        {library.canDelete && (
          <Button
            variant="ghost"
            size="sm"
            className="w-fit text-destructive"
            disabled={asset.usage.length > 0}
            title={asset.usage.length > 0 ? "Remove it from those documents first" : undefined}
            onClick={async () => {
              const deleted = await library.deleteAsset(asset.id);
              if(deleted) onDeleted(asset, deleted.trash);
            }}
          >
            <Trash2Icon /> Delete file
          </Button>
        )}
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string, children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="eyebrow shrink-0 px-1">{label}</span>
      {children}
    </div>
  );
}
