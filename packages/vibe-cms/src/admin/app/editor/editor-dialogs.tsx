import type { DocumentState } from "../../../handler/engine/index.ts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "../../components/ui/alert-dialog.tsx";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { formatRelative, localeName, useAdmin } from "../context.tsx";
import type { Busy } from "./use-editor-save.ts";

/** Asks before deleting a document, or one translation of it, and offers a redirect when a live page goes. */
export function DeleteDialog({ confirmDelete, setConfirmDelete, deleteClosed, title, isTranslationOnly, offerRedirect, redirectAfter, setRedirectAfter, redirectUrl, busy, remove }: {
  confirmDelete: boolean,
  setConfirmDelete(open: boolean): void,
  deleteClosed: { current: (() => void) | null },
  title: string,
  isTranslationOnly(): boolean,
  offerRedirect: boolean,
  redirectAfter: boolean,
  setRedirectAfter(on: boolean): void,
  redirectUrl: string | null | undefined,
  busy: Busy,
  remove(): Promise<void>
}) {
  const { locale } = useAdmin();
  return (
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
              Then set up a redirect from <code className="font-mono break-words">{redirectUrl}</code>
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
  );
}

/** Someone saved it elsewhere: load their version, or overwrite it with these edits. */
export function ConflictDialog({ conflict, setConflict, applyResult, save }: {
  conflict: DocumentState | null,
  setConflict(conflict: DocumentState | null): void,
  applyResult(result: DocumentState): void,
  save(options: { force: true }): Promise<unknown>
}) {
  return (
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
  );
}

/** Asks before throwing away your unpublished changes. */
export function DiscardDialog({ confirmDiscard, setConfirmDiscard, doc, busy, action }: {
  confirmDiscard: boolean,
  setConfirmDiscard(open: boolean): void,
  doc: DocumentState | undefined,
  busy: Busy,
  action(kind: "discard"): Promise<void>
}) {
  return (
    <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Discard your unpublished changes?</AlertDialogTitle>
          <AlertDialogDescription>
            Your copy goes back to {doc?.published ? "the live version" : "the newest copy"}. Other people's changes stay. This can't be undone.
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
  );
}
