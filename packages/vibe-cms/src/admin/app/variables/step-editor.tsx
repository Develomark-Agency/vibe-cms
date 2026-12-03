import { XIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { AnySchema, EnumSchema, NumberSchema, OptionalSchema } from "../../../schema/types.ts";
import type { FormatStep, RegisteredFormatter } from "../../../variables/index.ts";
import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.tsx";
import { Switch } from "../../components/ui/switch.tsx";
import { cn } from "../../lib/utils.ts";
import { humanize } from "../context.tsx";

export function StepEditor({ step, options, onChange, onRemove }: { step: FormatStep, options: RegisteredFormatter[], onChange(step: FormatStep): void, onRemove(): void }) {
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
