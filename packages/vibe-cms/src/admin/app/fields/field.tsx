import { useRef, type ReactNode } from "react";
import type { AnySchema, JsonValue, TextSchema } from "../../../schema/types.ts";
import type { Issue, Path } from "../../../schema/validate/index.ts";
import { isBinding, readsVariables, VARIABLES_TYPE } from "../../../variables/index.ts";
import { cn } from "../../lib/utils.ts";
import type { FieldDescriptor } from "../../index.ts";
import { humanize, useAdmin } from "../context.tsx";
import { changeTone, FieldChangeMarker, useFieldChange } from "../field-changes.tsx";
import { BindButton } from "./bind-button.tsx";
import { BoundControl } from "./bound-control.tsx";
import { BuiltinControl } from "./builtin-control.tsx";
import { fieldId, issuesUnder, samePath } from "./field-paths.ts";
import { isTagList } from "./tag-control.tsx";
import { unwrap } from "./unwrap.ts";
import { WidgetHost } from "./widget-host.tsx";

export interface FieldProps {
  schema: AnySchema,
  value: JsonValue | undefined,
  onChange(value: JsonValue | undefined): void,
  path: Path,
  name: string,
  issues: Issue[],
  readOnly: boolean,
  doc: { type: string, id: string | null },
  label?: string,
  /** Rendered inline (array items, union variants) without the label row. */
  bare?: boolean
}

/** Renders any field: a custom widget if the schema names one, otherwise the built-in control for its type. */
export function Field(props: FieldProps) {
  const { schema, path, issues, name } = props;
  const { locale, plugins, cms } = useAdmin();
  const inner = unwrap(schema);
  const change = useFieldChange(path);
  // What the field held before it was bound, for unlinking from a variable that has no value.
  const beforeBinding = useRef<JsonValue | undefined>(undefined);
  if(inner.type === "literal" || schema.hidden || inner.hidden) return null;
  // Derived fields (`readOnly`) are shown but never edited.
  const derived = Boolean(schema.readOnly || inner.readOnly);
  props = { ...props, readOnly: props.readOnly || derived };
  // A link is one control: problems with its document (`to`) or section (`anchor`) show on it.
  const errors = (inner.type === "link" ? issuesUnder(issues, path) : issues.filter(issue => samePath(issue.path, path))).map(issue => issue.message);
  const label = props.label ?? schema.label ?? inner.label ?? humanize(name);
  const descriptor: FieldDescriptor = {
    name,
    path,
    label,
    description: schema.description ?? inner.description,
    schema,
    errors,
    issues: issuesUnder(issues, path),
    required: schema.type !== "optional",
    readOnly: props.readOnly,
    locale,
    document: props.doc
  };
  const widget = schema.widget ?? inner.widget;
  const bindable = props.doc.type !== VARIABLES_TYPE && !(inner as { indexed?: boolean }).indexed && !(inner as { unique?: boolean }).unique
    // A block's Section ID is an address, never a variable.
    && (inner as TextSchema).section === undefined;
  let control: ReactNode = isBinding(props.value)
    ? <BoundControl schema={schema} variable={props.value.$var} readOnly={props.readOnly} onChange={props.onChange} previous={beforeBinding.current} />
    : widget
      ? <WidgetHost descriptor={widget} field={descriptor} value={props.value} onChange={props.onChange} />
      : <BuiltinControl {...props} schema={inner} optional={schema.type === "optional"} field={descriptor} />;

  for(const decorator of plugins.fieldDecorators) {
    if(decorator.match && !decorator.match(descriptor)) continue;
    const Decorator = decorator.component;
    control = <Decorator field={descriptor} value={props.value} onChange={props.onChange} cms={cms}>{control}</Decorator>;
  }

  const grouped = inner.type === "object" || (inner.type === "array" && !isTagList(inner)) || inner.type === "union";
  if(props.bare) {
    return <div className="flex flex-col gap-2">{control}<Errors errors={errors} /></div>;
  }
  return (
    <div className="group/field relative flex flex-col gap-2" data-field={path.join(".")} data-invalid={errors.length > 0 || undefined}>
      {/* Down the left edge of a field with unpublished changes: amber when someone else's, else yours. */}
      {change && !derived && <span aria-hidden className={cn("absolute top-0.5 bottom-0.5 -left-3 w-[3px] rounded-full", changeTone(change))} />}
      <div className="flex items-baseline justify-between gap-2">
        <label className={cn("text-sm font-medium leading-none", errors.length && "text-destructive")} htmlFor={fieldId(path)}>
          {label}
          {derived ? <span className="ml-1.5 text-xs font-normal text-muted-foreground">Set automatically</span>
            : schema.type === "optional" ? <span className="ml-1.5 text-xs font-normal text-muted-foreground">Optional</span> : null}
        </label>
        <span className="flex items-baseline gap-2">
          {grouped && !widget && Array.isArray(props.value) ? <span className="text-xs text-muted-foreground">{props.value.length} items</span> : null}
          {bindable && !props.readOnly && !isBinding(props.value) && !(readsVariables(inner) && !widget) ? <BindButton schema={schema} onBind={key => {
            beforeBinding.current = props.value as JsonValue | undefined;
            props.onChange({ $var: key });
          }} /> : null}
        </span>
      </div>
      {descriptor.description ? <p className="-mt-1 text-xs text-muted-foreground">{descriptor.description}</p> : null}
      {control}
      {!derived && <FieldChangeMarker path={path} readOnly={props.readOnly} onUse={next => props.onChange(next as JsonValue | undefined)} />}
      <Errors errors={errors} />
    </div>
  );
}

function Errors({ errors }: { errors: string[] }) {
  if(!errors.length) return null;
  return <p className="text-xs text-destructive" role="alert">{errors.join(". ")}</p>;
}
