import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import type { DocumentState } from "../../../handler/engine/index.ts";
import { isActionError } from "../../../actions/errors.ts";
import { VARIABLES_ID, VARIABLES_TYPE } from "../../../variables/schema.ts";
import { ApiError } from "../client.ts";
import { useAdmin } from "../context.tsx";
import { navigate, setNavigationBlocker } from "../router.tsx";
import { VARIABLES_QUERY } from "../variables/index.tsx";
import type { EditorForm } from "./use-editor-form.ts";

/** What the editor is busy with. */
export type Busy = null | "save" | "publish" | "unpublish" | "discard" | "delete";

/** Saving, publishing (via the review), unpublishing and discarding, and what to do when the server says no. */
export function useEditorSave(type: string, id: string | null, form: EditorForm) {
  const { cms, locale } = useAdmin();
  const queryClient = useQueryClient();
  const { doc, value, setValue, loadedKey, setServerIssues, setShowIssues, clientIssues, blocking, isNewTranslation, dirty, canWriteLocale, permissions } = form;
  const [busy, setBusy] = useState<Busy>(null);
  const [conflict, setConflict] = useState<DocumentState | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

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

  return { busy, setBusy, conflict, setConflict, confirmDiscard, setConfirmDiscard, applyResult, handleError, save, startPublish, action };
}
