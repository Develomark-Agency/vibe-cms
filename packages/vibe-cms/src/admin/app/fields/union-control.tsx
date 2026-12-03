import type { AnySchema, LiteralSchema, ObjectSchema, UnionSchema } from "../../../schema/types.ts";
import { emptyValue, matchesDiscriminators } from "../../../schema/validate/index.ts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.tsx";
import { humanize } from "../context.tsx";
import type { ControlProps } from "./builtin-control.tsx";
import { Field } from "./field.tsx";

/** Union variants are named by their literal discriminator (e.g. `kind: "heading"`). */
export function variantLabel(option: AnySchema, index: number): string {
  if(option.label) return option.label;
  if(option.type === "object") {
    const literal = Object.values((option as ObjectSchema).shape).find(f => f.type === "literal") as LiteralSchema | undefined;
    if(literal && typeof literal.value === "string") return humanize(literal.value);
  }
  return option.type === "object" ? `Option ${index + 1}` : humanize(option.type);
}

export function variantIndex(schema: UnionSchema, value: unknown): number {
  const found = schema.options.findIndex(option => matchesDiscriminators(option, value));
  return found;
}

export function UnionControl({ schema, value, onChange, path, issues, readOnly, doc, name }: ControlProps) {
  const s = schema as UnionSchema;
  const index = variantIndex(s, value);
  const option = index >= 0 ? s.options[index]! : undefined;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">Type</span>
        <Select
          items={s.options.map((o, i) => ({ value: String(i), label: variantLabel(o, i) }))}
          value={index >= 0 ? String(index) : ""}
          disabled={readOnly}
          onValueChange={next => onChange(emptyValue(s.options[Number(next)]!))}
        >
          <SelectTrigger size="sm" className="w-48"><SelectValue placeholder="Choose…" /></SelectTrigger>
          <SelectContent>
            {s.options.map((o, i) => <SelectItem key={i} value={String(i)}>{variantLabel(o, i)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      {option && (
        <Field bare schema={option} name={name} path={path} value={value} onChange={onChange} issues={issues} readOnly={readOnly} doc={doc} />
      )}
    </div>
  );
}
