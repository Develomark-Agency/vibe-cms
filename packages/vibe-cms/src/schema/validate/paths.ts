import type { AnySchema, ArraySchema, AssetSchema, ObjectSchema, OptionalSchema, RecordSchema } from "../types.ts";

/** Keys and array indexes from the document root to a field: `["sessions", 0, "title"]`. */
export type Path = Array<string | number>;

/** Resolves a field path (`["seo", "description"]`) to its schema. */
export function schemaAt(schema: AnySchema, path: Path): AnySchema | undefined {
  let current: AnySchema | undefined = schema;
  for(const key of path) {
    while(current?.type === "optional") current = (current as OptionalSchema).inner;
    if(!current) return undefined;
    if(current.type === "object") current = (current as ObjectSchema).shape[key];
    else if(current.type === "array") current = (current as ArraySchema).item;
    else if(current.type === "asset") current = (current as AssetSchema).fields[key];
    else if(current.type === "record") current = (current as RecordSchema).value;
    else return undefined;
  }
  return current;
}
