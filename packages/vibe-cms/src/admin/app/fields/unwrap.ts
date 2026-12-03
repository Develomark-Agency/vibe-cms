import type { AnySchema, OptionalSchema } from "../../../schema/types.ts";

export function unwrap(schema: AnySchema): AnySchema {
  return schema.type === "optional" ? (schema as OptionalSchema).inner : schema;
}
