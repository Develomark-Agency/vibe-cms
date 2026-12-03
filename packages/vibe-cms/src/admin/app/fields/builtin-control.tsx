import type { JsonValue, LinkSchema } from "../../../schema/types.ts";
import type { FieldDescriptor } from "../../index.ts";
import { LinkControl } from "../link-picker.tsx";
import { AssetControl, RefControl } from "../pickers/index.tsx";
import { ArrayControl } from "./array-control.tsx";
import { BooleanControl } from "./boolean-control.tsx";
import { DateControl } from "./date-control.tsx";
import { EnumControl } from "./enum-control.tsx";
import type { FieldProps } from "./field.tsx";
import { fieldId } from "./field-paths.ts";
import { NumberControl } from "./number-control.tsx";
import { ObjectControl } from "./object-control.tsx";
import { isTagList, TagControl } from "./tag-control.tsx";
import { TextControl } from "./text-control.tsx";
import { UnionControl } from "./union-control.tsx";

export type ControlProps = FieldProps & { optional: boolean, field: FieldDescriptor };

export function BuiltinControl(props: ControlProps) {
  switch(props.schema.type) {
    case "text": return <TextControl {...props} />;
    case "number": return <NumberControl {...props} />;
    case "boolean": return <BooleanControl {...props} />;
    case "date": return <DateControl {...props} />;
    case "enum": return <EnumControl {...props} />;
    case "object": return <ObjectControl {...props} />;
    case "array": return isTagList(props.schema) ? <TagControl {...props} /> : <ArrayControl {...props} />;
    case "union": return <UnionControl {...props} />;
    case "ref": return <RefControl {...props} />;
    case "link": return <LinkControl schema={props.schema as LinkSchema} value={props.value} onChange={link => props.onChange(link as JsonValue | undefined)} readOnly={props.readOnly} invalid={props.field.errors.length > 0} id={fieldId(props.path)} />;
    case "asset": return <AssetControl {...props} options={{ focal: false }} />;
    default:
      return <p className="text-sm text-muted-foreground">No editor for “{props.schema.type}” fields.</p>;
  }
}
