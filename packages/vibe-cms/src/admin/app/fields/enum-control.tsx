import type { EnumSchema } from "../../../schema/types.ts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.tsx";
import { humanize } from "../context.tsx";
import { Segmented } from "../segmented.tsx";
import type { ControlProps } from "./builtin-control.tsx";
import { fieldId } from "./field-paths.ts";

export function EnumControl({ schema, value, onChange, path, readOnly, optional, field }: ControlProps) {
  const s = schema as EnumSchema;
  const items = s.values.map(v => ({ value: v, label: s.labels?.[v] ?? humanize(v) }));
  if(s.values.length <= 4 && !optional) {
    return (
      <Segmented
        id={fieldId(path)}
        label={field.label}
        options={items}
        value={typeof value === "string" ? value : undefined}
        onChange={onChange}
        disabled={readOnly}
      />
    );
  }
  return (
    <Select
      items={[...(optional ? [{ value: "", label: "None" }] : []), ...items]}
      value={typeof value === "string" ? value : ""}
      onValueChange={next => onChange(next === "" ? undefined : next)}
      disabled={readOnly}
    >
      <SelectTrigger id={fieldId(path)} className="w-64" aria-invalid={field.errors.length > 0}>
        <SelectValue placeholder="Choose…" />
      </SelectTrigger>
      <SelectContent>
        {optional && <SelectItem value="">None</SelectItem>}
        {items.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
