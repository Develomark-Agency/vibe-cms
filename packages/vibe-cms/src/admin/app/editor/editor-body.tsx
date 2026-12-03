import { GitBranchIcon, LanguagesIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { applies } from "../../../schema/conditions.ts";
import type { DocumentData } from "../../../schema/types.ts";
import type { DocumentState } from "../../../handler/engine/index.ts";
import type { DocumentSlotProps } from "../../index.ts";
import { VARIABLES_TYPE } from "../../../variables/schema.ts";
import { Button } from "../../components/ui/button.tsx";
import { Kbd } from "../../components/ui/kbd.tsx";
import { displayUser, localeName, useAdmin } from "../context.tsx";
import { Field } from "../fields/index.tsx";
import { SectionLinksBanner, SectionLinksProvider } from "../section-links.tsx";
import { FieldChangesProvider } from "../field-changes.tsx";
import { LocaleBar } from "./locale-bar.tsx";
import { ScheduleBanner } from "./schedule-banner.tsx";
import { BuiltinVariables, wrapVariable } from "./variable-fields.tsx";
import type { EditorForm } from "./use-editor-form.ts";

/** The form and what stands around it: language bar, notices, plugin panels and the shortcut hint. */
export function EditorBody({ type, id, schema, value, setValue, setServerIssues, setShowIssues, issues, attention, sectionLinks, fieldChanges, doc, permissions, readOnly, isNewTranslation, slotProps, applyResult, startPublish }: {
  type: string,
  id: string | null,
  schema: EditorForm["schema"],
  value: DocumentData,
  setValue: Dispatch<SetStateAction<DocumentData | null>>,
  setServerIssues: EditorForm["setServerIssues"],
  setShowIssues: EditorForm["setShowIssues"],
  issues: EditorForm["issues"],
  attention: number,
  sectionLinks: EditorForm["sectionLinks"],
  fieldChanges: EditorForm["fieldChanges"],
  doc: DocumentState | undefined,
  permissions: EditorForm["permissions"],
  readOnly: boolean,
  isNewTranslation: boolean,
  slotProps: DocumentSlotProps,
  applyResult(result: DocumentState): void,
  startPublish(): Promise<void>
}) {
  const { config, locale, session, plugins } = useAdmin();
  const panels = plugins.slots["document.sidebar"]!.filter(p => !p.types || p.types.includes(type));
  const others = (doc?.pending ?? []).filter(p => p.owner !== session.user.sub).map(p => p.name ?? displayUser(p.owner, session));

  return (
    <div className="mx-auto grid w-full max-w-6xl flex-1 gap-8 px-4 py-6 md:px-8 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <main className="flex min-w-0 flex-col gap-6">
        {config.locales!.length > 1 && id !== null && (
          <LocaleBar type={type} id={id} doc={doc} />
        )}
        {isNewTranslation && (
          <div className="flex items-start gap-3 rounded-[14px] bg-sky-500/8 p-3 text-sm shadow-[inset_0_0_0_1px] shadow-sky-500/20">
            <LanguagesIcon className="mt-0.5 size-4 text-sky-600" />
            <p>There's no {localeName(locale)} version yet. The form starts from the {localeName(config.defaultLocale!)} copy; saving creates the translation.</p>
          </div>
        )}
        {doc?.schedules.length ? <ScheduleBanner type={type} id={id!} doc={doc} onChange={applyResult} /> : null}
        {others.length > 0 && (
          <div className="flex items-start gap-3 rounded-[14px] well p-3 text-sm text-muted-foreground">
            <GitBranchIcon className="mt-0.5 size-4 shrink-0" />
            <p>
              {others.length === 1 ? `${others[0]} also has` : others.length === 2 ? `${others[0]} and ${others[1]} also have` : `${others[0]}, ${others[1]} and ${others.length - 2} others also have`} unpublished changes.
              {" "}You're editing your own copy{doc?.published ? " of the live version" : ""}.{" "}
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
  );
}
