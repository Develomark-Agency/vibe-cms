import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { localeName, useAdmin } from "../context.tsx";
import { navigate, setNavigationBlocker } from "../router.tsx";
import type { EditorForm } from "./use-editor-form.ts";
import type { Busy } from "./use-editor-save.ts";

/** Deleting the document (or one translation), with an undo, and the redirect offered when a live page goes. */
export function useEditorDelete(type: string, id: string | null, form: EditorForm, handleError: (error: unknown) => void, setBusy: (busy: Busy) => void) {
  const { cms, config, locale, session } = useAdmin();
  const queryClient = useQueryClient();
  const { doc, permissions } = form;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [redirectAfter, setRedirectAfter] = useState(true);
  // Resolves when the delete dialog has finished closing, so the page doesn't change under it.
  const deleteClosed = useRef<(() => void) | null>(null);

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

  return { confirmDelete, setConfirmDelete, redirectAfter, setRedirectAfter, deleteClosed, urlInfo, offerRedirect, isTranslationOnly, remove };
}
