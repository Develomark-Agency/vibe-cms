import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { emptyValue, validate, type Issue } from "../../../schema/validate/index.ts";
import { deepEqual } from "../../../changes/index.ts";
import type { DocumentData } from "../../../schema/types.ts";
import { collectionSchema, collectionSettings, documentTitle, useAdmin } from "../context.tsx";
import { useArrival } from "../delayed.tsx";
import { sectionIssues } from "../../../sections.ts";
import { useSectionLinks } from "../section-links.tsx";
import { usePathIssues } from "../page-paths/index.tsx";
import { pagesType } from "../../../config.ts";
import { setNavigationBlocker } from "../router.tsx";
import { confirmLeave } from "../confirm.tsx";
import { useFieldChanges } from "../field-changes.tsx";
import { VARIABLES_TYPE } from "../../../variables/schema.ts";
import { readsVariables } from "../../../variables/index.ts";
import { useVariables } from "../variables/index.tsx";

/** The document being edited: what it was loaded as, what the form holds now, and what's wrong with it. */
export function useEditorForm(type: string, id: string | null) {
  const admin = useAdmin();
  const { cms, config, locale, session } = admin;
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

  return {
    schema,
    settings,
    permissions,
    canWriteLocale,
    doc,
    baseline,
    value,
    setValue,
    arrival,
    setServerIssues,
    setShowIssues,
    loadedKey,
    isNewTranslation,
    dirty,
    clientIssues,
    blocking,
    issues,
    attention,
    sectionLinks,
    title,
    fieldChanges
  };
}

/** The editor's form, as the hooks and components around it read it. */
export type EditorForm = ReturnType<typeof useEditorForm>;

function dedupe(issues: Issue[]): Issue[] {
  const seen = new Set<string>();
  return issues.filter(issue => {
    const key = `${issue.path.join(".")}:${issue.message}`;
    if(seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
