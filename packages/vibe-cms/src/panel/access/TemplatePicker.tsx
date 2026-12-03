import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { Badge } from "../../admin/components/ui/badge.tsx";
import { cn } from "../../admin/lib/utils.ts";
import type { PanelHub } from "../backend.ts";

/** The Add site dialog's choice of starting roles: a template, or none. `undefined` is not offered; the default is preselected. */
export function TemplatePicker({ hub, value, onChange }: { hub: PanelHub, value: string | null | undefined, onChange(next: string | null): void }) {
  const templates = useQuery({ queryKey: ["templates"], queryFn: () => hub.templates() });
  const list = templates.data ?? [];
  useEffect(() => {
    if(value === undefined && templates.data) onChange(templates.data.find(t => t.isDefault)?.id ?? null);
  }, [templates.data, value]);
  if(!templates.data) return null;
  const options = [...list.map(t => ({ id: t.id as string | null, name: t.name, detail: Object.keys(t.roles).join(", ") || "No roles", isDefault: t.isDefault })), { id: null, name: "No roles", detail: "Owners only. Add roles later from the site's editor", isDefault: false }];
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">Starting roles</legend>
      {options.map(option => {
        const checked = value === option.id;
        return (
          <label key={option.id ?? "none"} className={cn("flex cursor-pointer items-start gap-3 rounded-[12px] border px-3.5 py-3 transition-colors", checked ? "border-foreground/60 bg-accent/40" : "hover:bg-accent/30")}>
            <input type="radio" name="template" className="mt-1 accent-current" checked={checked} onChange={() => onChange(option.id)} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{option.name}</span>
              <span className="block truncate text-xs text-muted-foreground">{option.detail}</span>
            </span>
            {option.isDefault && <Badge variant="secondary">Default</Badge>}
          </label>
        );
      })}
    </fieldset>
  );
}
