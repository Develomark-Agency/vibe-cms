import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowDownIcon, ArrowUpIcon, ArrowUpRightIcon, ChevronDownIcon, ChevronUpIcon, FileTextIcon, GripVerticalIcon, PlusIcon, SearchIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";
import { Button } from "../components/ui/button.tsx";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../components/ui/empty.tsx";
import { Input } from "../components/ui/input.tsx";
import { Skeleton } from "../components/ui/skeleton.tsx";
import { Spinner } from "../components/ui/spinner.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table.tsx";
import { cn } from "../lib/utils.ts";
import { Delayed, useArrival } from "./delayed.tsx";
import { setDragChip } from "./drag-chip.ts";
import { collectionLabel, collectionSettings, displayUser, documentTitle, formatDate, formatRelative, localeName, titleField, useAdmin } from "./context.tsx";
import { EditorPage } from "./editor.tsx";
import { Marked, markTitle } from "./marked.tsx";
import { Page, PageHeader } from "./page.tsx";
import { Link, navigate, useLocation } from "./router.tsx";
import { StatusBadge, StatusDot, StatusIcon, statusLabel } from "./status.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip.tsx";
import { contentTypes } from "../../config.ts";
import { VARIABLES_TYPE } from "../../variables/schema.ts";

const PAGE = 25;

/** Position in a `.stagger` list (see styles.css). */
/** Who has unpublished changes to a listed document: "You and Bob". */
function PendingBy({ pending }: { pending: Array<{ owner: string, name: string | null }> | undefined }) {
  const { session } = useAdmin();
  if(!pending?.length) return null;
  const names = pending.map(p => (p.owner === session.user.sub ? "You" : p.name ?? displayUser(p.owner, session)));
  const shown = names.length > 2 ? `${names[0]} and ${names.length - 1} others` : names.join(" and ").replace(/ and You$/, " and you");
  return <span className="block truncate text-xs text-muted-foreground" title={`Unpublished changes: ${names.join(", ")}`}>{shown}</span>;
}

export function staggerIndex(i: number): CSSProperties {
  return { "--i": i } as CSSProperties;
}

export function useDebounced<T>(value: T, ms = 200): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

export function ListPage({ type }: { type: string }) {
  const { cms, config, locale, session, plugins, site } = useAdmin();
  const { search: params } = useLocation();
  const [search, setSearch] = useState("");
  const query = useDebounced(search);
  const page = Number(params.get("page") ?? 0);
  // A search ranks best matches first until a column is picked for it; clearing the search restores the table's sort.
  const [searchSort, setSearchSort] = useState<string | null>(null);
  useEffect(() => {
    if(!query.trim()) setSearchSort(null);
  }, [query]);
  const settings = collectionSettings(config, type);
  // An ordered collection lists in its order unless a column is picked.
  const sort = query.trim() ? searchSort ?? "" : params.get("sort") ?? (settings.ordered ? "$order" : "-$updatedAt");
  const label = collectionLabel(config, type);
  const titleKey = titleField(config, type);
  const canWrite = session.permissions.types[type]?.write;
  const columns = plugins.slots["list.columns"]!.filter(c => c.type === type);

  const list = useQuery({
    queryKey: ["documents", type, locale, query, page, sort],
    queryFn: () => cms.actions.documents.list({ type, locale, search: query || undefined, limit: PAGE, offset: page * PAGE, sort: sort || undefined }),
    placeholderData: keepPreviousData
  });
  const arrival = useArrival(!list.isLoading);
  const queryClient = useQueryClient();
  // Dragging works on the collection's own order, unfiltered: what's shown is then what the site gets.
  const canReorder = Boolean(settings.ordered && session.permissions.types[type]?.publish && sort === "$order" && !query.trim());
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const reorder = useMutation({
    mutationFn: (move: { id: string, before?: string, after?: string }) => cms.actions.documents.reorder({ type, ...move }),
    onMutate: async move => {
      const key = ["documents", type, locale, query, page, sort];
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<typeof list.data>(key);
      if(previous) {
        const moved = previous.docs.find(doc => doc.id === move.id)!;
        const rest = previous.docs.filter(doc => doc.id !== move.id);
        const at = rest.findIndex(doc => doc.id === (move.before ?? move.after)) + (move.after ? 1 : 0);
        queryClient.setQueryData(key, { ...previous, docs: [...rest.slice(0, at), moved, ...rest.slice(at)] });
      }
      return { key, previous };
    },
    onError: (error, _move, context) => {
      if(context?.previous) queryClient.setQueryData(context.key, context.previous);
      toast.error((error as Error).message);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["documents", type] })
  });

  /** Moves the row at `from` to sit at insertion index `to` among the shown rows. */
  function moveRow(from: number, to: number) {
    const docs = list.data?.docs ?? [];
    const id = docs[from]?.id;
    if(!id || to === from || to === from + 1) return;
    const others = docs.filter((_, i) => i !== from);
    const at = to > from ? to - 1 : to;
    const next = others[at];
    reorder.mutate(next ? { id, before: next.id } : { id, after: others[at - 1]!.id });
  }

  useEffect(() => {
    document.title = `${label} · ${site.name}`;
  }, [label, site.name]);

  // Singletons open their one document directly.
  useEffect(() => {
    if(!settings.singleton || !list.data) return;
    const only = list.data.docs[0];
    navigate(only ? `/content/${type}/${only.id}` : `/content/${type}/new`, { replace: true });
  }, [settings.singleton, list.data]);

  if(settings.singleton) return <Delayed><div className="flex justify-center p-16"><Spinner /></div></Delayed>;

  function setParam(key: string, value: string | null) {
    const next = new URLSearchParams(params);
    if(value === null) next.delete(key);
    else next.set(key, value);
    navigate(`/content/${type}?${next}`, { replace: true });
  }

  function sortBy(field: string) {
    const next = sort === `-${field}` ? field : `-${field}`;
    if(query.trim()) setSearchSort(next);
    else setParam("sort", next);
  }

  function SortHead({ field, children, className }: { field: string, children: string, className?: string }) {
    const active = sort.replace(/^-/, "") === field;
    return (
      <TableHead className={className}>
        <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => sortBy(field)}>
          {children}
          {active && (sort.startsWith("-") ? <ArrowDownIcon className="size-3" /> : <ArrowUpIcon className="size-3" />)}
        </button>
      </TableHead>
    );
  }

  const total = list.data?.total ?? 0;
  const all = list.data?.all ?? 0;
  // The search the shown rows answer, which lags typing while the next page loads.
  const matched = list.isPlaceholderData ? "" : query.trim();
  return (
    <Page>
      <PageHeader
        eyebrow={`Content${config.locales!.length > 1 ? ` · ${localeName(locale)}` : ""}`}
        title={label}
        summary={!list.data ? undefined : query.trim()
          ? `${total} of ${all} ${all === 1 ? "document" : "documents"}`
          : `${total} ${total === 1 ? "document" : "documents"}`}
        actions={<>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search" className="w-56 pl-8" aria-label={`Search ${label}`} />
          </div>
          {canWrite && (
            <Button nativeButton={false} render={<Link to={`/content/${type}/new`} />}>
              <PlusIcon /> New
            </Button>
          )}
        </>}
      />

      {list.isLoading ? (
        <Delayed><div className="space-y-2">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-11 w-full" />)}</div></Delayed>
      ) : list.isError ? (
        <p className="text-sm text-destructive">{(list.error as Error).message}</p>
      ) : total === 0 ? (
        <Empty className="rounded-[16px] well">
          <EmptyHeader>
            <EmptyMedia variant="icon"><FileTextIcon /></EmptyMedia>
            <EmptyTitle>{query ? "No matches" : `No ${label.toLowerCase()} yet`}</EmptyTitle>
            <EmptyDescription>{query ? "Try a different search." : canWrite ? "Create the first one." : "Nothing has been written here yet."}</EmptyDescription>
          </EmptyHeader>
          {canWrite && !query && (
            <EmptyContent>
              <Button nativeButton={false} render={<Link to={`/content/${type}/new`} />}><PlusIcon /> New {collectionLabel(config, type, false).toLowerCase()}</Button>
            </EmptyContent>
          )}
        </Empty>
      ) : (
        <div className={cn("overflow-hidden rounded-[16px] elevated transition-opacity", arrival, list.isPlaceholderData && "opacity-60")}>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent [&_th]:eyebrow [&_th]:h-9">
                {settings.ordered && (
                  <TableHead className="w-0 pr-0 pl-2">
                    <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => setParam("sort", null)} title="Back to the collection's order" aria-label="Sort in the collection's order">
                      #{sort === "$order" && <ArrowDownIcon className="size-3" />}
                    </button>
                  </TableHead>
                )}
                {titleKey ? <SortHead field={titleKey} className="pl-4">Title</SortHead> : <TableHead className="pl-4">Document</TableHead>}
                <TableHead>Status</TableHead>
                {columns.map(c => <TableHead key={c.id}>{c.label}</TableHead>)}
                <SortHead field="$updatedAt" className="w-40 pr-4 text-right">Updated</SortHead>
              </TableRow>
            </TableHeader>
            <TableBody className="stagger">
              {list.data!.docs.map((doc, i, docs) => (
                <TableRow
                  key={doc.id}
                  style={staggerIndex(i)}
                  className={cn(
                    "cursor-pointer",
                    dragFrom === i && "opacity-40",
                    // The drop line: above this row, or below the last.
                    dragFrom !== null && dropAt === i && dropAt !== dragFrom && dropAt !== dragFrom + 1 && "shadow-[inset_0_2px_0_var(--foreground)]",
                    dragFrom !== null && dropAt === docs.length && i === docs.length - 1 && dragFrom !== i && "shadow-[inset_0_-2px_0_var(--foreground)]"
                  )}
                  onClick={() => navigate(`/content/${type}/${doc.id}`)}
                  onDragOver={canReorder ? event => {
                    if(dragFrom === null) return;
                    event.preventDefault();
                    const rect = event.currentTarget.getBoundingClientRect();
                    setDropAt(event.clientY < rect.top + rect.height / 2 ? i : i + 1);
                  } : undefined}
                  onDrop={canReorder ? event => {
                    if(dragFrom === null || dropAt === null) return;
                    event.preventDefault();
                    moveRow(dragFrom, dropAt);
                    setDragFrom(null);
                    setDropAt(null);
                  } : undefined}
                >
                  {settings.ordered && (
                    <TableCell className="w-0 pr-0 pl-2" onClick={e => e.stopPropagation()}>
                      {canReorder ? (
                        <span className="flex items-center">
                          <button
                            type="button"
                            draggable
                            aria-label={`Drag to reorder ${documentTitle(config, type, doc)}`}
                            title="Drag to reorder"
                            onDragStart={event => {
                              setDragFrom(i);
                              event.dataTransfer.effectAllowed = "move";
                              event.dataTransfer.setData("application/x-vibe-document", doc.id);
                              setDragChip(event, documentTitle(config, type, doc));
                            }}
                            onDragEnd={() => {
                              setDragFrom(null);
                              setDropAt(null);
                            }}
                            className="flex size-6 cursor-grab items-center justify-center rounded-[6px] text-muted-foreground/50 hover:bg-foreground/[0.05] hover:text-muted-foreground active:cursor-grabbing"
                          >
                            <GripVerticalIcon className="size-3.5" />
                          </button>
                          {/* Keyboard and pointer alternatives to dragging, as arrays have. Within the page shown. */}
                          <Button variant="ghost" size="icon-xs" aria-label={`Move ${documentTitle(config, type, doc)} up`} title="Move up" disabled={i === 0 || reorder.isPending} onClick={() => moveRow(i, i - 1)}><ChevronUpIcon /></Button>
                          <Button variant="ghost" size="icon-xs" aria-label={`Move ${documentTitle(config, type, doc)} down`} title="Move down" disabled={i === docs.length - 1 || reorder.isPending} onClick={() => moveRow(i, i + 2)}><ChevronDownIcon /></Button>
                        </span>
                      ) : (
                        <span className="px-1 text-xs text-muted-foreground tabular-nums">{page * PAGE + i + 1}</span>
                      )}
                    </TableCell>
                  )}
                  <TableCell className="max-w-0 pl-4 font-medium">
                    <Link to={`/content/${type}/${doc.id}`} className="block truncate" onClick={e => e.stopPropagation()}>
                      {matched ? <Marked text={markTitle(documentTitle(config, type, doc), matched)} /> : documentTitle(config, type, doc)}
                    </Link>
                    {matched && list.data!.excerpts[doc.id] && <span className="block truncate text-xs font-normal text-muted-foreground"><Marked text={list.data!.excerpts[doc.id]!} /></span>}
                    {doc.$meta.locale !== locale && <span className="text-xs font-normal text-muted-foreground">Not translated · showing {localeName(doc.$meta.locale)}</span>}
                  </TableCell>
                  <TableCell className="w-48">
                    <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                      <StatusDot status={doc.$meta.status} />
                      {{ draft: "Draft", published: "Published", changed: "Changed" }[doc.$meta.status]}
                    </span>
                    <PendingBy pending={doc.$meta.pending} />
                  </TableCell>
                  {columns.map(c => <TableCell key={c.id}><c.component doc={doc} cms={cms} /></TableCell>)}
                  <TableCell className="pr-4 text-right text-sm text-muted-foreground" title={formatDate(doc.$meta.updatedAt)}>{formatRelative(doc.$meta.updatedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {total > PAGE && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{page * PAGE + 1}–{Math.min(total, (page + 1) * PAGE)} of {total}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setParam("page", String(page - 1))}>Previous</Button>
            <Button variant="outline" size="sm" disabled={(page + 1) * PAGE >= total} onClick={() => setParam("page", String(page + 1))}>Next</Button>
          </div>
        </div>
      )}
    </Page>
  );
}

export function DocumentRoute({ type, id }: { type: string, id: string }) {
  return <EditorPage key={`${type}/${id}`} type={type} id={id === "new" ? null : id} />;
}

/** The newest few documents and the total of each readable type: the dashboard's cards, and the navigation's counts. */
export function useTypeStats(types: string[], enabled = true) {
  const { cms, locale } = useAdmin();
  return useQuery({
    queryKey: ["dashboard", locale],
    enabled,
    queryFn: async () => Promise.all(types.map(async type => {
      const result = await cms.actions.documents.list({ type, locale, limit: 5 });
      return { type, ...result };
    }))
  });
}

/**
 * Column count (3 or 4) that leaves the fewest empty cells on the last row, so
 * a count like 9 is a clean 3×3 instead of 4 + 4 + 1. Ties go to more columns.
 */
function fillColumns(count: number): number {
  function empty(cols: number) {
    return (cols - (count % cols)) % cols;
  }
  return empty(4) <= empty(3) ? 4 : 3;
}

export function Dashboard() {
  const { config, session, site } = useAdmin();
  const types = contentTypes(config).filter(t => session.permissions.types[t]?.read);
  const stats = useTypeStats(types);
  useEffect(() => {
    document.title = site.name;
  }, [site.name]);
  const recent = (stats.data ?? [])
    .flatMap(s => s.docs.map(doc => ({ type: s.type, doc })))
    .sort((a, b) => b.doc.$meta.updatedAt.localeCompare(a.doc.$meta.updatedAt))
    .slice(0, 8);
  const writable = types.filter(t => session.permissions.types[t]?.write && !collectionSettings(config, t).singleton);
  const hour = new Date().getHours();
  const greeting = hour < 5 ? "Working late" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return (
    <Page className="gap-10">
      <PageHeader
        eyebrow={location.host}
        title={site.name}
        summary={`${greeting}${session.user.name ? `, ${session.user.name.split(" ")[0]}` : ""}.`}
        actions={writable.slice(0, 3).map(type => (
          <Button key={type} variant="outline" size="sm" nativeButton={false} render={<Link to={`/content/${type}/new`} />}>
            <PlusIcon /> {collectionLabel(config, type, false)}
          </Button>
        ))}
      />

      <VariableWarnings />

      <section className="flex flex-col gap-3">
        <h2 className="eyebrow">Content</h2>
        <div
          style={{ "--cols": `repeat(${fillColumns(types.length)}, minmax(0, 1fr))` } as CSSProperties}
          className="stagger grid grid-cols-2 gap-3 md:grid-cols-(--cols) max-md:[&>:last-child:nth-child(odd)]:col-span-2"
        >
          {types.map((type, i) => {
            const entry = stats.data?.find(s => s.type === type);
            const settings = collectionSettings(config, type);
            return (
              <Link
                key={type}
                to={`/content/${type}`}
                style={staggerIndex(i)}
                className="group/card relative flex flex-col gap-6 rounded-[16px] elevated p-5 transition-[box-shadow,scale,translate] duration-200 ease-out hover:-translate-y-px hover:shadow-(--shadow-raised-hover) active:translate-y-0 active:scale-[0.98]"
              >
                <span className="flex items-center justify-between text-sm text-muted-foreground">
                  {collectionLabel(config, type)}
                  <ArrowUpRightIcon className="size-4 opacity-0 transition-[opacity,translate] duration-200 group-hover/card:translate-x-0.5 group-hover/card:-translate-y-0.5 group-hover/card:opacity-100" />
                </span>
                <span className="text-3xl font-medium tracking-[-0.03em]">
                  {entry ? (settings.singleton ? (entry.total ? "Set" : "Not set") : entry.total) : <Delayed><Skeleton className="h-9 w-12" /></Delayed>}
                </span>
              </Link>
            );
          })}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="eyebrow">Recently edited</h2>
        <div className="stagger flex flex-col gap-0.5 rounded-[16px] elevated p-1">
          {stats.isLoading ? <Delayed><div className="p-6"><Spinner /></div></Delayed>
            : recent.length === 0 ? <p className="p-6 text-sm text-muted-foreground">Nothing yet. Pick a content type to start writing.</p>
              : recent.map(({ type, doc }, i) => (
                <Link
                  key={doc.id}
                  to={`/content/${type}/${doc.id}`}
                  style={staggerIndex(i)}
                  className="group/row flex items-center gap-3 rounded-[12px] px-3 py-2.5 text-sm transition-[background-color,scale] duration-150 hover:bg-foreground/[0.04] active:scale-[0.99]"
                >
                  <StatusDot status={doc.$meta.status} />
                  <span className="min-w-0 flex-1 truncate font-medium">{documentTitle(config, type, doc)}</span>
                  <span className="text-xs text-muted-foreground">{collectionLabel(config, type, false)}</span>
                  <span className="w-28 text-right text-xs text-muted-foreground">{formatRelative(doc.$meta.updatedAt)}</span>
                </Link>
              ))}
        </div>
      </section>
    </Page>
  );
}

/** Content that uses variables that don't exist (a typo, or one taken out of the config), and live fields a variable's value makes invalid. */
function VariableWarnings() {
  const { cms, config, session } = useAdmin();
  const readable = session.permissions.types[VARIABLES_TYPE]?.read ?? Object.values(session.permissions.types).some(type => type.read);
  const queryClient = useQueryClient();
  const usage = useQuery({ queryKey: ["variables-usage"], enabled: readable, staleTime: 30_000, queryFn: () => cms.actions.variables.usage({}) });
  const unknown = usage.data?.unknown ?? [];
  const problems = (usage.data?.problems ?? []).filter(problem => problem.live);
  // One fix per unknown key that has a close match: rename its uses (and stranded value) to it.
  const canRename = session.permissions.types[VARIABLES_TYPE]?.write ?? false;
  const renames = [...new Map(unknown.flatMap(row => (row.suggestion ? [[row.key, row.suggestion] as const] : []))).entries()];
  const rename = useMutation({
    mutationFn: (input: { from: string, to: string }) => cms.actions.variables.rename(input),
    onSuccess: (result, input) => {
      // Documents changed too, wherever they're listed.
      void queryClient.invalidateQueries();
      const n = result.changed.length;
      const message = `Changed ${input.from} to ${input.to} in ${n} ${n === 1 ? "document" : "documents"}`;
      if(result.skipped.length) toast.warning(message, { description: `${result.skipped.length} left as they were: ${result.skipped[0]!.title}: ${result.skipped[0]!.reason}${result.skipped.length > 1 ? ", …" : ""}` });
      else toast.success(message);
    },
    onError: error => toast.error((error as Error).message)
  });
  if(!unknown.length && !problems.length) return null;
  const documents = new Set([...unknown, ...problems].map(row => `${row.type}/${row.id}/${row.locale}`)).size;
  const keys = new Set(unknown.map(row => row.key)).size;
  const misfits = `${problems.length} ${problems.length === 1 ? "field doesn't" : "fields don't"} fit their variable's value`;
  const headline = unknown.length
    ? `${keys} unknown ${keys === 1 ? "variable" : "variables"} in ${documents} ${documents === 1 ? "document" : "documents"}${problems.length ? `, and ${misfits}` : ""}`
    : misfits;
  // Eight rows at most, unknown variables first.
  const shownUnknown = unknown.slice(0, 8);
  const shownProblems = problems.slice(0, 8 - shownUnknown.length);
  const more = unknown.length + problems.length - shownUnknown.length - shownProblems.length;
  function where(row: { type: string, locale: string, path: string }) {
    return `${collectionLabel(config, row.type, false)}${config.locales!.length > 1 ? ` · ${row.locale}` : ""}${row.path ? ` · ${row.path}` : ""}`;
  }
  return (
    <section className="flex flex-col gap-3 rounded-[16px] bg-amber-500/8 p-4 shadow-[inset_0_0_0_1px] shadow-amber-500/25" aria-label="Variable problems">
      <div className="flex items-start gap-2">
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-600" />
        <div>
          <h2 className="text-sm font-medium">{headline}</h2>
          <p className="text-xs text-muted-foreground">They show as empty (or their fallback) on the site until they're fixed.</p>
        </div>
      </div>
      {canRename && renames.length > 0 && (
        <ul className="flex flex-col gap-1.5" aria-label="Suggested fixes">
          {renames.map(([from, to]) => (
            <li key={from} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-background/60 px-3 py-2 text-sm">
              <span>
                Change <code className="font-mono text-destructive">{from}</code> to <code className="font-mono">{to}</code> everywhere
              </span>
              <Button size="sm" variant="outline" disabled={rename.isPending} onClick={() => rename.mutate({ from, to })}>
                {rename.isPending && rename.variables?.from === from ? <Spinner /> : null}
                Change
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ul className="flex flex-col gap-0.5">
        {shownUnknown.map(row => (
          <li key={`${row.type}/${row.id}/${row.locale}/${row.path}/${row.key}/${row.live}`}>
            <Link to={`/content/${row.type}/${row.id}?locale=${row.locale}`} className="flex items-baseline justify-between gap-3 rounded-[8px] px-2 py-1 text-sm hover:bg-foreground/[0.05]">
              <span className="min-w-0 truncate">
                <span className="font-medium">{row.title}</span>
                <span className="text-muted-foreground"> uses <code className="font-mono text-destructive">{row.key}</code>{row.suggestion ? <>. Did you mean <code className="font-mono">{row.suggestion}</code>?</> : null}{row.live ? "" : " (unpublished)"}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{where(row)}</span>
            </Link>
          </li>
        ))}
        {shownProblems.map(row => (
          <li key={`${row.type}/${row.id}/${row.locale}/${row.path}/${row.message}`}>
            <Link to={`/content/${row.type}/${row.id}?locale=${row.locale}`} className="flex items-baseline justify-between gap-3 rounded-[8px] px-2 py-1 text-sm hover:bg-foreground/[0.05]">
              <span className="min-w-0 truncate"><span className="font-medium">{row.title}</span> <span className="text-muted-foreground">{row.message}</span></span>
              <span className="shrink-0 text-xs text-muted-foreground">{where(row)}</span>
            </Link>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="text-xs text-muted-foreground">And {more} more.</p>}
    </section>
  );
}

export function UsageLink({ type, id, locale }: { type: string, id: string, locale: string }) {
  const { cms, config } = useAdmin();
  const doc = useQuery({
    queryKey: ["document", type, id, locale],
    queryFn: () => cms.actions.documents.get({ type, id, locale })
  });
  const title = doc.data ? documentTitle(config, type, doc.data.draft) : "…";
  const where = `${collectionLabel(config, type, false)}${config.locales!.length > 1 ? ` · ${localeName(locale)}` : ""}`;
  return (
    <Tooltip>
      <TooltipTrigger render={
        <Link to={`/content/${type}/${id}?locale=${locale}`} className="flex min-w-0 items-center gap-2 rounded-[8px] px-1.5 py-1 hover:bg-foreground/[0.05]">
          <StatusIcon status={doc.data?.status} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{title}</span>
            <span className="truncate text-xs text-muted-foreground">{collectionLabel(config, type, false)}{config.locales!.length > 1 ? ` · ${locale}` : ""}</span>
          </span>
        </Link>
      } />
      {/* The full title, which the row cuts off, with where it lives and its status. */}
      <TooltipContent side="left" className="max-w-72">
        <div className="flex flex-col gap-0.5">
          <p className="font-medium">{title}</p>
          <p className="opacity-70">{where}</p>
          {doc.data && (
            <p className="flex items-center gap-1.5 opacity-70">
              <StatusIcon status={doc.data.status} className="size-3" />
              {statusLabel(doc.data.status)}
            </p>
          )}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

export { StatusBadge };
