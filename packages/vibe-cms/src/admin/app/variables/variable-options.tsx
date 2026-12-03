import { useEffect, useRef } from "react";
import type { VariableInfo } from "../../../variables/index.ts";
import { cn } from "../../lib/utils.ts";
import { useVariables, type VariablesState } from "./useVariables.ts";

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
