import type { TextSchema } from "../../../schema/types.ts";
import { readsVariables, VARIABLES_TYPE } from "../../../variables/index.ts";
import { cn } from "../../lib/utils.ts";
import { VariableTextInput } from "../variable-text.tsx";
import { useResolvedText } from "../variables/index.tsx";
import type { ControlProps } from "./builtin-control.tsx";
import { fieldId } from "./field-paths.ts";
import { PathControl } from "./path-control.tsx";
import { PlainTextControl } from "./plain-text-control.tsx";
import { SlugHelper } from "./slug-helper.tsx";

export function TextControl(props: ControlProps) {
  // A path is an address, not prose: no variables. The pages collection's gets the path picker.
  if((props.schema as TextSchema).format === "path") return <PathControl {...props} />;
  // Variables can't go in the variables themselves.
  if(readsVariables(props.schema) && props.doc.type !== VARIABLES_TYPE) return <VariableTextControl {...props} />;
  return <PlainTextControl {...props} />;
}

/** A text field with variables as chips. Length counts what it reads as, values filled in. */
function VariableTextControl({ schema, value, onChange, path, readOnly, optional, field }: ControlProps) {
  const s = schema as TextSchema;
  const text = typeof value === "string" ? value : "";
  const resolved = useResolvedText(text);
  const multiline = Boolean(s.multiline || (s.max ?? 0) > 200);
  function change(next: string) {
    onChange(optional && next === "" ? undefined : next);
  }
  const counter = s.max ? (
    <span className={cn("pointer-events-none ml-2 self-end text-[11px] tabular-nums text-muted-foreground", resolved.length > s.max && "text-destructive")}>
      {resolved.length}/{s.max}
    </span>
  ) : null;
  return (
    <div>
      <VariableTextInput
        id={fieldId(path)}
        value={text}
        onChange={change}
        readOnly={readOnly}
        multiline={multiline}
        invalid={field.errors.length > 0}
        label={field.label}
        className={cn(multiline && "min-h-24")}
        contentClassName={cn(s.format === "slug" && "font-mono text-[13px]")}
        endAdornment={counter}
      />
      {s.format === "slug" && !readOnly ? <SlugHelper path={path} current={text} onChange={change} /> : null}
    </div>
  );
}
