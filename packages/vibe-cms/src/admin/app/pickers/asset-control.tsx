import { FileIcon, FilmIcon, ImageIcon, LibraryIcon, UploadIcon, XIcon } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";
import type { AssetPickerOptions } from "../../../media/index.ts";
import { applies } from "../../../schema/conditions.ts";
import type { AssetSchema, DocumentData } from "../../../schema/types.ts";
import type { Asset } from "../../index.ts";
import { Button } from "../../components/ui/button.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { cn } from "../../lib/utils.ts";
import { humanize } from "../context.tsx";
import { Field, fieldId } from "../fields/index.tsx";
import { Segmented } from "../segmented.tsx";
import { AssetPreview } from "./asset-preview.tsx";
import { CENTER, describeAsset, focalLabel, formatBytes, type Focal } from "./asset-labels.ts";
import { MediaLibraryDialog } from "./media-library-dialog.tsx";
import type { PickerProps } from "./picker-props.ts";
import { useAsset } from "./use-asset.ts";
import { useUpload } from "./use-upload.ts";

export function AssetControl({ schema, value, onChange, path, issues, readOnly, doc, optional, field, options }: PickerProps & { options: AssetPickerOptions }) {
  const s = schema as AssetSchema;
  const usage = value && typeof value === "object" ? value as DocumentData & { asset: string } : undefined;
  const asset = useAsset(usage?.asset);
  const { upload, uploading } = useUpload();
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  function choose(next: Asset) {
    const keep = { ...usage };
    delete keep.asset;
    onChange({ ...keep, asset: next.id });
  }

  async function handleFile(file: File | undefined) {
    if(!file) return;
    const uploaded = await upload(file, { type: doc.type, field: path.join("."), folder: s.folder });
    if(uploaded) choose(uploaded);
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    if(!readOnly) void handleFile(event.dataTransfer.files[0]);
  }

  // A use without its own focal point gets the image's default from the media library (or the center).
  const ownFocal = usage?.focal as Focal | undefined;
  const defaultFocal = asset.data?.meta.focal;
  const showFocal = Boolean(options.focal && asset.data?.mime.startsWith("image/"));
  const fieldEntries = Object.entries(s.fields).filter(([key, field]) => !(key === "focal" && options.focal) && applies(field, usage));

  return (
    <div className="flex flex-col gap-3">
      <input ref={fileInput} type="file" hidden accept={s.accept?.join(",")} onChange={e => {
        void handleFile(e.target.files?.[0]);
        e.target.value = "";
      }} />
      <div
        id={fieldId(path)}
        onDragOver={e => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "relative flex flex-col overflow-hidden rounded-[16px] well transition-shadow sm:flex-row",
          dragging && "shadow-[inset_0_0_0_2px_var(--brand)]",
          field.errors.length > 0 && "shadow-[inset_0_0_0_1px_var(--destructive),var(--shadow-well)]"
        )}
      >
        {usage ? (
          <>
            <div className="relative flex shrink-0 items-center justify-center bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px] sm:w-64">
              {asset.isLoading ? <div className="aspect-video w-full animate-pulse bg-muted" />
                : asset.data ? (
                  <AssetPreview
                    asset={asset.data}
                    focal={showFocal ? ownFocal ?? defaultFocal ?? CENTER : undefined}
                    inherited={!ownFocal}
                    onFocal={showFocal && !readOnly ? next => onChange({ ...usage, focal: next }) : undefined}
                  />
                ) : <div className="p-6 text-sm text-destructive">This file no longer exists</div>}
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{asset.data?.filename ?? usage.asset}</p>
                {asset.data && <p className="text-xs text-muted-foreground">{describeAsset(asset.data)}</p>}
                {showFocal && !readOnly && (
                  <div className="mt-2 flex flex-col gap-1.5">
                    <Segmented
                      label="Focal point"
                      value={ownFocal ? "own" : "default"}
                      options={[{ value: "default", label: "Library focal point" }, { value: "own", label: "Custom" }]}
                      onChange={mode => {
                        const copy = { ...usage };
                        if(mode === "own") copy.focal = { ...(defaultFocal ?? CENTER) };
                        else delete copy.focal;
                        onChange(copy);
                      }}
                    />
                    <p className="text-xs text-pretty text-muted-foreground">
                      {ownFocal
                        ? `${focalLabel(ownFocal)}, set just for this use. Click the image to move it.`
                        : `${focalLabel(defaultFocal)}, from the media library. Click the image to set a different one here.`}
                    </p>
                  </div>
                )}
              </div>
              {!readOnly && (
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()} disabled={uploading}>
                    {uploading ? <Spinner /> : <UploadIcon />} Replace
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setLibraryOpen(true)}><LibraryIcon /> Library</Button>
                  <Button size="sm" variant="ghost" onClick={() => onChange(undefined)} aria-label="Remove file"><XIcon /> Remove</Button>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex w-full flex-col items-center gap-3 px-4 py-8 text-center">
            <div className="flex size-10 items-center justify-center rounded-full raised">
              {s.accept?.every(a => a.startsWith("image/")) ? <ImageIcon className="size-4" /> : s.accept?.every(a => a.startsWith("video/")) ? <FilmIcon className="size-4" /> : <FileIcon className="size-4" />}
            </div>
            <div>
              <p className="text-sm font-medium">{readOnly ? "No file" : "Drop a file here"}</p>
              {!readOnly && <p className="text-xs text-muted-foreground">{acceptLabel(s)}</p>}
            </div>
            {!readOnly && (
              <div className="flex gap-2">
                <Button size="sm" onClick={() => fileInput.current?.click()} disabled={uploading}>{uploading ? <Spinner /> : <UploadIcon />} Upload</Button>
                <Button size="sm" variant="outline" onClick={() => setLibraryOpen(true)}><LibraryIcon /> Choose from library</Button>
              </div>
            )}
          </div>
        )}
      </div>
      {usage && fieldEntries.length > 0 && (
        <div className="flex flex-col gap-4 pl-1">
          {fieldEntries.map(([key, fieldSchema]) => (
            <Field
              key={key}
              schema={fieldSchema}
              name={key}
              path={[...path, key]}
              value={usage[key]}
              issues={issues}
              readOnly={readOnly}
              doc={doc}
              onChange={next => {
                const copy = { ...usage };
                if(next === undefined) delete copy[key];
                else copy[key] = next;
                onChange(copy);
              }}
            />
          ))}
        </div>
      )}
      <MediaLibraryDialog
        open={libraryOpen}
        onOpenChange={setLibraryOpen}
        accept={s.accept}
        folder={s.folder}
        onSelect={next => {
          choose(next);
          setLibraryOpen(false);
        }}
      />
      {optional ? null : null}
    </div>
  );
}

function acceptLabel(schema: AssetSchema): string {
  const parts: string[] = [];
  if(schema.accept?.length) {
    parts.push(schema.accept.map(a => (a.endsWith("/*") ? `${a.slice(0, -2)}s` : a.split("/")[1]?.toUpperCase() ?? a)).join(", "));
  }
  if(schema.maxSize) parts.push(`up to ${formatBytes(schema.maxSize)}`);
  return parts.length ? humanize(parts.join(" · ")) : "Any file";
}
