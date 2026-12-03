import type { AnySchema, EnumSchema, LiteralSchema, ObjectSchema, UnionSchema, JsonObject, JsonValue } from "../types.ts";

/** Builds an empty value for a schema, used when creating documents and list items. */
export function emptyValue(schema: AnySchema): JsonValue | undefined {
  switch(schema.type) {
    case "optional": return undefined;
    case "text": return "";
    case "number": return 0;
    case "boolean": return false;
    case "date": return undefined;
    case "literal": return (schema as LiteralSchema).value;
    case "enum": return (schema as EnumSchema).values[0];
    case "array": return [];
    case "record": return {};
    case "object": {
      const out: JsonObject = {};
      for(const [key, field] of Object.entries((schema as ObjectSchema).shape)) {
        const value = emptyValue(field);
        if(value !== undefined) out[key] = value;
      }
      return out;
    }
    case "union": return emptyValue((schema as UnionSchema).options[0]!);
    default: return undefined;
  }
}
