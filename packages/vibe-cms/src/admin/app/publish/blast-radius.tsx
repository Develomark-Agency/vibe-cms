import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useAdmin } from "../context.tsx";
import { Link } from "../router.tsx";
import type { Row } from "./review-rows.ts";

/** The variables the selected changes touch, as dot paths: `phone`, `office.address.city`. */
export function variableKeys(rows: Row[]): string[] {
  const keys = new Set<string>();
  for(const row of rows) {
    const path: string[] = [];
    for(const segment of row.outer.segments) {
      if(typeof segment !== "string") break;
      path.push(segment);
    }
    if(path.length) keys.add(path.join("."));
  }
  return [...keys].sort();
}

/** What publishing variables changes: every live document that shows them, so a one-line edit isn't a surprise. */
export function BlastRadius({ keys, locale }: { keys: string[], locale: string }) {
  const { cms } = useAdmin();
  const [open, setOpen] = useState(false);
  const usage = useQuery({ queryKey: ["variables-usage", keys], queryFn: () => cms.actions.variables.usage({ keys }) });
  const affected = usage.data?.affected ?? [];
  // A document shows in its own language; the others it falls back for aren't listed separately.
  const sorted = [...affected].sort((a, b) => Number(b.locale === locale) - Number(a.locale === locale));
  return (
    <section className="flex flex-col gap-2 rounded-[16px] p-4 elevated" aria-label="Where this shows">
      <h3 className="text-sm font-medium">
        {usage.isLoading ? "Finding where these are used…" : affected.length === 0 ? "Not used in any live document yet" : `Goes live in ${affected.length} ${affected.length === 1 ? "document" : "documents"}`}
      </h3>
      {affected.length > 0 && (
        <>
          <p className="text-xs text-muted-foreground">Every use of {keys.map((key, i) => <span key={key}>{i > 0 && ", "}<code className="font-mono">{key}</code></span>)} changes as soon as this is published.</p>
          <button type="button" className="w-fit text-xs text-muted-foreground underline underline-offset-3 hover:text-foreground" onClick={() => setOpen(!open)}>
            {open ? "Hide documents" : "Show documents"}
          </button>
          {open && (
            <ul className="-mx-1.5 flex max-h-72 flex-col overflow-y-auto">
              {sorted.map(doc => (
                <li key={`${doc.type}/${doc.id}/${doc.locale}`}>
                  <Link to={`/content/${doc.type}/${doc.id}?locale=${doc.locale}`} className="flex items-baseline justify-between gap-2 rounded-[8px] px-1.5 py-1 text-sm hover:bg-muted">
                    <span className="truncate">{doc.title}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{doc.type} · {doc.locale}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
