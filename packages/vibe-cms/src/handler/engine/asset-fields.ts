import { parseSize } from "../../schema/builders.ts";
import type { AnySchema, ArraySchema, AssetMeta, AssetSchema, ObjectSchema, OptionalSchema, UnionSchema } from "../../schema/types.ts";
import { isAssetValue, isRecord, pickUnionOption } from "../../schema/validate/index.ts";
import { mimeMatches } from "../analyze.ts";

export function checkAsset(schema: AssetSchema, mime: string, size: number, meta: AssetMeta): string | undefined {
  if(!mimeMatches(mime, schema.accept)) return `File type ${mime} isn't accepted here`;
  const max = schema.maxSize === undefined ? undefined : parseSize(schema.maxSize);
  if(max !== undefined && size > max) return `File is larger than ${formatBytes(max)}`;
  if(schema.validate) {
    const result = schema.validate({ ...meta, mime, size });
    if(result !== true) return typeof result === "string" ? result : "File doesn't meet this field's requirements";
  }
  return undefined;
}

export function formatBytes(bytes: number): string {
  if(bytes >= 1e9) return `${+(bytes / 1e9).toFixed(1)} GB`;
  if(bytes >= 1e6) return `${+(bytes / 1e6).toFixed(1)} MB`;
  if(bytes >= 1e3) return `${+(bytes / 1e3).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function mapAssets(schema: AnySchema, value: unknown, fn: (value: unknown) => unknown): unknown {
  if(value === undefined || value === null) return value;
  switch(schema.type) {
    case "optional":
      return mapAssets((schema as OptionalSchema).inner, value, fn);
    case "asset": {
      if(!isAssetValue(value)) return value;
      const fields = (schema as AssetSchema).fields;
      const inner: { [key: string]: unknown } = { ...(isRecord(value) ? value : {}) };
      for(const [key, field] of Object.entries(fields)) inner[key] = mapAssets(field, inner[key], fn);
      return fn(inner);
    }
    case "array":
      return Array.isArray(value) ? value.map(item => mapAssets((schema as ArraySchema).item, item, fn)) : value;
    case "object": {
      if(!isRecord(value)) return value;
      const out: { [key: string]: unknown } = { ...value };
      for(const [key, field] of Object.entries((schema as ObjectSchema).shape)) {
        if(key in out) out[key] = mapAssets(field, out[key], fn);
      }
      return out;
    }
    case "union": {
      const option = pickUnionOption(schema as UnionSchema, value);
      return option ? mapAssets(option, value, fn) : value;
    }
    default:
      return value;
  }
}
