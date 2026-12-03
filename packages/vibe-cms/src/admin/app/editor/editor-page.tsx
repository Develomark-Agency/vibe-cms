import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { DocumentValues } from "../fields/index.tsx";
import type { DocumentSlotProps } from "../../index.ts";
import { Button } from "../../components/ui/button.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { cn } from "../../lib/utils.ts";
import type { ApiError } from "../client.ts";
import { Delayed } from "../delayed.tsx";
import { collectionLabel, useAdmin } from "../context.tsx";
import { Link } from "../router.tsx";
import { ConflictDialog, DeleteDialog, DiscardDialog } from "./editor-dialogs.tsx";
import { EditorBody } from "./editor-body.tsx";
import { EditorHeader } from "./editor-header.tsx";
import { UnpublishDialog } from "./unpublish-dialog.tsx";
import { useEditorDelete } from "./use-editor-delete.ts";
import { useEditorForm } from "./use-editor-form.ts";
import { useEditorSave } from "./use-editor-save.ts";
import { useSitePreview } from "./use-site-preview.ts";

export function EditorPage({ type, id }: { type: string, id: string | null }) {
  const { cms, config, locale } = useAdmin();
  const form = useEditorForm(type, id);
  const { settings, permissions, canWriteLocale, doc, baseline, value, setValue, arrival, setServerIssues, setShowIssues, isNewTranslation, dirty, issues, attention, sectionLinks, title, fieldChanges } = form;
  const { busy, setBusy, conflict, setConflict, confirmDiscard, setConfirmDiscard, applyResult, handleError, save, startPublish, action } = useEditorSave(type, id, form);
  const { confirmDelete, setConfirmDelete, redirectAfter, setRedirectAfter, deleteClosed, urlInfo, offerRedirect, isTranslationOnly, remove } = useEditorDelete(type, id, form, handleError, setBusy);
  const [unpublishOpen, setUnpublishOpen] = useState(false);
  useSitePreview(id, form);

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
  const readOnly = !canWriteLocale;

  return (
    <DocumentValues value={value} published={doc.data?.published ?? null}>
      <div className={cn("flex min-h-full flex-col", arrival)}>
        <EditorHeader
          type={type}
          id={id}
          title={title}
          settings={settings}
          status={status}
          dirty={dirty}
          value={value}
          baseline={baseline}
          setValue={setValue}
          doc={doc.data}
          permissions={permissions}
          readOnly={readOnly}
          busy={busy}
          slotProps={slotProps}
          save={save}
          startPublish={startPublish}
          setUnpublishOpen={setUnpublishOpen}
          setConfirmDiscard={setConfirmDiscard}
          setConfirmDelete={setConfirmDelete}
          isTranslationOnly={isTranslationOnly}
        />
        <EditorBody
          type={type}
          id={id}
          schema={form.schema}
          value={value}
          setValue={setValue}
          setServerIssues={setServerIssues}
          setShowIssues={setShowIssues}
          issues={issues}
          attention={attention}
          sectionLinks={sectionLinks}
          fieldChanges={fieldChanges}
          doc={doc.data}
          permissions={permissions}
          readOnly={readOnly}
          isNewTranslation={isNewTranslation}
          slotProps={slotProps}
          applyResult={applyResult}
          startPublish={startPublish}
        />
      </div>

      <DeleteDialog
        confirmDelete={confirmDelete}
        setConfirmDelete={setConfirmDelete}
        deleteClosed={deleteClosed}
        title={title}
        isTranslationOnly={isTranslationOnly}
        offerRedirect={offerRedirect}
        redirectAfter={redirectAfter}
        setRedirectAfter={setRedirectAfter}
        redirectUrl={urlInfo.data?.url}
        busy={busy}
        remove={remove}
      />
      <ConflictDialog conflict={conflict} setConflict={setConflict} applyResult={applyResult} save={save} />
      <DiscardDialog confirmDiscard={confirmDiscard} setConfirmDiscard={setConfirmDiscard} doc={doc.data} busy={busy} action={action} />

      {id !== null && (
        <>
          <UnpublishDialog open={unpublishOpen} onOpenChange={setUnpublishOpen} type={type} id={id} onDone={applyResult} onError={handleError} />
        </>
      )}
    </DocumentValues>
  );
}
