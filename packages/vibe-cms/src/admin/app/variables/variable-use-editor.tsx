import { PlusIcon, XIcon } from "lucide-react";
import { findVariable, formatterRegistry, type FormatStep, type ValueKind, type VariableUse } from "../../../variables/index.ts";
import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.tsx";
import { localeName, useAdmin } from "../context.tsx";
import { StepEditor } from "./step-editor.tsx";
import { useLocaleResolvers } from "./useLocaleResolvers.ts";
import { VariablePickerList } from "./variable-picker-list.tsx";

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
