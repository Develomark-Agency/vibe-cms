import type { JsonValue, AnySchema } from "../../../schema/types.ts";
import type { Issue, Path } from "../../../schema/validate/index.ts";
import type { FieldDescriptor } from "../../index.ts";

export interface PickerProps {
  schema: AnySchema,
  value: JsonValue | undefined,
  onChange(value: JsonValue | undefined): void,
  path: Path,
  issues: Issue[],
  readOnly: boolean,
  optional: boolean,
  doc: { type: string, id: string | null },
  field: FieldDescriptor
}
