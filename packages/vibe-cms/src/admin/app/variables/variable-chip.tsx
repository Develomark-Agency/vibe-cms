import { TriangleAlertIcon } from "lucide-react";
import { findVariable, formatterRegistry, type FormatStep, type VariableUse } from "../../../variables/index.ts";
import { cn } from "../../lib/utils.ts";
import { useAdmin } from "../context.tsx";
import { useVariables } from "./useVariables.ts";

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
