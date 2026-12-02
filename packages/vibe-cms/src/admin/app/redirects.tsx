import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightIcon, DownloadIcon, InfoIcon, PencilIcon, PlusIcon, SearchIcon, Trash2Icon, UploadIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../components/ui/dialog.tsx";
import { cn } from "../lib/utils.ts";
import { Input } from "../components/ui/input.tsx";
import { Label } from "../components/ui/label.tsx";
import { Spinner } from "../components/ui/spinner.tsx";
import { Switch } from "../components/ui/switch.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip.tsx";
import type { Redirect } from "../../handler/redirects.ts";
import { askConfirm } from "./confirm.tsx";
import { useAdmin } from "./context.tsx";
import { pagesType } from "../../config.ts";
import { parseCsv, stringifyCsv } from "./csv.ts";
import { variablesOf } from "../../redirects.ts";
import { Page, PageHeader } from "./page.tsx";
import { Link, navigate, pageSettled, useLocation } from "./router.tsx";

const PAGE = 50;
const STATUSES = [
  { value: 301, label: "301 Permanent" },
  { value: 302, label: "302 Temporary" },
  { value: 307, label: "307 Temporary, same method" },
  { value: 308, label: "308 Permanent, same method" }
];
const SOURCES = { manual: "Added by hand", "slug-change": "Address changed", trash: "Page deleted" } as const;

interface Draft {
  id: string | null,
  /** A page that was just deleted: the rule is tied to it, so restoring the page removes the rule. */
  deleted?: { id: string, type: string },
  locale?: string,
  from: string,
  to: string,
  status: number,
  keepQuery: boolean
}

const EMPTY: Draft = { id: null, from: "", to: "", status: 301, keepQuery: true };

/** Site → Redirects: where old paths go, served by the site's Worker before its own pages. */
export function RedirectsPage() {
  const { cms, config, site } = useAdmin();
  const pages = pagesType(config);
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<"" | keyof typeof SOURCES>("");
  const [limit, setLimit] = useState(PAGE);
  const [draft, setDraft] = useState<Draft | null>(null);
  // A dialog to open as soon as the page is ready: not while the page is still arriving, or over an empty list.
  const [arriving, setArriving] = useState<Draft | null>(null);
  const [skipped, setSkipped] = useState<Array<{ row: number, from: string, reason: string }> | null>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const location = useLocation();

  // Arriving from deleting a page: its address filled in, to say where visitors go instead.
  useEffect(() => {
    const from = location.search.get("from");
    if(!from) return;
    const [id, type] = [location.search.get("id"), location.search.get("type")];
    setArriving({ ...EMPTY, from, ...(id && type ? { deleted: { id, type } } : {}), locale: location.search.get("locale") ?? undefined });
    navigate("/redirects", { replace: true });
  }, [location.search]);

  useEffect(() => {
    document.title = `Redirects · ${site.name}`;
  }, [site.name]);
  // Typing searches a moment after you stop.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setLimit(PAGE);
    }, 200);
    return () => clearTimeout(timer);
  }, [search]);

  const list = useQuery({
    queryKey: ["redirects", query, source, limit],
    queryFn: () => cms.actions.redirects.list({ search: query || undefined, source: source || undefined, limit }),
    placeholderData: previous => previous
  });
  useEffect(() => {
    if(!arriving || !list.data) return;
    let cancelled = false;
    void pageSettled().then(() => {
      if(cancelled) return;
      setDraft(arriving);
      setArriving(null);
    });
    return () => {
      cancelled = true;
    };
  }, [arriving, list.data]);

  function refresh() {
    return queryClient.invalidateQueries({ queryKey: ["redirects"] });
  }

  const save = useMutation({
    mutationFn: async (value: Draft) => {
      const rule = { from: value.from.trim(), to: value.to.trim(), status: value.status as 301, keepQuery: value.keepQuery };
      return value.id
        ? cms.actions.redirects.update({ id: value.id, ...rule })
        : cms.actions.redirects.create({ ...rule, ...(value.deleted ? { deletedDocument: value.deleted, locale: value.locale } : {}) });
    },
    onSuccess(result) {
      setDraft(null);
      void refresh();
      toast.success(result.repointed ? `Saved. ${result.repointed} earlier ${result.repointed === 1 ? "redirect now goes" : "redirects now go"} straight to the new target.` : "Redirect saved");
      for(const warning of result.warnings) toast.warning(warning);
    },
    onError: error => toast.error((error as Error).message)
  });

  const resume = useMutation({
    mutationFn: (id: string) => cms.actions.redirects.resume({ id }),
    onSuccess: () => {
      void refresh();
      toast.success("Redirect turned back on");
    },
    onError: error => toast.error((error as Error).message)
  });

  const remove = useMutation({
    mutationFn: (id: string) => cms.actions.redirects.delete({ id }),
    onSuccess: () => {
      void refresh();
      toast.success("Redirect deleted");
    },
    onError: error => toast.error((error as Error).message)
  });

  const rows = list.data?.redirects ?? [];
  const total = list.data?.total ?? 0;
  const filtering = query !== "" || source !== "";

  async function exportCsv() {
    const all: Redirect[] = [];
    for(let offset = 0; ; offset += 200) {
      const page = await cms.actions.redirects.list({ limit: 200, offset });
      all.push(...page.redirects);
      if(all.length >= page.total || page.redirects.length === 0) break;
    }
    const csv = stringifyCsv([["from", "to", "status", "keepQuery"], ...all.map(r => [r.from, r.to, String(r.status), String(r.keepQuery)])], ",", true);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    link.download = "redirects.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  }

  const importCsv = useMutation({
    mutationFn: async (file: File) => {
      const [header, ...body] = parseCsv(await file.text(), ",").filter(row => row.some(cell => cell.trim()));
      // With a header row, columns are found by name; without one they're from, to, status.
      const named = header?.some(cell => /^(from|to|status|keepquery)$/i.test(cell.trim()));
      function column(name: string, fallback: number) {
        return named ? header!.findIndex(cell => cell.trim().toLowerCase() === name) : fallback;
      }
      const [from, to, status, keep] = [column("from", 0), column("to", 1), column("status", 2), column("keepquery", 3)];
      const data = named ? body : header ? [header, ...body] : body;
      const rules = data.map(row => {
        const code = Number(row[status]?.trim());
        return {
          from: row[from]?.trim() ?? "",
          to: row[to]?.trim() ?? "",
          ...(code ? { status: code as 301 } : {}),
          ...(row[keep]?.trim() ? { keepQuery: !/^(false|0|no)$/i.test(row[keep]!.trim()) } : {})
        };
      });
      let created = 0;
      const refused: Array<{ row: number, from: string, reason: string }> = [];
      for(let i = 0; i < rules.length; i += 1000) {
        const result = await cms.actions.redirects.import({ rows: rules.slice(i, i + 1000) });
        created += result.created;
        refused.push(...result.skipped.map(s => ({ ...s, row: s.row + i })));
      }
      return { created, refused };
    },
    onSuccess({ created, refused }) {
      void refresh();
      setSkipped(refused.length ? refused : null);
      toast.success(`Imported ${created} ${created === 1 ? "redirect" : "redirects"}${refused.length ? `, skipped ${refused.length}` : ""}`);
    },
    onError: error => toast.error((error as Error).message)
  });

  return (
    <Page>
      <PageHeader
        eyebrow="Settings"
        title="Redirects"
        summary="Send visitors from an old path to a new one. They apply before the site's own pages are looked up."
        actions={(
          <>
            <input ref={importInput} type="file" accept=".csv,text/csv" hidden onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if(file) importCsv.mutate(file);
            }} />
            <Button variant="ghost" size="sm" disabled={importCsv.isPending} onClick={() => importInput.current?.click()}>
              {importCsv.isPending ? <Spinner /> : <UploadIcon />} Import
            </Button>
            <Button variant="ghost" size="sm" disabled={total === 0 && !filtering} onClick={() => void exportCsv().catch(error => toast.error((error as Error).message))}><DownloadIcon /> Export</Button>
            <Button size="sm" onClick={() => setDraft(EMPTY)}><PlusIcon /> Add redirect</Button>
          </>
        )}
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1 sm:max-w-sm">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Search redirects" placeholder="Search paths" className="pl-8" value={search} onChange={event => setSearch(event.target.value)} />
        </div>
        <select
          aria-label="Filter by source"
          value={source}
          onChange={event => {
            setSource(event.target.value as typeof source);
            setLimit(PAGE);
          }}
          className="h-9 rounded-lg border bg-background px-2.5 text-sm"
        >
          <option value="">All sources</option>
          {Object.entries(SOURCES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>

      {skipped && (
        <section className="flex flex-col gap-2 rounded-[16px] elevated p-4 text-sm" aria-label="Skipped rows">
          <div className="flex items-center justify-between">
            <p className="font-medium">{skipped.length} {skipped.length === 1 ? "row" : "rows"} weren't imported</p>
            <Button variant="ghost" size="sm" onClick={() => setSkipped(null)}>Dismiss</Button>
          </div>
          <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto text-xs text-muted-foreground">
            {skipped.map(row => <li key={row.row}>Row {row.row}{row.from && <> (<code className="font-mono">{row.from}</code>)</>}: {row.reason}</li>)}
          </ul>
        </section>
      )}

      {!list.data ? (
        <div className="flex justify-center p-12"><Spinner className="size-5" /></div>
      ) : rows.length === 0 ? (
        <section className="rounded-[16px] elevated p-8 text-center text-sm text-muted-foreground">
          {filtering ? "No redirects match." : "No redirects yet."}
          {!filtering && !list.data.hasUrls && <p className="mt-2 text-xs">Content types don't have addresses the editor can work out yet, so renaming a page won't suggest one. Add <code className="font-mono">url</code> to a collection's settings, or use <code className="font-mono">pageSchema()</code>.</p>}
        </section>
      ) : (
        <section className="flex flex-col divide-y rounded-[16px] elevated" aria-label="Redirects">
          {rows.map(row => (
            <div key={row.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                  <code className="font-mono break-all">{row.from}</code>
                  <ArrowRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <code className={cn("font-mono break-all", row.pausedBy && "text-muted-foreground line-through decoration-foreground/30")}>{row.to}</code>
                  {row.pausedBy && <Badge variant="outline">Paused</Badge>}
                </p>
                {row.pausedBy && (
                  <p className="text-xs text-muted-foreground">
                    {pages
                      ? <>Paused while <Link to={`/content/${pages}/${row.pausedBy}`} className="underline underline-offset-2">a page</Link> lives at {row.from}. It works again if the page moves or is unpublished.</>
                      : <>Paused while a page lives at {row.from}.</>}
                  </p>
                )}
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <Badge variant="secondary">{row.status}</Badge>
                  <span>{row.hits} {row.hits === 1 ? "hit" : "hits"}{row.lastHitAt && ` · last ${new Date(row.lastHitAt).toLocaleDateString()}`}</span>
                  {row.source === "manual" ? null : row.source === "slug-change" && row.documentType && row.documentId ? (
                    <Link to={`/content/${row.documentType}/${row.documentId}${row.locale && row.locale !== config.defaultLocale ? `?locale=${row.locale}` : ""}`} className="underline underline-offset-2">{SOURCES[row.source]}: open the page</Link>
                  ) : (
                    <span>{SOURCES[row.source]}</span>
                  )}
                </p>
              </div>
              <div className="flex items-center gap-1">
                {row.pausedBy && (
                  <Button variant="ghost" size="sm" onClick={async () => {
                    if(await askConfirm({ title: `Turn the redirect from ${row.from} back on?`, description: `Visitors to ${row.from} will be sent to ${row.to} instead of seeing the page there.`, action: "Turn back on" })) resume.mutate(row.id);
                  }}>Turn back on</Button>
                )}
                <Button variant="ghost" size="icon-sm" aria-label={`Edit redirect from ${row.from}`} onClick={() => setDraft({ id: row.id, from: row.from, to: row.to, status: row.status, keepQuery: row.keepQuery })}><PencilIcon /></Button>
                <Button variant="ghost" size="icon-sm" aria-label={`Delete redirect from ${row.from}`} onClick={async () => {
                  if(await askConfirm({ title: `Delete the redirect from ${row.from}?`, description: "Visitors to that path get the site's own response again.", action: "Delete", destructive: true })) remove.mutate(row.id);
                }}><Trash2Icon /></Button>
              </div>
            </div>
          ))}
        </section>
      )}

      {list.data && rows.length < total && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" onClick={() => setLimit(limit + PAGE)}>Show more ({total - rows.length} left)</Button>
        </div>
      )}

      <Dialog open={draft !== null} onOpenChange={open => !open && setDraft(null)}>
        <DialogContent>
          {draft && (
            <form
              className="flex flex-col gap-5"
              onSubmit={event => {
                event.preventDefault();
                if(draft.from.trim() && draft.to.trim()) save.mutate(draft);
              }}
            >
              <DialogHeader>
                <DialogTitle className="flex items-center gap-1.5">
                  {draft.id ? "Edit redirect" : "Add redirect"}
                  <Tooltip>
                    <TooltipTrigger render={<button type="button" aria-label="How to write a redirect" className="text-muted-foreground transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:outline-none"><InfoIcon className="size-4" /></button>} />
                    <TooltipContent side="bottom" className="max-w-xs flex-col items-start gap-2 p-3 text-left">
                      <p className="font-medium">Patterns</p>
                      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-xs">
                        <dt><code className="font-mono">/blog/*</code></dt>
                        <dd className="opacity-80">Everything under /blog/. Use <code className="font-mono">*</code> in “To” for the rest of the path.</dd>
                        <dt><code className="font-mono">{"/items/{id}"}</code></dt>
                        <dd className="opacity-80">One named segment. Use <code className="font-mono">{"{id}"}</code> in “To”.</dd>
                        <dt><code className="font-mono">{"/place?town={name}"}</code></dt>
                        <dd className="opacity-80">A query parameter, which is used up in “To”.</dd>
                      </dl>
                    </TooltipContent>
                  </Tooltip>
                </DialogTitle>
                <DialogDescription>{draft.deleted ? "The page is in the trash. Choose where its visitors go; restoring the page removes this redirect." : "Send visitors from an old path to a new one."}</DialogDescription>
              </DialogHeader>
              <div className="flex flex-col gap-2">
                <Label htmlFor="redirect-from">From</Label>
                <Input id="redirect-from" autoFocus={!draft.from} placeholder="/old-page or /place?town={name}" value={draft.from} onChange={event => setDraft({ ...draft, from: event.target.value })} />
              </div>
              <div className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between gap-3">
                  <Label htmlFor="redirect-to">To</Label>
                  {variablesOf(draft.from).length > 0 && <span className="text-xs text-muted-foreground">Type <kbd className="font-mono">{"{"}</kbd> for variables</span>}
                </div>
                <TargetInput id="redirect-to" autoFocus={Boolean(draft.from) && !draft.id} value={draft.to} variables={variablesOf(draft.from)} from={draft.from} onChange={to => setDraft({ ...draft, to })} />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="redirect-status">Status</Label>
                <select id="redirect-status" value={draft.status} onChange={event => setDraft({ ...draft, status: Number(event.target.value) })} className="h-9 rounded-lg border bg-background px-2.5 text-sm">
                  {STATUSES.map(status => <option key={status.value} value={status.value}>{status.label}</option>)}
                </select>
              </div>
              <label className="flex items-center justify-between gap-4 text-sm">
                <span>Keep the query string<span className="block text-xs text-muted-foreground">/old?page=2 goes to /new?page=2</span></span>
                <Switch checked={draft.keepQuery} onCheckedChange={keepQuery => setDraft({ ...draft, keepQuery })} aria-label="Keep the query string" />
              </label>
              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
                <Button type="submit" disabled={!draft.from.trim() || !draft.to.trim() || save.isPending}>{save.isPending && <Spinner />} Save</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </Page>
  );
}

/**
 * The “to” field. With variables in “from” (`/hello/{a}/bye/{b}`), typing `{` lists them to pick from, they
 * can be inserted with a click, and an example shows what a visit becomes. Without any it's a plain input.
 */
function TargetInput({ id, value, variables, from, autoFocus, onChange }: { id: string, autoFocus?: boolean, value: string, variables: string[], from: string, onChange(value: string): void }) {
  const input = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(0);

  // An unfinished `{par` before the caret: what's typed so far picks from the variables.
  const open = /\{(\w*)$/.exec(value.slice(0, caret));
  const options = open ? variables.filter(name => name.startsWith(open[1]!)) : [];
  const showing = focused && !dismissed && options.length > 0;
  const unknown = variablesOf(value).filter(name => !variables.includes(name));

  function track(element: HTMLInputElement) {
    setCaret(element.selectionStart ?? element.value.length);
  }

  function place(start: number, end: number, text: string) {
    const next = value.slice(0, start) + text + value.slice(end);
    onChange(next);
    const position = start + text.length;
    setCaret(position);
    setDismissed(false);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(position, position);
    });
  }

  function pick(name: string) {
    if(!open) return;
    const start = caret - open[0].length;
    // A closing brace that was already typed isn't doubled.
    place(start, value[caret] === "}" ? caret + 1 : caret, `{${name}}`);
  }

  function example(text: string) {
    return text.replace(/\{(\w+)\}/g, (_, name: string) => name);
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Input
          id={id}
          ref={input}
          autoFocus={autoFocus}
          autoComplete="off"
          placeholder="/new-page or https://example.com/page"
          value={value}
          role={variables.length ? "combobox" : undefined}
          aria-expanded={variables.length ? showing : undefined}
          aria-autocomplete={variables.length ? "list" : undefined}
          onChange={event => {
            onChange(event.target.value);
            track(event.target);
            setDismissed(false);
            setActive(0);
          }}
          onSelect={event => track(event.currentTarget)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={event => {
            if(!showing) return;
            if(event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setActive((active + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
            } else if(event.key === "Enter" || event.key === "Tab") {
              event.preventDefault();
              pick(options[Math.min(active, options.length - 1)]!);
            } else if(event.key === "Escape") {
              // Closes the list, not the dialog.
              event.preventDefault();
              event.stopPropagation();
              setDismissed(true);
            }
          }}
        />
        {showing && (
          <ul role="listbox" aria-label="Variables" className="absolute top-full right-0 left-0 z-50 mt-1 overflow-hidden rounded-lg border bg-popover p-1 text-popover-foreground shadow-md">
            {options.map((name, index) => (
              // mousedown, not click: the input keeps focus, so the list doesn't close before the pick.
              <li key={name} role="option" aria-selected={index === active} onMouseDown={event => {
                event.preventDefault();
                pick(name);
              }} onMouseEnter={() => setActive(index)} className={cn("flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm", index === active && "bg-accent text-accent-foreground")}>
                <code className="font-mono">{`{${name}}`}</code>
                <span className="text-xs text-muted-foreground">from “from”</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {variables.length > 0 && (
        <div className="flex flex-col gap-2 text-xs text-muted-foreground">
          {unknown.length > 0 && <p className="text-destructive">{unknown.map(name => `{${name}}`).join(", ")} {unknown.length === 1 ? "isn't" : "aren't"} in “from”.</p>}
          {/* One labelled grid, so many or long names wrap among themselves and the labels stay put. */}
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1.5 rounded-lg bg-muted/50 px-3 py-2">
            <dt>Variables</dt>
            <dd className="flex min-w-0 flex-wrap gap-1">
              {variables.map(name => <code key={name} title={name} className="max-w-full min-w-0 rounded-md bg-muted px-1.5 py-0.5 font-mono break-all text-foreground">{name}</code>)}
            </dd>
            {value.trim() && unknown.length === 0 && (
              <>
                <dt>Visit</dt>
                <dd><code className="font-mono break-words text-foreground">{example(from)}</code></dd>
                <dt>Goes to</dt>
                <dd><code className="font-mono break-words text-foreground">{example(value)}</code></dd>
              </>
            )}
          </dl>
        </div>
      )}
    </div>
  );
}
