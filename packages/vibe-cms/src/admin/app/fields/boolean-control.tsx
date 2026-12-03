import { Switch } from "../../components/ui/switch.tsx";
import type { ControlProps } from "./builtin-control.tsx";
import { fieldId } from "./field-paths.ts";

export function BooleanControl({ value, onChange, path, readOnly }: ControlProps) {
  return (
    <div className="flex items-center gap-2">
      <Switch id={fieldId(path)} checked={value === true} disabled={readOnly} onCheckedChange={checked => onChange(checked)} />
      <span className="text-sm text-muted-foreground">{value === true ? "On" : "Off"}</span>
    </div>
  );
}
