import type { ReactNode } from "react";
import type { DocumentData } from "../../../schema/types.ts";
import { sharedContext } from "../context.tsx";

export const FormValueContext = sharedContext<DocumentData | null>("vibe-cms:form-value-context", null);
/** The document's live copy, or null when it isn't published: what fields compare against, like a page's current address. */
export const PublishedValueContext = sharedContext<DocumentData | null>("vibe-cms:published-value-context", null);

/** The document being edited, as fields read it: the form's value and the live copy. */
export function DocumentValues({ value, published, children }: { value: DocumentData | null, published: DocumentData | null, children: ReactNode }) {
  return (
    <FormValueContext.Provider value={value}>
      <PublishedValueContext.Provider value={published}>{children}</PublishedValueContext.Provider>
    </FormValueContext.Provider>
  );
}
