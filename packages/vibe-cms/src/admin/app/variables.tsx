import { useQueries, useQuery } from "@tanstack/react-query";
import type React from "react";
import { mergeAttributes, Node, NodeViewWrapper, ReactNodeViewRenderer, type Editor, type JSONContent, type NodeViewProps } from "@tiptap/react";
import { AtSignIcon, PlusIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import type { AnySchema, EnumSchema, NumberSchema, OptionalSchema } from "../../schema/types.ts";
import {
  escapeText,
  findVariable,
  formatDefaults,
  formatterRegistry,
  parseTemplate,
  serializeUse,
  VARIABLES_TYPE,
  VariableResolver,
  type FormatStep,
  type RegisteredFormatter,
  type ValueKind,
  type VariableInfo,
  type VariableUse,
  variableList
} from "../../variables/index.ts";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select.tsx";
import { Switch } from "../components/ui/switch.tsx";
import { cn } from "../lib/utils.ts";
import { humanize, localeName, useAdmin } from "./context.tsx";

// --- Where popups may go ------------------------------------------------------------

/**
 * The part of the page a popup may cover: the scrolling content panel below its sticky header, so a
 * popup never sits over the navigation bars or the page header. The window when there's no panel.
 */
export function contentBounds(): { collisionBoundary?: Element, collisionPadding: { top: number, right: number, bottom: number, left: number }, visible(rect: DOMRect): boolean } {
  const root = document.querySelector<HTMLElement>("[data-scroll-root]");
  if(!root) return { collisionPadding: { top: 8, right: 8, bottom: 8, left: 8 }, visible: () => true };
  const box = root.getBoundingClientRect();
  const header = [...root.querySelectorAll<HTMLElement>("header")].find(el => getComputedStyle(el).position === "sticky");
  const covered = header ? Math.max(0, header.getBoundingClientRect().bottom - box.top) : 0;
  return {
    collisionBoundary: root,
    collisionPadding: { top: covered + 8, right: 8, bottom: 8, left: 8 },
    visible: rect => rect.bottom > box.top + covered && rect.top < box.bottom
  };
}

/** `contentBounds` for a `PopoverContent`; only worked out while it's open. */
export function popoverBounds(open: boolean): { collisionBoundary?: Element, collisionPadding?: { top: number, right: number, bottom: number, left: number } } {
  if(!open) return {};
  const { collisionBoundary, collisionPadding } = contentBounds();
  return { collisionBoundary, collisionPadding };
}

/**
 * Closes a button's popup once the button scrolls out of the content panel (under the page header or
 * off the bottom), instead of leaving the popup floating with nothing to point at.
 */
export function useCloseOffscreen(open: boolean, close: () => void): React.RefObject<HTMLElement | null> {
  const trigger = useRef<HTMLElement | null>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if(!open) return;
    function check() {
      const el = trigger.current;
      if(el && !contentBounds().visible(el.getBoundingClientRect())) closeRef.current();
    }
    addEventListener("scroll", check, true);
    return () => removeEventListener("scroll", check, true);
  }, [open]);
  return trigger;
}

/** Popup classes that keep it inside the room it has, scrolling its list instead of the page. */
const FITTED = "max-h-(--available-height) min-h-0";

// --- Values --------------------------------------------------------------------------

type Listing = Awaited<ReturnType<ReturnType<typeof useAdmin>["cms"]["actions"]["variables"]["list"]>>;
export type VariableRow = Listing["variables"][number];

/** What the editor knows about the site's variables in the locale being edited: values, and how to show a use. */
export interface VariablesState {
  /** Whether the config declares any (the built-ins are always there). */
  enabled: boolean,
  list: VariableInfo[],
  rows: VariableRow[],
  resolver: VariableResolver,
  loading: boolean
}

/** The values a listing gives, by top-level key (a translation's include what it inherits). */
function rowValues(rows: VariableRow[]): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for(const row of rows) if(!row.builtin && !row.key.includes(".") && row.value !== null) values[row.key] = row.value;
  return values;
}

/** A resolver for each of the site's languages, with that language's values and formatting: for previews. */
function useLocaleResolvers(): Map<string, VariableResolver> {
  const { cms, config, site } = useAdmin();
  const locales = config.locales ?? [];
  const listings = useQueries({
    queries: locales.map(loc => ({ queryKey: ["variables", loc], staleTime: 30_000, queryFn: () => cms.actions.variables.list({ locale: loc }) }))
  });
  const data = listings.map(listing => listing.data);
  return useMemo(() => new Map(locales.map((loc, i) => [
    loc,
    new VariableResolver(config, rowValues(data[i]?.variables ?? []) as never, { locale: loc, siteName: site.name, ...formatDefaults(config) })
  ])), [config, site.name, ...data]);
}

/** The site's variables with your working copy's values, for chips, menus and bound fields. */
export function useVariables(): VariablesState {
  const { cms, config, locale, site, session } = useAdmin();
  const readable = session.permissions.types[VARIABLES_TYPE]?.read ?? Object.values(session.permissions.types).some(type => type.read);
  const listing = useQuery({
    queryKey: ["variables", locale],
    enabled: readable,
    staleTime: 30_000,
    queryFn: () => cms.actions.variables.list({ locale })
  });
  return useMemo(() => {
    const rows = listing.data?.variables ?? [];
    const resolver = new VariableResolver(config, rowValues(rows) as never, { locale, siteName: site.name, ...formatDefaults(config) });
    return {
      enabled: Boolean(config.schemas[VARIABLES_TYPE]),
      list: variableList(config),
      rows,
      resolver,
      loading: listing.isLoading
    };
  }, [listing.data, config, locale, site.name]);
}

/** Invalidate after the variables document changes, so chips show the new values. */
export const VARIABLES_QUERY = ["variables"];

// --- The chip ------------------------------------------------------------------------

function formatterLabel(config: Parameters<typeof formatterRegistry>[0], step: FormatStep): string {
  const formatter = formatterRegistry(config).get(step.name);
  const args = Object.values(step.args ?? {}).map(String).join(", ");
  return `${formatter?.label ?? step.name}${args ? ` (${args})` : ""}`;
}

/** A variable as the editor shows it: its value, never braces. Red when the variable doesn't exist. */
export function VariableChip({ use, selected, onClick, className }: { use: VariableUse, selected?: boolean, onClick?(): void, className?: string }) {
  const { config } = useAdmin();
  const variables = useVariables();
  const info = findVariable(config, use.key);
  const text = info ? variables.resolver.format(use) : "";
  const steps = (use.format ?? []).map(step => formatterLabel(config, step));
  const title = info
    ? `${info.label} (${use.key})${steps.length ? ` · ${steps.join(" → ")}` : ""}${use.fallback ? ` · if empty: ${use.fallback}` : ""}`
    : `Unknown variable “${use.key}”`;
  return (
    <span
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? -1 : undefined}
      title={title}
      onClick={onClick}
      contentEditable={false}
      data-variable={use.key}
      className={cn(
        "mx-px inline-flex max-w-full cursor-pointer items-center gap-1 rounded-[6px] px-1.5 align-baseline text-[0.92em] leading-[1.45] font-medium whitespace-nowrap select-none",
        info ? "bg-violet-500/12 text-violet-700 shadow-[inset_0_0_0_1px] shadow-violet-500/25 dark:text-violet-300" : "bg-destructive/10 text-destructive shadow-[inset_0_0_0_1px] shadow-destructive/30",
        selected && "ring-2 ring-ring/60",
        className
      )}
    >
      {!info && <TriangleAlertIcon className="size-3" />}
      <span className="truncate">{info ? (text || <span className="italic opacity-70">{info.label}: empty</span>) : use.key}</span>
    </span>
  );
}

// --- The TipTap node ----------------------------------------------------------------

/** A variable inline: an atom carrying the use, shown as a chip. Shared by text fields and rich text. */
export const VariableNode = Node.create({
  name: "variable",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return {
      key: { default: "" },
      format: { default: null },
      fallback: { default: null }
    };
  },
  parseHTML() {
    return [{
      tag: "span[data-vibe-variable]",
      getAttrs: element => {
        const raw = (element as HTMLElement).getAttribute("data-vibe-variable") ?? "";
        try {
          return JSON.parse(raw) as Record<string, unknown>;
        } catch {
          return false;
        }
      }
    }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const use = attrsUse(node.attrs);
    return ["span", mergeAttributes(HTMLAttributes, { "data-vibe-variable": JSON.stringify(use) }), serializeUse(use)];
  },
  renderText({ node }) {
    return serializeUse(attrsUse(node.attrs));
  },
  addNodeView() {
    return ReactNodeViewRenderer(ChipView, { as: "span" });
  }
});

/** A node's attributes as a use. */
export function attrsUse(attrs: Record<string, unknown>): VariableUse {
  return {
    key: String(attrs.key ?? ""),
    ...(Array.isArray(attrs.format) && attrs.format.length ? { format: attrs.format as FormatStep[] } : {}),
    ...(typeof attrs.fallback === "string" && attrs.fallback ? { fallback: attrs.fallback } : {})
  };
}

/** A use as a node's attributes. */
export function attrsFor(use: VariableUse): Record<string, unknown> {
  return { key: use.key, format: use.format?.length ? use.format : null, fallback: use.fallback ?? null };
}

function ChipView({ node, updateAttributes, deleteNode, selected, editor }: NodeViewProps) {
  const [open, setOpen] = useState(false);
  const trigger = useCloseOffscreen(open, () => setOpen(false));
  const popup = useRef<HTMLDivElement>(null);
  const use = attrsUse(node.attrs);
  return (
    <NodeViewWrapper as="span" className="inline">
      <Popover open={open} onOpenChange={next => setOpen(next && editor.isEditable)}>
        <PopoverTrigger ref={trigger as React.RefObject<HTMLButtonElement>} nativeButton={false} render={<span className="inline" />}>
          <VariableChip use={use} selected={selected} />
        </PopoverTrigger>
        <PopoverContent
          ref={popup}
          className={cn("w-80 overflow-y-auto", FITTED)}
          align="start"
          // The formatter picker, not the remove button first in the tab order: Enter mustn't delete the chip.
          initialFocus={() => popup.current?.querySelector<HTMLElement>("[role=combobox]") ?? true}
          {...popoverBounds(open)}
        >
          <UseEditor
            use={use}
            onChange={next => updateAttributes(attrsFor(next))}
            onRemove={() => {
              deleteNode();
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </NodeViewWrapper>
  );
}

// --- Formatters and fallback ---------------------------------------------------------------

/** The formatters, the fallback and a preview in each language, for one use. */
export function UseEditor({ use, onChange, onRemove }: { use: VariableUse, onChange(use: VariableUse): void, onRemove?(): void }) {
  const { config } = useAdmin();
  const byLocale = useLocaleResolvers();
  const registry = formatterRegistry(config);
  const info = findVariable(config, use.key);
  const steps = use.format ?? [];

  if(!info) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm text-destructive">There's no variable called “{use.key}”. Pick another, or remove it.</p>
        <VariablePickerList inline onPick={key => onChange({ ...use, key })} />
        {onRemove && <Button variant="ghost" size="sm" className="w-fit text-destructive" onClick={onRemove}>Remove</Button>}
      </div>
    );
  }

  // What each step takes, so each only offers formatters that fit.
  const kinds: ValueKind[] = [info.kind ?? "text"];
  for(const step of steps) kinds.push(registry.get(step.name)?.output ?? kinds[kinds.length - 1]!);

  function setSteps(next: FormatStep[]) {
    onChange({ ...use, format: next.length ? next : undefined });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{info.label}</p>
          <p className="truncate font-mono text-[11px] text-muted-foreground">{use.key}</p>
        </div>
        {onRemove && <Button variant="ghost" size="icon-xs" aria-label="Remove variable" onClick={onRemove}><XIcon /></Button>}
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-xs font-medium text-muted-foreground">Format</p>
        {steps.map((step, i) => (
          <StepEditor
            key={i}
            step={step}
            options={registry.following(kinds[i]!)}
            onChange={next => setSteps(steps.map((s, j) => (j === i ? next : s)).slice(0, next.name === step.name ? undefined : i + 1))}
            onRemove={() => setSteps(steps.slice(0, i))}
          />
        ))}
        {registry.following(kinds[kinds.length - 1]!).length > 0 && (
          <Select
            items={registry.following(kinds[kinds.length - 1]!).map(f => ({ value: f.id, label: f.label }))}
            value=""
            onValueChange={name => name && setSteps([...steps, { name: String(name) }])}
          >
            <SelectTrigger size="sm" className="w-fit"><PlusIcon /> <SelectValue placeholder={steps.length ? "Then…" : "Add a formatter"} /></SelectTrigger>
            <SelectContent>
              {registry.following(kinds[kinds.length - 1]!).map(f => (
                <SelectItem key={f.id} value={f.id}>{f.label}{f.plugin ? <span className="ml-1 text-xs text-muted-foreground">{f.plugin}</span> : null}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">If it's empty, show</span>
        <Input value={use.fallback ?? ""} placeholder="Nothing" onChange={e => onChange({ ...use, fallback: e.target.value || undefined })} />
      </label>

      <div className="flex flex-col gap-1 rounded-[10px] well p-2">
        {(config.locales ?? []).map(locale => (
          <div key={locale} className="flex items-baseline justify-between gap-3 text-xs">
            <span className="text-muted-foreground">{localeName(locale)}</span>
            <span className="truncate font-medium">{byLocale.get(locale)?.format(use) || <span className="italic text-muted-foreground">nothing</span>}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function StepEditor({ step, options, onChange, onRemove }: { step: FormatStep, options: RegisteredFormatter[], onChange(step: FormatStep): void, onRemove(): void }) {
  const formatter = options.find(f => f.id === step.name);
  const shape = (formatter?.args?.shape ?? {}) as Record<string, AnySchema>;
  return (
    <div className="flex flex-col gap-2 rounded-[10px] well p-2">
      <div className="flex items-center gap-1.5">
        <Select items={options.map(f => ({ value: f.id, label: f.label }))} value={step.name} onValueChange={name => name && onChange({ name: String(name) })}>
          <SelectTrigger size="sm" className="flex-1"><SelectValue /></SelectTrigger>
          <SelectContent>{options.map(f => <SelectItem key={f.id} value={f.id}>{f.label}</SelectItem>)}</SelectContent>
        </Select>
        <Button variant="ghost" size="icon-xs" aria-label="Remove formatter" onClick={onRemove}><XIcon /></Button>
      </div>
      {!formatter && <p className="text-xs text-destructive">Unknown formatter “{step.name}”</p>}
      {Object.entries(shape).map(([key, field]) => (
        <ArgField key={key} name={key} schema={field} value={step.args?.[key]} onChange={value => {
          const args = { ...step.args };
          if(value === undefined) delete args[key];
          else args[key] = value;
          onChange({ name: step.name, ...(Object.keys(args).length ? { args } : {}) });
        }} />
      ))}
    </div>
  );
}

/** One formatter argument, from its `v` schema: text, number, switch or choice. */
function ArgField({ name, schema, value, onChange }: { name: string, schema: AnySchema, value: unknown, onChange(value: string | number | boolean | undefined): void }) {
  const inner = schema.type === "optional" ? (schema as OptionalSchema).inner : schema;
  const label = schema.label ?? inner.label ?? humanize(name);
  const help = schema.description ?? inner.description;
  let control: ReactNode;
  if(inner.type === "boolean") {
    control = <Switch checked={value === true} onCheckedChange={checked => onChange(checked || undefined)} />;
  } else if(inner.type === "enum") {
    const e = inner as EnumSchema;
    const items = [{ value: "", label: "Default" }, ...e.values.map(v => ({ value: v, label: e.labels?.[v] ?? humanize(v) }))];
    control = (
      <Select items={items} value={typeof value === "string" ? value : ""} onValueChange={next => onChange(next ? String(next) : undefined)}>
        <SelectTrigger size="sm" className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>{items.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
      </Select>
    );
  } else if(inner.type === "number") {
    const n = inner as NumberSchema;
    control = <Input className="h-7" type="number" min={n.min} max={n.max} step={n.integer ? 1 : "any"} value={typeof value === "number" ? value : ""} onChange={e => onChange(e.target.value === "" ? undefined : e.target.valueAsNumber)} />;
  } else {
    control = <Input className="h-7" value={typeof value === "string" ? value : ""} onChange={e => onChange(e.target.value || undefined)} />;
  }
  return (
    <label className={cn("flex gap-2 text-xs", inner.type === "boolean" ? "items-center justify-between" : "flex-col")} title={help}>
      <span className="text-muted-foreground">{label}</span>
      {control}
    </label>
  );
}

// --- Picking a variable ------------------------------------------------------------------

/** Variables matching a search, by label or key: inline ones only for text, or those fitting a field. */
export function useVariableMatches(query: string, filter: (info: VariableInfo) => boolean): VariableInfo[] {
  const variables = useVariables();
  const q = query.trim().toLowerCase();
  return variables.list.filter(info => filter(info) && (!q || info.key.toLowerCase().includes(q) || info.label.toLowerCase().includes(q)));
}

function rowText(variables: VariablesState, info: VariableInfo): string {
  if(info.kind) return variables.resolver.format({ key: info.key });
  const row = variables.rows.find(r => r.key === info.key);
  if(row?.value === null || row?.value === undefined) return "";
  if(info.schema.type === "asset") return "Image";
  if(info.schema.type === "object") return "Group";
  return typeof row.value === "object" ? "Set" : String(row.value);
}

/** The list a menu shows: each variable with its current value. */
export function VariableOptions({ items, active, onPick, onHover }: { items: VariableInfo[], active: number, onPick(key: string): void, onHover?(index: number): void }) {
  const variables = useVariables();
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  if(!items.length) return <p className="px-2 py-3 text-center text-sm text-muted-foreground">{variables.list.length ? "No matching variables" : "No variables yet"}</p>;
  return (
    <ul ref={ref} role="listbox" className="max-h-64 min-h-0 overflow-y-auto">
      {items.map((info, i) => (
        <li key={info.key} role="option" aria-selected={i === active} data-index={i}>
          <button
            type="button"
            // Keep focus where it is: the text being typed in.
            onMouseDown={e => e.preventDefault()}
            onMouseEnter={() => onHover?.(i)}
            onClick={() => onPick(info.key)}
            className={cn("flex w-full items-center justify-between gap-3 rounded-[8px] px-2 py-1.5 text-left text-sm", i === active && "bg-muted")}
          >
            <span className="min-w-0">
              <span className="block truncate">{info.label}</span>
              <span className="block truncate font-mono text-[11px] text-muted-foreground">{info.key}</span>
            </span>
            <span className="max-w-[45%] truncate text-xs text-muted-foreground">{rowText(variables, info) || "empty"}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A searchable list of variables, for the toolbar button and for picking another variable. */
export function VariablePickerList({ inline, filter, onPick }: { inline?: boolean, filter?(info: VariableInfo): boolean, onPick(key: string): void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const items = useVariableMatches(query, info => (inline ? info.kind !== null : true) && (filter ? filter(info) : true));
  return (
    <div className="flex min-h-0 flex-col gap-1.5">
      <Input
        autoFocus
        value={query}
        placeholder="Search variables"
        onChange={e => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={e => {
          if(e.key === "ArrowDown") setActive(i => Math.min(items.length - 1, i + 1));
          else if(e.key === "ArrowUp") setActive(i => Math.max(0, i - 1));
          else if(e.key === "Enter" && items[active]) onPick(items[active]!.key);
          else return;
          e.preventDefault();
        }}
      />
      <VariableOptions items={items} active={active} onPick={onPick} onHover={setActive} />
    </div>
  );
}

/** The toolbar's “@ Variable” button. */
export function InsertVariableButton({ onPick, className, size = "sm" }: { onPick(key: string): void, className?: string, size?: "sm" | "xs" }) {
  const [open, setOpen] = useState(false);
  const trigger = useCloseOffscreen(open, () => setOpen(false));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger ref={trigger as React.RefObject<HTMLButtonElement>} render={<Button type="button" variant="ghost" size={size} className={cn("gap-1 text-muted-foreground", className)} aria-label="Insert variable" title="Insert variable (@)"><AtSignIcon /> Variable</Button>} />
      <PopoverContent className={cn("w-80", FITTED)} align="start" {...popoverBounds(open)}>
        <VariablePickerList inline onPick={key => {
          onPick(key);
          setOpen(false);
        }} />
      </PopoverContent>
    </Popover>
  );
}

// --- The @ menu ----------------------------------------------------------------------

/** What `@` typed at the start of a word is asking for, and where. */
interface Mention {
  query: string,
  from: number,
  to: number
}

function findMention(editor: Editor): Mention | null {
  const { selection } = editor.state;
  if(!selection.empty) return null;
  const to = selection.from;
  const before = editor.state.doc.textBetween(Math.max(0, to - 60), to, "\n", "￼");
  // At the start of a word only, so `a@b.com` doesn't open it.
  const match = /(?:^|[\s(["'])@([\w.]*)$/.exec(before);
  if(!match) return null;
  return { query: match[1]!, from: to - match[1]!.length - 1, to };
}

/**
 * `@` at the start of a word opens a menu of variables at the caret; typing filters it, arrows and Enter
 * pick, Esc leaves the `@` as typed. Wire `onKeyDown` into the editor's `handleKeyDown`.
 */
export function useMentionMenu(editor: Editor | null, insert: (key: string, range: { from: number, to: number }) => void) {
  const [mention, setMention] = useState<Mention | null>(null);
  const [active, setActive] = useState(0);
  const dismissed = useRef<number | null>(null);
  const items = useVariableMatches(mention?.query ?? "", info => info.kind !== null);
  const state = useRef({ mention, items, active });
  state.current = { mention, items, active };

  useEffect(() => {
    if(!editor) return;
    function update() {
      const found = editor!.isFocused && editor!.isEditable ? findMention(editor!) : null;
      if(!found || dismissed.current === found.from) {
        if(!found) dismissed.current = null;
        setMention(null);
        return;
      }
      setMention(prev => {
        if(prev?.from !== found.from) setActive(0);
        return found;
      });
    }
    function blur() {
      setMention(null);
    }
    editor.on("update", update);
    editor.on("selectionUpdate", update);
    editor.on("blur", blur);
    return () => {
      editor.off("update", update);
      editor.off("selectionUpdate", update);
      editor.off("blur", blur);
    };
  }, [editor]);

  function pick(key: string) {
    const current = state.current.mention;
    if(!current) return;
    setMention(null);
    insert(key, { from: current.from, to: current.to });
  }

  /** For the editor's `handleKeyDown`: true when the menu took the key. */
  function onKeyDown(event: KeyboardEvent): boolean {
    const { mention: open, items: list, active: index } = state.current;
    if(!open) return false;
    if(event.key === "ArrowDown") setActive(Math.min(list.length - 1, index + 1));
    else if(event.key === "ArrowUp") setActive(Math.max(0, index - 1));
    else if(event.key === "Enter" || event.key === "Tab") {
      if(!list[index]) return false;
      pick(list[index]!.key);
    } else if(event.key === "Escape") {
      dismissed.current = open.from;
      setMention(null);
    } else {
      return false;
    }
    return true;
  }

  const menu = mention && editor ? <MentionPopup editor={editor} from={mention.from}><VariableOptions items={items} active={active} onPick={pick} onHover={setActive} /></MentionPopup> : null;
  return { menu, onKeyDown };
}

/**
 * The menu, positioned like every popover: anchored to the caret through a virtual element read live, so
 * it follows scrolling and flips to fit. It stays inside the content panel, below the page header, and
 * hides while the caret is scrolled out of sight.
 */
function MentionPopup({ editor, from, children }: { editor: Editor, from: number, children: ReactNode }) {
  const caret = useMemo(() => () => {
    const at = editor.view.coordsAtPos(Math.min(from, editor.state.doc.content.size));
    return new DOMRect(at.left, at.top, 0, at.bottom - at.top);
  }, [editor, from]);
  const anchor = useMemo(() => ({ contextElement: editor.view.dom, getBoundingClientRect: caret }), [editor, caret]);
  const [bounds, setBounds] = useState(contentBounds);
  const [hidden, setHidden] = useState(() => !bounds.visible(caret()));
  useEffect(() => {
    function update() {
      const next = contentBounds();
      setBounds(next);
      setHidden(!next.visible(caret()));
    }
    update();
    // Capture: the panel scrolls, not the window.
    addEventListener("scroll", update, true);
    addEventListener("resize", update);
    return () => {
      removeEventListener("scroll", update, true);
      removeEventListener("resize", update);
    };
  }, [caret]);
  return (
    <PopoverPrimitive.Root open modal={false}>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          anchor={anchor}
          side="bottom"
          align="start"
          sideOffset={4}
          positionMethod="fixed"
          collisionBoundary={bounds.collisionBoundary}
          collisionPadding={bounds.collisionPadding}
          className={cn("isolate z-50", hidden && "invisible")}
        >
          <PopoverPrimitive.Popup
            initialFocus={false}
            finalFocus={false}
            className={cn("flex w-80 flex-col rounded-[14px] floating p-1.5 text-sm text-popover-foreground outline-hidden", FITTED)}
          >
            <p className="shrink-0 px-2 pt-0.5 pb-1 text-[11px] font-medium text-muted-foreground">Insert a variable</p>
            {children}
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

// --- Text ↔ editor content ------------------------------------------------------------------

/** A text field's string as editor content: one paragraph of text, line breaks and chips. */
export function textToContent(text: string, config: Parameters<typeof formatterRegistry>[0]): JSONContent {
  const content: JSONContent[] = [];
  for(const part of parseTemplate(text, formatterRegistry(config))) {
    if(typeof part !== "string") {
      content.push({ type: "variable", attrs: attrsFor(part.use) });
      continue;
    }
    part.split("\n").forEach((line, i) => {
      if(i > 0) content.push({ type: "hardBreak" });
      if(line) content.push({ type: "text", text: line });
    });
  }
  return { type: "doc", content: [{ type: "paragraph", content }] };
}

/** Editor content back into a text field's string, `{{` in typed text escaped. */
export function contentToText(json: JSONContent, config: Parameters<typeof formatterRegistry>[0], multiline: boolean): string {
  const registry = formatterRegistry(config);
  const paragraphs = (json.content ?? []).map(paragraph => (paragraph.content ?? []).map(node => {
    if(node.type === "text") return escapeText(node.text ?? "");
    if(node.type === "hardBreak") return multiline ? "\n" : " ";
    if(node.type === "variable") return serializeUse(attrsUse(node.attrs ?? {}), registry);
    return "";
  }).join(""));
  return paragraphs.join(multiline ? "\n" : " ");
}

/** What a field's value reads as with variables filled in: for counters and previews. */
export function useResolvedText(text: string): string {
  const { resolver } = useVariables();
  return useMemo(() => resolver.text(text), [resolver, text]);
}
