import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DocumentState } from "../../../handler/engine/index.ts";
import { isActionError } from "../../../actions/errors.ts";
import { collectionSchema, displayUser, documentTitle, formatDate, useAdmin } from "../context.tsx";
import { navigate } from "../router.tsx";
import type { FacePerson } from "../person.tsx";
import { useArrival } from "../delayed.tsx";
import { rowsOf, type Choice, type Row } from "./review-rows.ts";

/** Everything the review page knows and does: what changed, who chose what, and publishing or scheduling it. */
export function useReview(type: string, id: string) {
  const { cms, config, locale, session } = useAdmin();
  const queryClient = useQueryClient();
  const open = true;
  const permissions = session.permissions.types[type];
  const canPublish = Boolean(permissions?.publish && session.permissions.locales.includes(locale));
  const doc = useQuery({ queryKey: ["document", type, id, locale], queryFn: () => cms.actions.documents.get({ type, id, locale }), retry: false });
  const title = documentTitle(config, type, doc.data?.draft ?? doc.data?.published);
  const editorPath = `/content/${type}/${id}${location.search}`;

  useEffect(() => {
    document.title = `Review ${title}`;
  }, [title]);

  /** What publishing or discarding returns is the document as the editor shows it now. */
  function onDone(result: DocumentState) {
    queryClient.setQueryData(["document", type, id, locale], result);
    void queryClient.invalidateQueries({ queryKey: ["documents", type] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  }
  function onOpenChange(next: boolean) {
    if(!next) navigate(editorPath);
  }
  const changes = useQuery({
    queryKey: ["changes", type, id, locale],
    enabled: open,
    queryFn: () => cms.actions.documents.changes({ type, id, locale }),
    staleTime: 0,
    // A refetch mid-choice would move things under the cursor; it refetches on opening, and after a failed publish.
    refetchOnWindowFocus: false
  });
  // When publishing changes the page's address, offer to send the old one to the new.
  const canRedirect = canPublish && session.permissions.redirects === true;
  const suggestion = useQuery({
    queryKey: ["redirect-suggestion", type, id, locale],
    enabled: canRedirect,
    queryFn: async () => (await cms.actions.redirects.suggest({ type, id, locale })).suggestion,
    staleTime: 0,
    refetchOnWindowFocus: false
  });
  const [redirect, setRedirect] = useState(true);
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [choices, setChoices] = useState<Map<string, Choice>>(new Map());
  const [reopened, setReopened] = useState<Set<string>>(new Set());
  const [onlyChoices, setOnlyChoices] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // When it goes out: now, or at a time. The time is kept while you switch back and forth.
  const [mode, setMode] = useState<"now" | "later">("now");
  const [when, setWhen] = useState(() => toLocalInput(new Date(Date.now() + 24 * 3600 * 1000)));
  const publishButton = useRef<HTMLButtonElement>(null);
  const scheduled = mode === "later";

  function reset() {
    setUnticked(new Set());
    setChoices(new Map());
    setReopened(new Set());
  }

  useEffect(() => {
    if(!open) return;
    reset();
    setError(null);
    setMode("now");
    setOnlyChoices(false);
  }, [open]);

  // Already scheduled: start on that time, so changing it is one click away.
  const existing = doc.data?.schedules.find(item => item.action === "publish");
  const prefilled = useRef(false);
  useEffect(() => {
    if(prefilled.current || !existing) return;
    prefilled.current = true;
    setMode("later");
    setWhen(toLocalInput(new Date(existing.runAt)));
  }, [existing]);

  // The second click: once the changes are in, Enter publishes them.
  useEffect(() => {
    if(open && changes.data) requestAnimationFrame(() => publishButton.current?.focus());
  }, [open, changes.data]);

  const branches = changes.data?.branches ?? [];
  const names = new Map(branches.map(b => [b.owner, b.owner === session.user.sub ? "You" : b.name ?? displayUser(b.owner, session)]));
  function nameOf(owner: string) {
    return names.get(owner) ?? displayUser(owner, session);
  }
  /** Who a face shows. You get your own marker, which reads as "you" better than any initials. */
  function faceOf(owner: string): FacePerson {
    return { id: owner, name: nameOf(owner), self: owner === session.user.sub };
  }
  const schema = collectionSchema(config, type);
  const rows = useMemo(() => rowsOf(changes.data?.live ?? null, branches, Object.keys(schema.shape)), [changes.data, schema]);

  function included(row: Row): boolean {
    if(row.kind === "clean") return !unticked.has(row.id);
    const choice = choices.get(row.id);
    return choice !== undefined && choice !== "later";
  }

  const chosen = rows.filter(included);
  const owners = [...new Set(chosen.flatMap(row => row.entries.map(e => e.owner)))];
  const undecided = rows.filter(row => row.kind === "choice" && !choices.has(row.id)).length;
  const counted = chosen.length === 1 ? "1 change" : `${chosen.length} changes`;
  const missingValue = [...choices.values()].some(choice => typeof choice === "object" && "value" in choice && choice.value === "");
  const reason = chosen.length === 0 ? "Nothing selected" : missingValue ? "Type the value to publish" : null;

  /** What's ticked and chosen, as `documents.publish` and `documents.schedule` take it. */
  function selection() {
    const rowOf = new Map(rows.flatMap(row => row.entries.map(e => [`${e.owner}\u0000${e.change.path}`, row] as const)));
    const skip = branches.filter(b => owners.includes(b.owner)).flatMap(b => b.changes
      .filter(c => {
        const row = rowOf.get(`${b.owner}\u0000${c.path}`);
        return !row || !included(row);
      })
      .map(c => ({ owner: b.owner, path: c.path })));
    const resolve = chosen.filter(row => row.kind === "choice").map(row => ({ group: row.group!, ...(choices.get(row.id) as Exclude<Choice, "later">) }));
    return { branches: owners, skip, resolve };
  }

  async function publish() {
    const runAt = scheduled ? new Date(when).toISOString() : undefined;
    setBusy(true);
    setError(null);
    try {
      const withRedirect = suggestion.data && !suggestion.data.exists && redirect ? { redirect: true } : {};
      const result = runAt
        ? await cms.actions.documents.schedule({ type, id, locale, action: "publish", runAt, ...withRedirect, ...selection() })
        : await cms.actions.documents.publish({ type, id, locale, ...withRedirect, ...selection() });
      // Only a dry run answers `{ ok: true }`; this publishes.
      if("ok" in result) return;
      onDone(result);
      void queryClient.invalidateQueries({ queryKey: ["changes", type, id, locale] });
      void queryClient.invalidateQueries({ queryKey: ["redirects"] });
      void queryClient.invalidateQueries({ queryKey: ["redirect-suggestion", type, id, locale] });
      void queryClient.invalidateQueries({ queryKey: ["redirect-info", type, id, locale] });
      cms.toast(runAt ? `Scheduled ${counted} for ${formatDate(runAt)}` : `Published ${counted}`, { type: "success" });
      const made = (result as { redirect?: { from: string, to: string, created?: boolean, reason?: string } }).redirect;
      // A schedule only plans it: the redirect is made when the publish runs.
      if(made && runAt) cms.toast(`${made.from} will redirect to ${made.to} when it publishes`, { type: "success" });
      else if(made?.created) cms.toast(`Redirecting ${made.from} to ${made.to}`, { type: "success" });
      else if(made?.reason) cms.toast(`No redirect added: ${made.reason}`, { type: "info" });
      // Links to a section this page no longer has: published anyway, but say which.
      for(const warning of (result as { warnings?: string[] }).warnings ?? []) cms.toast(warning, { type: "error" });
      onOpenChange(false);
    } catch (failure) {
      // Someone saved or published meanwhile: show the changes as they are now.
      if(isActionError(failure) && failure.code === "CONFLICT") void changes.refetch().then(reset);
      setError(failure instanceof Error ? failure.message : "Couldn't publish");
    } finally {
      setBusy(false);
    }
  }

  async function discard(owner: string) {
    try {
      onDone(await cms.actions.documents.discardChanges({ type, id, locale, owner }));
      cms.toast(owner === session.user.sub ? "Discarded your changes" : `Discarded ${nameOf(owner)}'s changes`, { type: "success" });
      await changes.refetch();
      reset();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn't discard");
    }
  }

  function choose(row: Row, choice: Choice) {
    setChoices(prev => new Map(prev).set(row.id, choice));
    // Typing a value keeps the choices open; anything else settles the row.
    if(!(typeof choice === "object" && "value" in choice)) {
      setReopened(prev => {
        const next = new Set(prev);
        next.delete(row.id);
        return next;
      });
    }
  }

  const clean = rows.filter(row => row.kind === "clean");
  const allClean = clean.length > 0 && clean.every(row => !unticked.has(row.id));
  const shown = onlyChoices ? rows.filter(row => row.kind === "choice") : rows;
  const conflicts = rows.length - clean.length;

  const arrival = useArrival(!changes.isPending);
  function discardFor(owner: string) {
    return canPublish || owner === session.user.sub ? () => discard(owner) : undefined;
  }
  // What's waiting on a choice, by field name: "Title", "Title and Body".
  const waiting = rows.filter(row => row.kind === "choice" && !choices.has(row.id)).map(row => row.outer.label.at(-1) ?? "A field");
  const waitingNames = waiting.length <= 2 ? waiting.join(" and ") : `${waiting.slice(0, 2).join(", ")} and ${waiting.length - 2} more`;
  const leftOut = rows.length - chosen.length - undecided;

  return {
    locale,
    canPublish,
    canRedirect,
    title,
    editorPath,
    changes,
    suggestion,
    redirect,
    setRedirect,
    unticked,
    setUnticked,
    choices,
    reopened,
    setReopened,
    onlyChoices,
    setOnlyChoices,
    busy,
    error,
    mode,
    setMode,
    when,
    setWhen,
    publishButton,
    scheduled,
    existing,
    branches,
    nameOf,
    faceOf,
    rows,
    chosen,
    undecided,
    counted,
    reason,
    publish,
    choose,
    clean,
    allClean,
    shown,
    conflicts,
    arrival,
    discardFor,
    waiting,
    waitingNames,
    leftOut
  };
}

/** The review's snapshot, as its page and sidebar read it. */
export type Review = ReturnType<typeof useReview>;

function toLocalInput(date: Date): string {
  function pad(n: number) {
    return String(n).padStart(2, "0");
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
