import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import { blocksSaving, buildTree, checkPath, cleanPath, ownerOf, suggestPaths, type PathNode } from "../../../page-paths.ts";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../lib/utils.ts";
import { AddressInput } from "./address-input.tsx";
import { nodeTitle, pagesUnder } from "./node-labels.ts";
import { PathVerdicts } from "./path-verdicts.tsx";
import { PlacePageDialog } from "./place-page-dialog.tsx";
import { tileKind, Tile } from "./path-tile.tsx";
import { usePagePaths } from "./usePagePaths.ts";

/** Bold for the part of a suggestion that matches what's typed. */
function Highlighted({ path, typed }: { path: string, typed: string }) {
  const query = typed.startsWith("/") ? typed : `/${typed}`;
  if(path.startsWith(query)) return <><strong className="font-semibold">{query}</strong>{path.slice(query.length)}</>;
  return <>{path}</>;
}

export interface PathFieldProps {
  id: string,
  value: string,
  onChange(value: string): void,
  readOnly: boolean,
  /** Problems the schema or server found, shown by the field already. */
  invalid: boolean,
  /** The page being edited, or null before it's first saved. */
  self: string | null,
  /** Where the page lives now, when published. */
  live: string | null,
  /** The page's title, for the dialog and a first path. */
  title: string
}

/**
 * The pages collection's Path field: a text field that suggests existing paths as you type (Tab
 * completes, arrows choose, Esc closes), says what the path would mean under it, and opens the
 * Place page dialog from Browse.
 */
export function PathField({ id, value, onChange, readOnly, invalid, self, live, title }: PathFieldProps) {
  const data = usePagePaths();
  const tree = useMemo(() => buildTree(data.pages, self ?? undefined), [data, self]);
  const verdicts = useMemo(() => checkPath({ input: value, data, self, live, tree }), [value, data, self, live, tree]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [browsing, setBrowsing] = useState(false);
  const listId = useId();
  const suggestions = useMemo(() => suggestPaths(tree, value).filter(node => !ownerOf(node.path, data.owned)), [tree, value, data.owned]);
  const showing = open && !readOnly && suggestions.length > 0;
  useEffect(() => setActive(0), [value]);

  function complete(node: PathNode) {
    // A group has no page of its own, so keep going inside it.
    onChange(node.page || node.children.length === 0 ? node.path : `${node.path}/`);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if(!showing) {
      if(event.key === "ArrowDown" && suggestions.length) {
        setOpen(true);
        event.preventDefault();
      }
      return;
    }
    if(event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActive(i => (i + (event.key === "ArrowDown" ? 1 : -1) + suggestions.length) % suggestions.length);
    } else if(event.key === "Tab" && !event.shiftKey) {
      const node = suggestions[active];
      if(node && node.path !== value) {
        event.preventDefault();
        complete(node);
      }
    } else if(event.key === "Enter") {
      const node = suggestions[active];
      if(node) {
        event.preventDefault();
        complete(node);
        setOpen(false);
      }
    } else if(event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  }

  return (
    <div className="flex flex-col gap-2" data-invalid={blocksSaving(verdicts) || undefined}>
      <div className="flex items-start gap-2">
        <div className="relative min-w-0 flex-1">
          <AddressInput
            id={id}
            value={value}
            readOnly={readOnly}
            invalid={invalid || blocksSaving(verdicts)}
            onChange={next => {
              onChange(next);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => {
              setOpen(false);
              // Messy input is tidied once you leave the field, not under your fingers.
              if(value.trim() && cleanPath(value) !== value) onChange(cleanPath(value));
            }}
            onKeyDown={onKeyDown}
            aria-controls={listId}
            aria-expanded={showing}
            aria-activedescendant={showing ? `${listId}-${active}` : undefined}
          />
          {showing && (
            <ul id={listId} role="listbox" aria-label="Existing paths" className="absolute top-full right-0 left-0 z-30 mt-1.5 max-h-72 overflow-y-auto rounded-[14px] floating p-1">
              {suggestions.map((node, i) => (
                <li
                  key={node.path}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  // Picking mustn't blur the input first.
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => {
                    complete(node);
                    setOpen(false);
                  }}
                  onMouseMove={() => setActive(i)}
                  className={cn("flex cursor-default items-center gap-2.5 rounded-[10px] px-2 py-1.5", i === active && "bg-foreground/[0.06]")}
                >
                  <Tile kind={tileKind(node)} size="sm" />
                  <span className="min-w-0 flex-1 truncate font-mono text-[13px]"><Highlighted path={node.path} typed={value} /></span>
                  <span className="truncate text-xs text-muted-foreground">{node.page ? nodeTitle(node) : `${pagesUnder(node)} ${pagesUnder(node) === 1 ? "page" : "pages"}`}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {!readOnly && <Button type="button" variant="outline" onClick={() => setBrowsing(true)}>Browse</Button>}
      </div>
      <PathVerdicts verdicts={verdicts} empty={!value.trim()} onFix={onChange} />
      {browsing && (
        <PlacePageDialog
          open={browsing}
          onOpenChange={setBrowsing}
          data={data}
          self={self}
          live={live}
          title={title}
          current={value}
          onPlace={path => {
            onChange(path);
            setBrowsing(false);
          }}
        />
      )}
    </div>
  );
}
