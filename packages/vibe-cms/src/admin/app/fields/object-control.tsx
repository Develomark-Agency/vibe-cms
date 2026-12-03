import { PlusIcon, Trash2Icon } from "lucide-react";
import { applies } from "../../../schema/conditions.ts";
import type { DocumentData, ObjectSchema } from "../../../schema/types.ts";
import { emptyValue } from "../../../schema/validate/index.ts";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../lib/utils.ts";
import type { ControlProps } from "./builtin-control.tsx";
import { Field } from "./field.tsx";
import { unwrap } from "./unwrap.ts";

export function ObjectControl({ schema, value, onChange, path, issues, readOnly, optional, doc, bare }: ControlProps) {
  const s = schema as ObjectSchema;
  const obj = (value && typeof value === "object" ? value : undefined) as DocumentData | undefined;
  if(!obj) {
    if(readOnly) return <p className="text-sm text-muted-foreground">Not set</p>;
    return (
      <Button variant="outline" size="sm" className="w-fit" onClick={() => onChange(emptyValue(s))}>
        <PlusIcon /> Add
      </Button>
    );
  }
  // A field whose `when` doesn't hold is hidden; its value stays, so turning the condition back on shows it again.
  const fields = Object.entries(s.shape).filter(([, f]) => unwrap(f).type !== "literal" && applies(f, obj));
  return (
    <div className={cn("flex flex-col gap-5", !bare && "rounded-[16px] elevated p-4")}>
      {fields.map(([key, field]) => (
        <Field
          key={key}
          schema={field}
          name={key}
          path={[...path, key]}
          value={obj[key]}
          issues={issues}
          readOnly={readOnly}
          doc={doc}
          onChange={next => {
            const copy = { ...obj };
            if(next === undefined) delete copy[key];
            else copy[key] = next;
            onChange(copy);
          }}
        />
      ))}
      {optional && !readOnly && (
        <Button variant="ghost" size="sm" className="w-fit text-muted-foreground" onClick={() => onChange(undefined)}>
          <Trash2Icon /> Remove
        </Button>
      )}
    </div>
  );
}
