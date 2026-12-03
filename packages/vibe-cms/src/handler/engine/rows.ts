import type { DocumentMeta } from "../../query/index.ts";
import type { DocumentData, ObjectSchema } from "../../schema/types.ts";
import { readTextLinks } from "../../schema/validate/index.ts";
import type { BranchRow, DocumentRow } from "../../db/schema.ts";
import { withPositionalKeys, type Branch } from "../../changes/index.ts";

/** A document row with the copy this reader edits (`draft`) and whether anyone has unpublished changes. */
export type WorkingRow = DocumentRow & { draft: string | null, pending: number, pending_by: string };

export function iso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

export function documentStatus(row: { published: string | null, pending?: number | boolean }): DocumentMeta["status"] {
  if(row.published === null) return "draft";
  return row.pending ? "changed" : "published";
}

/** A stored copy of a document, its blocks keyed. */
export function parseCopy(schema: ObjectSchema, json: string): DocumentData;
export function parseCopy(schema: ObjectSchema, json: string | null): DocumentData | null;
export function parseCopy(schema: ObjectSchema, json: string | null): DocumentData | null {
  return json === null ? null : withPositionalKeys(schema, readTextLinks(schema, JSON.parse(json)) as DocumentData);
}

/** A branch row as the merge sees it. */
export function toBranch(schema: ObjectSchema, row: BranchRow): Branch {
  return { owner: row.owner, base: parseCopy(schema, row.base), data: parseCopy(schema, row.data) };
}

/** SQL for a document row's columns plus `draft`, the copy the bound reader edits, and `pending`. Binds the reader. */
export function workingColumns(alias = "d"): string {
  const branch = `FROM vibe_branches b WHERE b.id = ${alias}.id AND b.locale = ${alias}.locale`;
  return `${alias}.*, COALESCE((SELECT b.data ${branch} AND b.owner = ?), ${alias}.published, (SELECT b.data ${branch} ORDER BY b.updated_at DESC LIMIT 1)) AS draft,
    EXISTS (SELECT 1 ${branch}) AS pending,
    (SELECT json_group_array(json_object('owner', owner, 'name', owner_name)) FROM (SELECT b.owner, b.owner_name ${branch} ORDER BY b.updated_at DESC)) AS pending_by`;
}
