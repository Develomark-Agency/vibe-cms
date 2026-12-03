import type { ArraySchema, JsonValue } from "../../../schema/types.ts";
import type { Path } from "../../../schema/validate/index.ts";
import { sharedContext } from "../context.tsx";

/** The list a field is an item of, so a reference picker can leave out what `unique` lists already have. */
export interface ListItems {
  path: Path,
  schema: ArraySchema,
  items: readonly JsonValue[]
}

export const ListContext = sharedContext<ListItems | null>("vibe-cms:list-context", null);
