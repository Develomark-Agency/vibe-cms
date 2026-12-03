import { useQuery, useQueryClient } from "@tanstack/react-query";
import { applies } from "../../schema/conditions.ts";
import {
  CalendarClockIcon,
  CheckIcon,
  ChevronLeftIcon,
  CloudUploadIcon,
  EyeIcon,
  EyeOffIcon,
  ExternalLinkIcon,
  GitBranchIcon,
  GitPullRequestArrowIcon,
  HistoryIcon,
  LanguagesIcon,
  MoreHorizontalIcon,
  RotateCcwIcon,
  SaveIcon,
  Trash2Icon,
  TriangleAlertIcon,
  XIcon
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { emptyValue, validate, type Issue } from "../../schema/validate.ts";
import { changedBlocks, deepEqual } from "../../changes/index.ts";
import type { DocumentData } from "../../schema/types.ts";
import type { DocumentState } from "../../handler/engine/index.ts";
import type { DocumentSlotProps } from "../index.ts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "../components/ui/alert-dialog.tsx";
import { Button } from "../components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../components/ui/dialog.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../components/ui/dropdown-menu.tsx";
import { Input } from "../components/ui/input.tsx";
import { Checkbox } from "../components/ui/checkbox.tsx";
import { Kbd } from "../components/ui/kbd.tsx";
import { Crossfade } from "../components/crossfade.tsx";
import { Skeleton } from "../components/ui/skeleton.tsx";
import { Spinner } from "../components/ui/spinner.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip.tsx";
import { cn } from "../lib/utils.ts";
import { isActionError } from "../../actions/errors.ts";
import { ApiError } from "./client.ts";
import { Delayed, useArrival } from "./delayed.tsx";
import {
  collectionLabel,
  collectionSchema,
  collectionSettings,
  displayUser,
  documentTitle,
  formatDate,
  formatRelative,
  humanize,
  localeName,
  useAdmin
} from "./context.tsx";
import { DocumentValues, Field } from "./fields.tsx";
import { SectionLinksBanner, SectionLinksProvider, useSectionLinks } from "./section-links.tsx";
import { sectionIssues } from "../../sections.ts";
import { usePathIssues } from "./page-paths.tsx";
import { pagesType } from "../../config.ts";
import { setEditorPage, setPreviewChanges, showPreview } from "./preview.ts";
import { Link, navigate, setNavigationBlocker } from "./router.tsx";
import { askConfirm, confirmLeave } from "./confirm.tsx";
import { Segmented } from "./segmented.tsx";
import { StatusBadge, StatusDot } from "./status.tsx";
import { FieldChangesProvider, useFieldChanges } from "./field-changes.tsx";
import { VARIABLES_ID, VARIABLES_TYPE } from "../../variables/schema.ts";
import { readsVariables } from "../../variables/index.ts";
import { VARIABLES_QUERY, useVariables } from "./variables.tsx";
import type { AnySchema, OptionalSchema } from "../../schema/types.ts";
import type { ReactNode } from "react";

export type { DocumentState };

/** Fills `{field}`, `{id}` and `{locale}` in a collection's preview template. */
function fillPreview(template: string, doc: DocumentData, id: string, locale: string): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    if(key === "locale") return locale;
    if(key === "id") return id;
    const value = doc[key];
    // Slashes stay as they are, so a `{path}` placeholder can hold a whole path.
    return typeof value === "string" || typeof value === "number" ? encodeURIComponent(value).replaceAll("%2F", "/") : "";
  });
}

export function EditorPage({ type, id }: { type: string, id: string | null }) {
  const admin = useAdmin();
  const { cms, config, locale, session, plugins } = admin;
  const queryClient = useQueryClient();
  const schema = collectionSchema(config, type);
  const settings = collectionSettings(config, type);
  const permissions = session.permissions.types[type]!;
  const canWriteLocale = permissions.write && session.permissions.locales.includes(locale);

  const doc = useQuery({
    queryKey: ["document", type, id, locale],
    enabled: id !== null,
    queryFn: () => cms.actions.documents.get({ type, id: id!, locale }),
    retry: false
  });

  const baseline = useMemo<DocumentData | null>(() => {
    if(id === null) return emptyValue(schema) as DocumentData;
    if(!doc.data) return null;
    return doc.data.draft ?? doc.data.fallback ?? (emptyValue(schema) as DocumentData);
  }, [id, doc.data, schema]);

  const [value, setValue] = useState<DocumentData | null>(baseline);
  const arrival = useArrival(value !== null);
  const [serverIssues, setServerIssues] = useState<Issue[]>([]);
  const [showIssues, setShowIssues] = useState(false);
  const [busy, setBusy] = useState<null | "save" | "publish" | "unpublish" | "discard" | "delete">(null);
  const [conflict, setConflict] = useState<DocumentState | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [redirectAfter, setRedirectAfter] = useState(true);
  // Resolves when the delete dialog has finished closing, so the page doesn't change under it.
  const deleteClosed = useRef<(() => void) | null>(null);
  const [unpublishOpen, setUnpublishOpen] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const loadedKey = useRef<string | null>(null);

  // Reset the form when switching document or locale, not on every refetch.
  useEffect(() => {
    const key = `${type}/${id}/${locale}/${baseline ? "ready" : "loading"}`;
    if(loadedKey.current === key) return;
    loadedKey.current = key;
    setValue(baseline);
    setServerIssues(doc.data?.issues ?? []);
    // Problems other documents caused (a reference that no longer fits its `where`, an `exclusive` item taken) show on opening.
    setShowIssues(Boolean(doc.data?.issues?.length));
  }, [type, id, locale, baseline]);

  const isNewTranslation = Boolean(doc.data && !doc.data.exists);
  const dirty = value !== null && baseline !== null && (isNewTranslation || !deepEqual(value, baseline));
  const variables = useVariables();
  // Text is checked as it will read, variables filled in, like the server checks it.
  const clientIssues = useMemo(() => (value
    ? validate(schema, value, type === VARIABLES_TYPE ? {} : { text: (text, field) => (readsVariables(field) ? variables.resolver.text(text) : text) }).issues
    : []), [schema, value, type, variables.resolver]);
  // A page's path can't be one another page or collection uses: checked against the site's pages as you type.
  const pathIssues = usePathIssues(type === pagesType(config), value?.path, id, typeof doc.data?.published?.path === "string" ? doc.data.published.path : null);
  // Two blocks with one Section ID: shown on the later one as you type, like a taken path.
  const duplicateSections = useMemo(() => (value ? sectionIssues(schema, value) : []), [schema, value]);
  // What stops publishing here and now; the server checks it all again.
  const blocking = useMemo(() => [...clientIssues, ...pathIssues, ...duplicateSections], [clientIssues, pathIssues, duplicateSections]);
  // Server issues (missing references, unsuitable files) are cleared on the next edit.
  const issues = dedupe([...(showIssues ? [...clientIssues, ...serverIssues] : []), ...duplicateSections]);
  // The fields the banner counts: the path's own problems show in the field, so they're only counted here.
  const attention = showIssues ? new Set([...issues, ...pathIssues].map(issue => issue.path.join("."))).size : 0;
  // Links from other documents to this page's sections, and the ones this edit would break.
  const sectionLinks = useSectionLinks(type, id, schema, value, doc.data?.published ?? null);
  const title = documentTitle(config, type, value);

  // Other people's unpublished changes, for the markers next to the fields they touch.
  const othersPending = (doc.data?.pending ?? []).some(p => p.owner !== session.user.sub);
  const branchChanges = useQuery({
    queryKey: ["changes", type, id, locale],
    enabled: id !== null && othersPending,
    queryFn: () => cms.actions.documents.changes({ type, id: id!, locale })
  });
  const fieldChanges = useFieldChanges({
    schema,
    published: doc.data?.published ?? null,
    saved: doc.data?.draft ?? null,
    value,
    branches: othersPending ? branchChanges.data?.branches : undefined,
    me: session.user.sub
  });

  useEffect(() => {
    document.title = `${title} · ${admin.site.name}`;
  }, [title]);

  // Unsaved-changes guard, for in-app navigation and for leaving the page.
  useEffect(() => {
    if(!dirty) return;
    setNavigationBlocker(confirmLeave);
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      setNavigationBlocker(undefined);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [dirty]);

  function applyResult(result: DocumentState) {
    // A refetch already in flight would land after this and put the pre-save copy back as the baseline,
    // making a saved document look unsaved.
    void queryClient.cancelQueries({ queryKey: ["document", type, result.id, locale] });
    queryClient.setQueryData(["document", type, result.id, locale], result);
    void queryClient.invalidateQueries({ queryKey: ["documents", type] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    void queryClient.invalidateQueries({ queryKey: ["changes", type, result.id, locale] });
    // Chips everywhere show the variables' values: refresh them.
    if(type === VARIABLES_TYPE) {
      void queryClient.invalidateQueries({ queryKey: VARIABLES_QUERY });
      void queryClient.invalidateQueries({ queryKey: ["variables-usage"] });
    }
    loadedKey.current = `${type}/${result.id}/${locale}/ready`;
    setValue(result.draft);
    setServerIssues(result.issues ?? []);
  }

  function handleError(error: unknown) {
    if(isActionError(error)) {
      if(error.code === "CONFLICT" && error.data?.updatedAt !== undefined) {
        void cms.actions.documents.get({ type, id: id!, locale }).then(setConflict);
        return;
      }
      if((error.code === "BAD_REQUEST" || error.code === "UNPROCESSABLE_CONTENT") && error.data?.issues) {
        setServerIssues(error.data.issues);
        setShowIssues(true);
        cms.toast(error.message, { type: "error" });
        requestAnimationFrame(() => document.querySelector("[data-invalid]")?.scrollIntoView({ behavior: "smooth", block: "center" }));
        return;
      }
      if(error.code === "CONFLICT" && error.data?.references) {
        cms.toast(`${error.message}. Remove those references first.`, { type: "error" });
        return;
      }
      cms.toast(error.message, { type: "error" });
      return;
    }
    // A request that failed some other way: the network, a gateway, a route that isn't an action.
    if(error instanceof ApiError) {
      cms.toast(error.message, { type: "error" });
      return;
    }
    cms.toast("Something went wrong", { type: "error" });
    console.error(error);
  }

  /** Saves to your branch (and with `publish`, publishes just that). Resolves to the saved state, or null when it didn't save. */
  const save = useCallback(async (options: { publish?: boolean, force?: boolean } = {}): Promise<DocumentState | null> => {
    if(!value || busy) return null;
    if(options.publish) {
      setShowIssues(true);
      if(blocking.length) {
        cms.toast("Fix the highlighted fields before publishing", { type: "error" });
        requestAnimationFrame(() => document.querySelector("[data-invalid]")?.scrollIntoView({ behavior: "smooth", block: "center" }));
        return null;
      }
    }
    setBusy(options.publish ? "publish" : "save");
    try {
      let result: DocumentState;
      if(id === null) {
        result = await cms.actions.documents.create({ type, locale, data: value, publish: options.publish, ...(type === VARIABLES_TYPE ? { id: VARIABLES_ID } : {}) });
        applyResult(result);
        setNavigationBlocker(undefined);
        navigate(`/content/${type}/${result.id}${location.search}`, { replace: true });
      } else {
        result = await cms.actions.documents.update({
          type,
          id,
          locale,
          data: value,
          publish: options.publish,
          baseUpdatedAt: options.force || isNewTranslation ? undefined : doc.data?.updatedAt ?? undefined,
          baseVer: doc.data?.baseVer ?? undefined
        });
        applyResult(result);
      }
      cms.toast(options.publish ? "Published" : "Saved", { type: "success" });
      if(!options.publish && clientIssues.length) setShowIssues(true);
      return result;
    } catch (error) {
      handleError(error);
      return null;
    } finally {
      setBusy(null);
    }
  }, [value, busy, id, type, locale, doc.data, clientIssues, blocking, isNewTranslation]);

  /** Saves what's unsaved, then shows what publishing would do. A new document is all yours, so it publishes straight away. */
  async function startPublish() {
    if(id === null) return void save({ publish: true });
    setShowIssues(true);
    if(blocking.length) {
      cms.toast("Fix the highlighted fields before publishing", { type: "error" });
      requestAnimationFrame(() => document.querySelector("[data-invalid]")?.scrollIntoView({ behavior: "smooth", block: "center" }));
      return;
    }
    if(dirty && !(await save())) return;
    navigate(`/content/${type}/${id}/review${location.search}`);
  }

  async function action(kind: "unpublish" | "discard") {
    setBusy(kind);
    try {
      const result = await (kind === "unpublish" ? cms.actions.documents.unpublish : cms.actions.documents.discardChanges)({ type, id: id!, locale });
      applyResult(result);
      cms.toast(kind === "unpublish" ? "Unpublished" : "Discarded your changes", { type: "success" });
    } catch (error) {
      handleError(error);
    } finally {
      setBusy(null);
      setConfirmDiscard(false);
    }
  }

  async function remove() {
    setBusy("delete");
    try {
      const translation = isTranslationOnly();
      // Worked out before the page goes: afterwards the server can no longer say where it lived.
      const redirectFrom = !translation && offerRedirect && redirectAfter ? urlInfo.data?.url ?? null : null;
      const { trash } = await cms.actions.documents.delete({ type, id: id!, locale: translation ? locale : undefined });
      setNavigationBlocker(undefined);
      void queryClient.invalidateQueries({ queryKey: ["documents", type] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["trash"] });
      toast.success(translation ? `${localeName(locale)} translation moved to the trash` : "Moved to the trash", {
        duration: 6000,
        action: {
          label: "Undo",
          async onClick() {
            try {
              await cms.actions.trash.restore({ id: trash });
              void queryClient.invalidateQueries({ queryKey: ["documents", type] });
              void queryClient.invalidateQueries({ queryKey: ["document", type, id] });
              void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
              void queryClient.invalidateQueries({ queryKey: ["trash"] });
              if(!translation) navigate(`/content/${type}/${id}`);
            } catch (error) {
              handleError(error);
            }
          }
        }
      });
      if(translation) {
        void doc.refetch();
      } else {
        // The dialog fades out first; changing page under it looks like a glitch.
        const closed = new Promise<void>(resolve => (deleteClosed.current = resolve));
        setConfirmDelete(false);
        await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 400))]);
        // The Redirects page opens with this page's address filled in, to say where visitors go instead.
        navigate(redirectFrom ? `/redirects?${new URLSearchParams({ from: redirectFrom, id: id!, type, locale })}` : `/content/${type}`);
      }
    } catch (error) {
      handleError(error);
    } finally {
      setBusy(null);
      setConfirmDelete(false);
    }
  }

  // A live page that can be redirected somewhere when it goes.
  const urlInfo = useQuery({
    // Its own key: the review screen caches a different shape under `redirect-suggestion`.
    queryKey: ["redirect-info", type, id, locale],
    enabled: permissions.delete && session.permissions.redirects === true && Boolean(id && doc.data?.published),
    queryFn: () => cms.actions.redirects.suggest({ type, id: id!, locale }),
    staleTime: 0
  });
  const offerRedirect = urlInfo.data?.hasUrl === true && Boolean(urlInfo.data.url) && !isTranslationOnly();

  function isTranslationOnly() {
    return locale !== config.defaultLocale && (doc.data?.locales.length ?? 0) > 1;
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if((event.metaKey || event.ctrlKey) && event.key === "s") {
        event.preventDefault();
        if(!canWriteLocale) return;
        if(event.shiftKey && (permissions.publish || id !== null)) void startPublish();
        else void save();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save, canWriteLocale, dirty, clientIssues]);

  // This document's page on the site, as last saved, for a preview that follows the editor.
  const savedDraft = doc.data?.exists ? doc.data.draft : null;
  const sitePage = settings.preview && id && savedDraft ? fillPreview(settings.preview, savedDraft, id, locale) : null;
  useEffect(() => {
    setEditorPage(sitePage);
    return () => setEditorPage(null);
  }, [sitePage]);

  // What your saved copy changes on that page, against live, for the preview to outline.
  const pageChanges = useMemo(() => {
    if(!sitePage || !savedDraft || !doc.data?.mine) return null;
    const blocks = changedBlocks(schema, doc.data.published, savedDraft).map(({ index, key, kind }) => ({ index, key, kind }));
    return blocks.length ? { path: sitePage, blocks } : null;
  }, [sitePage, savedDraft, doc.data, schema]);
  const pageChangesKey = JSON.stringify(pageChanges);
  useEffect(() => {
    setPreviewChanges(pageChanges);
    return () => setPreviewChanges(null);
  }, [pageChangesKey]);

  if(id !== null && doc.isError) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 p-16 text-center">
        <TriangleAlertIcon className="size-8 text-muted-foreground" />
        <h1 className="text-lg font-semibold">{(doc.error as ApiError).status === 404 ? "Document not found" : "Couldn't load this document"}</h1>
        <p className="text-sm text-pretty text-muted-foreground">{(doc.error as ApiError).status === 404 ? "It may have been deleted, or the link may be wrong." : (doc.error as Error).message}</p>
        <Button variant="outline" nativeButton={false} render={<Link to={`/content/${type}`} />}>Back to {collectionLabel(config, type).toLowerCase()}</Button>
      </div>
    );
  }

  if(!value) {
    return (
      <div className="mx-auto w-full max-w-3xl space-y-6 p-8">
        <Delayed>
          <Skeleton className="h-8 w-1/2" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-32 w-full" />
        </Delayed>
      </div>
    );
  }

  const status = doc.data?.exists ? doc.data.status : null;
  const slotProps: DocumentSlotProps = { type, id, locale, value, status, cms };
  const actions = plugins.slots["document.actions"]!.filter(a => !a.types || a.types.includes(type));
  const panels = plugins.slots["document.sidebar"]!.filter(p => !p.types || p.types.includes(type));
  // The preview shows the saved draft; "View live page" the published one.
  const previewUrl = settings.preview && status && id ? fillPreview(settings.preview, doc.data?.draft ?? value, id, locale) : null;
  const liveUrl = settings.preview && doc.data?.published && id ? fillPreview(settings.preview, doc.data.published, id, locale) : null;
  const readOnly = !canWriteLocale;
  const others = (doc.data?.pending ?? []).filter(p => p.owner !== session.user.sub).map(p => p.name ?? displayUser(p.owner, session));

  return (
    <DocumentValues value={value} published={doc.data?.published ?? null}>
      <div className={cn("flex min-h-full flex-col", arrival)}>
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
                  <DocumentInfo doc={doc.data} />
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
                  {doc.data?.mine && !readOnly && (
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

        <div className="mx-auto grid w-full max-w-6xl flex-1 gap-8 px-4 py-6 md:px-8 lg:grid-cols-[minmax(0,1fr)_17rem]">
          <main className="flex min-w-0 flex-col gap-6">
            {config.locales!.length > 1 && id !== null && (
              <LocaleBar type={type} id={id} doc={doc.data} />
            )}
            {isNewTranslation && (
              <div className="flex items-start gap-3 rounded-[14px] bg-sky-500/8 p-3 text-sm shadow-[inset_0_0_0_1px] shadow-sky-500/20">
                <LanguagesIcon className="mt-0.5 size-4 text-sky-600" />
                <p>There's no {localeName(locale)} version yet. The form starts from the {localeName(config.defaultLocale!)} copy; saving creates the translation.</p>
              </div>
            )}
            {doc.data?.schedules.length ? <ScheduleBanner type={type} id={id!} doc={doc.data} onChange={applyResult} /> : null}
            {others.length > 0 && (
              <div className="flex items-start gap-3 rounded-[14px] well p-3 text-sm text-muted-foreground">
                <GitBranchIcon className="mt-0.5 size-4 shrink-0" />
                <p>
                  {others.length === 1 ? `${others[0]} also has` : others.length === 2 ? `${others[0]} and ${others[1]} also have` : `${others[0]}, ${others[1]} and ${others.length - 2} others also have`} unpublished changes.
                  {" "}You're editing your own copy{doc.data?.published ? " of the live version" : ""}.{" "}
                  <button type="button" className="text-foreground underline underline-offset-3" onClick={() => void startPublish()}>Review all changes</button>
                </p>
              </div>
            )}
            {readOnly && (
              <div className="rounded-[14px] well p-3 text-sm text-muted-foreground">
                {permissions.write ? `You can't edit the ${localeName(locale)} version.` : "You can view this document but not edit it."}
              </div>
            )}
            {attention > 0 && (
              <div className="flex items-start justify-between gap-3 rounded-[14px] bg-destructive/8 p-3 text-sm text-destructive shadow-[inset_0_0_0_1px] shadow-destructive/25">
                <div className="flex items-start gap-2">
                  <TriangleAlertIcon className="mt-0.5 size-4" />
                  <p>{attention === 1 ? "1 field needs attention" : `${attention} fields need attention`} before this can be published.</p>
                </div>
                <Button variant="ghost" size="icon-xs" aria-label="Hide" onClick={() => setShowIssues(false)}><XIcon /></Button>
              </div>
            )}
            <SectionLinksBanner value={sectionLinks} />
            <SectionLinksProvider value={sectionLinks}>
              <FieldChangesProvider value={fieldChanges}>
                <form className="flex flex-col gap-6" onSubmit={e => e.preventDefault()}>
                  {Object.entries(schema.shape).filter(([, field]) => applies(field, value)).map(([key, field]) => wrapVariable(type, key, field, value[key], (
                    <Field
                      key={key}
                      schema={field}
                      name={key}
                      path={[key]}
                      value={value[key]}
                      issues={issues}
                      readOnly={readOnly}
                      doc={{ type, id }}
                      onChange={next => {
                        setServerIssues([]);
                        setValue(prev => {
                          const copy = { ...prev };
                          if(next === undefined) delete copy[key];
                          else copy[key] = next;
                          return copy;
                        });
                      }}
                    />
                  )))}
                </form>
                {type === VARIABLES_TYPE && <BuiltinVariables />}
              </FieldChangesProvider>
            </SectionLinksProvider>
          </main>
          <aside className="flex flex-col gap-4">
            {panels.map(panel => (
              <section key={panel.id} className="rounded-[16px] elevated p-4">
                <h3 className="mb-2 text-sm font-medium">{panel.label}</h3>
                <panel.component {...slotProps} />
              </section>
            ))}
            {!readOnly && (
              <p className="hidden text-xs text-muted-foreground lg:block">
                <Kbd>⌘</Kbd> <Kbd>S</Kbd> to save, <Kbd>⌘</Kbd> <Kbd>⇧</Kbd> <Kbd>S</Kbd> to {id === null && permissions.publish ? "publish" : "review"}
              </p>
            )}
          </aside>
        </div>
      </div>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete} onOpenChangeComplete={open => !open && deleteClosed.current?.()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{isTranslationOnly() ? `Delete the ${localeName(locale)} translation?` : `Delete “${title}”?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {isTranslationOnly() ? "Other languages are kept." : "Every language version goes to the trash, with its history. Files it uses stay in the media library."} You can restore it from the trash.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {offerRedirect && (
            <label className="flex items-start gap-2 text-sm">
              <Checkbox className="mt-0.5" checked={redirectAfter} onCheckedChange={checked => setRedirectAfter(Boolean(checked))} />
              <span className="min-w-0">
                Then set up a redirect from <code className="font-mono break-words">{urlInfo.data?.url}</code>
                <span className="block text-xs text-muted-foreground">You choose where visitors go next. Restoring the page takes the redirect away.</span>
              </span>
            </label>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void remove()} disabled={busy === "delete"}>
              {busy === "delete" && <Spinner />} Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={conflict !== null} onOpenChange={open => !open && setConflict(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>You saved this somewhere else</AlertDialogTitle>
            <AlertDialogDescription>
              Your copy was saved {formatRelative(conflict?.updatedAt || null)} from another tab or an agent working as you. Load that version (losing these edits), or overwrite it with these.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => {
              if(conflict) applyResult(conflict);
              setConflict(null);
            }}>Load that version</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => {
              setConflict(null);
              void save({ force: true });
            }}>Overwrite</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard your unpublished changes?</AlertDialogTitle>
            <AlertDialogDescription>
              Your copy goes back to {doc.data?.published ? "the live version" : "the newest copy"}. Other people's changes stay. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void action("discard")} disabled={busy === "discard"}>
              {busy === "discard" && <Spinner />} Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {id !== null && (
        <>
          <UnpublishDialog open={unpublishOpen} onOpenChange={setUnpublishOpen} type={type} id={id} onDone={applyResult} onError={handleError} />
        </>
      )}
    </DocumentValues>
  );
}

function dedupe(issues: Issue[]): Issue[] {
  const seen = new Set<string>();
  return issues.filter(issue => {
    const key = `${issue.path.join(".")}:${issue.message}`;
    if(seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function LocaleBar({ type, id, doc }: { type: string, id: string, doc: DocumentState | undefined }) {
  const { config, locale, setLocale } = useAdmin();
  return (
    <Segmented
      label={`Language of this ${type} (${id})`}
      value={locale}
      onChange={setLocale}
      options={config.locales!.map(l => {
        const version = doc?.locales.find(v => v.locale === l);
        return {
          value: l,
          label: (
            <>
              {version ? <StatusDot status={version.status} /> : <span className="size-2 rounded-full border border-dashed border-muted-foreground/60" />}
              {localeName(l)}
              {l === config.defaultLocale && <span className="text-[11px] font-normal text-muted-foreground">default</span>}
            </>
          )
        };
      })}
    />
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

/**
 * What's scheduled for this document, above the form: when, which fields the publish carries (it was
 * captured when it was scheduled), and whether there are newer edits that aren't in it.
 */
function ScheduleBanner({ type, id, doc, onChange }: { type: string, id: string, doc: DocumentState, onChange(doc: DocumentState): void }) {
  const { cms, config, locale } = useAdmin();
  const schema = collectionSchema(config, type);
  const publish = doc.schedules.find(item => item.action === "publish");
  // The captured version, to say what it changes against live.
  const captured = useQuery({
    queryKey: ["scheduled-version", type, id, locale, publish?.ver],
    enabled: publish?.ver != null,
    queryFn: () => cms.actions.documents.version({ type, id, locale, ver: publish!.ver! }),
    staleTime: 60_000
  });
  const fields = captured.data
    ? Object.keys(schema.shape).filter(key => JSON.stringify(captured.data!.data[key]) !== JSON.stringify(doc.published?.[key])).map(key => schema.shape[key]!.label ?? humanize(key))
    : null;
  // Anyone's edits saved after it was captured aren't in it.
  const newer = captured.data?.createdAt ? doc.pending.some(person => person.updatedAt > captured.data!.createdAt!) : false;
  return (
    <section className="flex flex-col gap-2 rounded-[16px] bg-violet-500/8 p-4 shadow-[inset_0_0_0_1px] shadow-violet-500/20" aria-label="Scheduled">
      {doc.schedules.map(item => (
        <div key={item.action} className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="flex min-w-0 flex-1 items-center gap-2 text-sm">
            <CalendarClockIcon className="size-4 shrink-0 text-violet-700 dark:text-violet-300" />
            <span className="font-medium text-violet-700 dark:text-violet-300">
              Scheduled to {item.action === "publish" ? "publish" : "unpublish"} {formatDate(item.runAt)}
            </span>
            <span className="text-muted-foreground">{formatRelative(item.runAt)}</span>
          </p>
          <div className="flex items-center gap-1">
            {item.action === "publish" && (
              <Button variant="ghost" size="xs" nativeButton={false} render={<Link to={`/content/${type}/${id}/review${location.search}`} />}>Change…</Button>
            )}
            <Button variant="ghost" size="xs" onClick={async () => {
              const publishing = item.action === "publish";
              const ok = await askConfirm({
                title: `Cancel the scheduled ${publishing ? "publish" : "unpublish"}?`,
                description: publishing
                  ? `${fields?.length ? `${fields.join(", ")} won't` : "These changes won't"} go live on ${formatDate(item.runAt)}${item.redirect ? ", and the redirect won't be added" : ""}. Everyone's changes stay saved as unpublished changes, and you can schedule again from the review page.`
                  : `The page stays published on ${formatDate(item.runAt)}. You can schedule again from the ⋯ menu.`,
                action: "Cancel schedule",
                cancel: "Keep schedule",
                destructive: true
              });
              if(!ok) return;
              try {
                onChange(await cms.actions.documents.unschedule({ type, id, locale, action: item.action }));
                cms.toast("Schedule cancelled", { type: "success" });
              } catch (error) {
                cms.toast((error as Error).message, { type: "error" });
              }
            }}><XIcon /> Cancel schedule</Button>
          </div>
        </div>
      ))}
      {publish && fields && fields.length > 0 && <p className="text-sm text-muted-foreground">Publishes changes to {fields.join(", ")}.</p>}
      {publish?.redirect && <p className="text-sm text-muted-foreground">Also redirects the page's old address to its new one when it publishes.</p>}
      {publish && newer && <p className="text-sm text-amber-700 dark:text-amber-400">There are newer edits that aren't included. Change the schedule to capture them.</p>}
    </section>
  );
}

function toLocalInput(date: Date): string {
  function pad(n: number) {
    return String(n).padStart(2, "0");
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Taking a page off the site: now, or at a time. (Publishing, now or later, is decided on the review page.) */
function UnpublishDialog({ open, onOpenChange, type, id, onDone, onError }: {
  open: boolean,
  onOpenChange(open: boolean): void,
  type: string,
  id: string,
  onDone(doc: DocumentState): void,
  onError(error: unknown): void
}) {
  const { cms, locale } = useAdmin();
  const [mode, setMode] = useState<"now" | "later">("now");
  const [when, setWhen] = useState(() => toLocalInput(new Date(Date.now() + 24 * 3600 * 1000)));
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Unpublish</DialogTitle>
          <DialogDescription>The page comes off the site. Its changes and history are kept, and you can publish it again.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Segmented<"now" | "later"> label="When" value={mode} onChange={setMode} options={[{ value: "now", label: "Now" }, { value: "later", label: "At a time" }]} />
          {mode === "later" && (
            <label className="grid gap-1.5 text-sm font-medium">
              Date and time
              <Input type="datetime-local" value={when} onChange={event => setWhen(event.target.value)} />
            </label>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="destructive" disabled={busy || (mode === "later" && !when)} onClick={async () => {
            setBusy(true);
            try {
              if(mode === "now") {
                onDone(await cms.actions.documents.unpublish({ type, id, locale }));
                cms.toast("Unpublished", { type: "success" });
              } else {
                const runAt = new Date(when).toISOString();
                onDone(await cms.actions.documents.schedule({ type, id, locale, action: "unpublish", runAt }));
                cms.toast(`Scheduled to unpublish ${formatDate(runAt)}`, { type: "success" });
              }
              onOpenChange(false);
            } catch (error) {
              onError(error);
            } finally {
              setBusy(false);
            }
          }}>{busy && <Spinner />} {mode === "now" ? "Unpublish" : "Schedule unpublish"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// --- The Variables page ------------------------------------------------------------------

function wrapVariable(type: string, key: string, field: AnySchema, value: unknown, control: ReactNode): ReactNode {
  if(type !== VARIABLES_TYPE) return control;
  return <VariableField key={key} name={key} schema={field} value={value}>{control}</VariableField>;
}

function variableType(schema: AnySchema): string {
  const inner = schema.type === "optional" ? (schema as OptionalSchema).inner : schema;
  if(inner.type === "asset") return "file";
  if(inner.type === "text" && (inner as { format?: string }).format) return (inner as { format?: string }).format!;
  return inner.type;
}

function useVariableUsage() {
  const { cms } = useAdmin();
  return useQuery({ queryKey: ["variables-usage"], staleTime: 30_000, queryFn: () => cms.actions.variables.usage({}) });
}

function previewValue(value: unknown): string {
  if(value === null || value === undefined) return "";
  if(typeof value === "object") return "set";
  return String(value);
}

/** A variable on the Variables page: its key, its type and where it's used, around its usual field. */
function VariableField({ name, schema, value, children }: { name: string, schema: AnySchema, value: unknown, children: ReactNode }) {
  const { config, locale } = useAdmin();
  const usage = useVariableUsage();
  const { rows } = useVariables();
  const row = rows.find(r => r.key === name);
  const docs = new Set((usage.data?.uses ?? []).filter(use => use.key === name || use.key.startsWith(`${name}.`)).map(use => `${use.type}/${use.id}/${use.locale}`));
  const inherited = locale !== config.defaultLocale && (value === undefined || value === null || value === "") && row && "inherited" in row ? row.inherited : null;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <code className="rounded-[6px] bg-violet-500/10 px-1.5 py-0.5 font-mono text-[11px] text-violet-700 dark:text-violet-300">{name}</code>
        <span>{variableType(schema)}</span>
        <span aria-hidden>·</span>
        <span>{usage.isLoading ? "…" : docs.size === 0 ? "Not used yet" : `Used in ${docs.size} ${docs.size === 1 ? "document" : "documents"}`}</span>
      </div>
      {children}
      {inherited !== null && inherited !== undefined && (
        <p className="text-xs text-muted-foreground">Uses the {localeName(config.defaultLocale!)} value{typeof inherited === "object" ? "" : <>: <span className="font-medium text-foreground">{previewValue(inherited)}</span></>}. Set one here to change it in {localeName(locale)} only.</p>
      )}
    </div>
  );
}

/** The read-only `global.*` variables, with what they read as now. */
function BuiltinVariables() {
  const { rows } = useVariables();
  const builtins = rows.filter(row => row.builtin);
  if(!builtins.length) return null;
  return (
    <section className="mt-8 flex flex-col gap-3">
      <div>
        <h2 className="text-sm font-medium">Built in</h2>
        <p className="text-xs text-muted-foreground">Always there and set automatically. Use them like any other variable.</p>
      </div>
      <ul className="divide-y rounded-[14px] well">
        {builtins.map(row => (
          <li key={row.key} className="flex items-baseline justify-between gap-3 px-3 py-2 text-sm">
            <span className="min-w-0">
              <span className="block truncate">{row.label}</span>
              <code className="block truncate font-mono text-[11px] text-muted-foreground">{row.key}</code>
            </span>
            <span className="truncate text-muted-foreground">{row.text ?? previewValue(row.value)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
