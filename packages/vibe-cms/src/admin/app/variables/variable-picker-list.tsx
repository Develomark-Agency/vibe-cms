import { useState } from "react";
import type { VariableInfo } from "../../../variables/index.ts";
import { Input } from "../../components/ui/input.tsx";
import { useVariableMatches } from "./useVariableMatches.ts";
import { VariableOptions } from "./variable-options.tsx";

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
