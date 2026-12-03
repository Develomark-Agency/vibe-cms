import { useEffect, useMemo } from "react";
import { changedBlocks } from "../../../changes/index.ts";
import { useAdmin } from "../context.tsx";
import { setEditorPage, setPreviewChanges } from "../preview.ts";
import { fillPreview } from "./fill-preview.ts";
import type { EditorForm } from "./use-editor-form.ts";

/** Points the preview window at this document's page, and outlines the blocks your saved copy changes. */
export function useSitePreview(id: string | null, form: EditorForm) {
  const { locale } = useAdmin();
  const { schema, settings, doc } = form;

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
}
