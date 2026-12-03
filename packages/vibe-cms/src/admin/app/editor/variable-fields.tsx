import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { AnySchema, OptionalSchema } from "../../../schema/types.ts";
import { VARIABLES_TYPE } from "../../../variables/schema.ts";
import { localeName, useAdmin } from "../context.tsx";
import { useVariables } from "../variables/index.tsx";

// --- The Variables page ------------------------------------------------------------------

export function wrapVariable(type: string, key: string, field: AnySchema, value: unknown, control: ReactNode): ReactNode {
  if(type !== VARIABLES_TYPE) return control;
  return <VariableField key={key} name={key} schema={field} value={value}>{control}</VariableField>;
}

function variableType(schema: AnySchema): string {
  const inner = schema.type === "optional" ? (schema as OptionalSchema).inner : schema;
  if(inner.type === "asset") return "file";
  if(inner.type === "text" && (inner as { format?: string }).format) return (inner as { format?: string }).format!;
  return inner.type;
}

function useVariableUsage() {
  const { cms } = useAdmin();
  return useQuery({ queryKey: ["variables-usage"], staleTime: 30_000, queryFn: () => cms.actions.variables.usage({}) });
}

function previewValue(value: unknown): string {
  if(value === null || value === undefined) return "";
  if(typeof value === "object") return "set";
  return String(value);
}

/** A variable on the Variables page: its key, its type and where it's used, around its usual field. */
function VariableField({ name, schema, value, children }: { name: string, schema: AnySchema, value: unknown, children: ReactNode }) {
  const { config, locale } = useAdmin();
  const usage = useVariableUsage();
  const { rows } = useVariables();
  const row = rows.find(r => r.key === name);
  const docs = new Set((usage.data?.uses ?? []).filter(use => use.key === name || use.key.startsWith(`${name}.`)).map(use => `${use.type}/${use.id}/${use.locale}`));
  const inherited = locale !== config.defaultLocale && (value === undefined || value === null || value === "") && row && "inherited" in row ? row.inherited : null;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <code className="rounded-[6px] bg-violet-500/10 px-1.5 py-0.5 font-mono text-[11px] text-violet-700 dark:text-violet-300">{name}</code>
        <span>{variableType(schema)}</span>
        <span aria-hidden>·</span>
        <span>{usage.isLoading ? "…" : docs.size === 0 ? "Not used yet" : `Used in ${docs.size} ${docs.size === 1 ? "document" : "documents"}`}</span>
      </div>
      {children}
      {inherited !== null && inherited !== undefined && (
        <p className="text-xs text-muted-foreground">Uses the {localeName(config.defaultLocale!)} value{typeof inherited === "object" ? "" : <>: <span className="font-medium text-foreground">{previewValue(inherited)}</span></>}. Set one here to change it in {localeName(locale)} only.</p>
      )}
    </div>
  );
}

/** The read-only `global.*` variables, with what they read as now. */
export function BuiltinVariables() {
  const { rows } = useVariables();
  const builtins = rows.filter(row => row.builtin);
  if(!builtins.length) return null;
  return (
    <section className="mt-8 flex flex-col gap-3">
      <div>
        <h2 className="text-sm font-medium">Built in</h2>
        <p className="text-xs text-muted-foreground">Always there and set automatically. Use them like any other variable.</p>
      </div>
      <ul className="divide-y rounded-[14px] well">
        {builtins.map(row => (
          <li key={row.key} className="flex items-baseline justify-between gap-3 px-3 py-2 text-sm">
            <span className="min-w-0">
              <span className="block truncate">{row.label}</span>
              <code className="block truncate font-mono text-[11px] text-muted-foreground">{row.key}</code>
            </span>
            <span className="truncate text-muted-foreground">{row.text ?? previewValue(row.value)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
