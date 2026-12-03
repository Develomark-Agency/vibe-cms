import { useEffect, useState } from "react";
import type { NumberSchema } from "../../../schema/types.ts";
import { Input } from "../../components/ui/input.tsx";
import type { ControlProps } from "./builtin-control.tsx";
import { fieldId } from "./field-paths.ts";

export function NumberControl({ schema, value, onChange, path, readOnly, optional, field }: ControlProps) {
  const s = schema as NumberSchema;
  const [text, setText] = useState(value === undefined ? "" : String(value));
  useEffect(() => {
    if(Number(text) !== value) setText(value === undefined || value === null ? "" : String(value));
    // Only resync when the value changes from outside.
  }, [value]);
  return (
    <Input
      id={fieldId(path)}
      inputMode="decimal"
      type="number"
      min={s.min}
      max={s.max}
      step={s.step ?? (s.integer ? 1 : "any")}
      value={text}
      readOnly={readOnly}
      aria-invalid={field.errors.length > 0}
      className="max-w-48 tabular-nums"
      onChange={e => {
        setText(e.target.value);
        if(e.target.value === "") onChange(optional ? undefined : 0);
        else if(!Number.isNaN(e.target.valueAsNumber)) onChange(e.target.valueAsNumber);
      }}
    />
  );
}
