import {
  CheckIcon,
  ChevronLeftIcon,
  CloudUploadIcon,
  EyeIcon,
  EyeOffIcon,
  ExternalLinkIcon,
  GitPullRequestArrowIcon,
  HistoryIcon,
  MoreHorizontalIcon,
  RotateCcwIcon,
  SaveIcon,
  Trash2Icon
} from "lucide-react";
import type { DocumentData } from "../../../schema/types.ts";
import type { DocumentState } from "../../../handler/engine/index.ts";
import type { DocumentSlotProps } from "../../index.ts";
import { Button } from "../../components/ui/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../components/ui/dropdown-menu.tsx";
import { Crossfade } from "../../components/crossfade.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip.tsx";
import { collectionLabel, displayUser, formatDate, formatRelative, localeName, useAdmin } from "../context.tsx";
import { showPreview } from "../preview.ts";
import { Link } from "../router.tsx";
import { StatusBadge } from "../status.tsx";
import { fillPreview } from "./fill-preview.ts";
import type { EditorForm } from "./use-editor-form.ts";
import type { Busy } from "./use-editor-save.ts";

/** The bar above the form: title and status, preview and history, Save and Review, and the more-actions menu. */
export function EditorHeader({ type, id, title, settings, status, dirty, value, baseline, setValue, doc, permissions, readOnly, busy, slotProps, save, startPublish, setUnpublishOpen, setConfirmDiscard, setConfirmDelete, isTranslationOnly }: {
  type: string,
  id: string | null,
  title: string,
  settings: EditorForm["settings"],
  status: DocumentState["status"] | null,
  dirty: boolean,
  value: DocumentData,
  baseline: EditorForm["baseline"],
  setValue: EditorForm["setValue"],
  doc: DocumentState | undefined,
  permissions: EditorForm["permissions"],
  readOnly: boolean,
  busy: Busy,
  slotProps: DocumentSlotProps,
  save(): Promise<unknown>,
  startPublish(): Promise<void>,
  setUnpublishOpen(open: boolean): void,
  setConfirmDiscard(open: boolean): void,
  setConfirmDelete(open: boolean): void,
  isTranslationOnly(): boolean
}) {
  const { cms, config, locale, plugins } = useAdmin();
  const actions = plugins.slots["document.actions"]!.filter(a => !a.types || a.types.includes(type));
  // The preview shows the saved draft; "View live page" the published one.
  const previewUrl = settings.preview && status && id ? fillPreview(settings.preview, doc?.draft ?? value, id, locale) : null;
  const liveUrl = settings.preview && doc?.published && id ? fillPreview(settings.preview, doc.published, id, locale) : null;

  return (
    <header className="sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b bg-background/95 px-4 py-2.5 backdrop-blur-md md:px-6">
      {!settings.singleton && (
        <Button variant="ghost" size="icon-sm" className="-ml-1.5 rounded-[8px] md:-ml-3.5" aria-label="Back" nativeButton={false} render={<Link to={`/content/${type}`} />}>
          <ChevronLeftIcon />
        </Button>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h1 className="truncate text-[15px] font-semibold">{id === null ? `New ${collectionLabel(config, type, false).toLowerCase()}` : title}</h1>
          <StatusBadge status={status} />
          {dirty && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        {previewUrl && (
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Preview" onClick={() => void showPreview(cms, previewUrl)}><EyeIcon /></Button>} />
            <TooltipContent>Preview saved draft</TooltipContent>
          </Tooltip>
        )}
        {id !== null && (
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="History" nativeButton={false} render={<Link to={`/content/${type}/${id}/history${location.search}`} />}><HistoryIcon /></Button>} />
            <TooltipContent>Version history</TooltipContent>
          </Tooltip>
        )}
        {actions.map(item => item.component ? <item.component key={item.id} {...slotProps} /> : (
          <Button key={item.id} variant="outline" size="sm" onClick={() => item.run?.(slotProps)}>{item.label}</Button>
        ))}
        {!readOnly && (
          <Button variant="outline" size="sm" onClick={() => void save()} disabled={busy !== null || (!dirty && id !== null)}>
            {busy === "save" ? <Spinner /> : <SaveIcon />} Save
          </Button>
        )}
        {/* A new document is all yours, so it publishes; otherwise this opens the review of everyone's changes, which publishes from there. */}
        {!readOnly && (permissions.publish || id !== null) && (
          <Button
            size="sm"
            onClick={() => void startPublish()}
            disabled={busy !== null || (status === "published" && !dirty)}
          >
            <Crossfade
              active={busy === "publish" ? "busy" : status === "published" && !dirty ? "published" : id === null ? "publish" : "review"}
              options={{
                publish: <><CloudUploadIcon /> Publish</>,
                review: <><GitPullRequestArrowIcon /> Review…</>,
                busy: <><Spinner /> {id === null ? "Publish" : "Review…"}</>,
                published: <><CheckIcon /> Published</>
              }}
            />
          </Button>
        )}
        {id !== null && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More actions"><MoreHorizontalIcon /></Button>} />
            <DropdownMenuContent align="end" className="w-64">
              <DocumentInfo doc={doc} />
              <DropdownMenuSeparator />
              {permissions.publish && !readOnly && status && status !== "draft" && (
                <DropdownMenuItem onClick={() => setUnpublishOpen(true)}><EyeOffIcon /> Unpublish…</DropdownMenuItem>
              )}
              {liveUrl && (
                <DropdownMenuItem render={<a href={liveUrl} target="_blank" rel="noreferrer" />}><ExternalLinkIcon /> View live page</DropdownMenuItem>
              )}
              {dirty && (
                <DropdownMenuItem onClick={() => setValue(baseline)}><RotateCcwIcon /> Discard unsaved edits</DropdownMenuItem>
              )}
              {doc?.mine && !readOnly && (
                <DropdownMenuItem onClick={() => setConfirmDiscard(true)}><RotateCcwIcon /> Discard my changes…</DropdownMenuItem>
              )}
              {permissions.delete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}>
                    <Trash2Icon /> {isTranslationOnly() ? `Delete ${localeName(locale)} translation` : "Delete"}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </header>
  );
}

function DocumentInfo({ doc }: { doc: DocumentState | undefined }) {
  const { session } = useAdmin();
  const rows: Array<[string, string]> = doc?.exists ? [
    ["Created", formatDate(doc.createdAt)],
    ["Last saved", `${formatRelative(doc.editedAt)} by ${displayUser(doc.updatedBy, session)}`],
    ["Published", doc.publishedAt ? formatDate(doc.publishedAt) : "Never"]
  ] : [["Status", "Not saved yet"]];
  return (
    <dl className="grid gap-1 px-1.5 py-1 text-xs">
      {rows.map(([label, text]) => (
        <div key={label} className="flex justify-between gap-3">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="truncate text-right">{text}</dd>
        </div>
      ))}
    </dl>
  );
}
