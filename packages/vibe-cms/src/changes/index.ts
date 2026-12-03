/**
 * Change sets: what each person's branch of a document changes against the version it started from,
 * whether each change still applies to the live version, and the merge that publishing writes.
 *
 * Pure functions over schemas and JSON, shared by the engine and the editor. See `.docs/change-sets.md`.
 */
export { ITEM_KEY, deepEqual, getAt, pathString, type Segment } from "./value-paths.ts";
export { isKeyedList, type Detail } from "./schema-fields.ts";
export { diff, type Change } from "./diff.ts";
export { applyChange } from "./apply.ts";
export { check, type Branch, type ChangeStatus, type CheckedChange } from "./check.ts";
export { merge, rebase, type MergeInput, type MergeResult, type Resolution } from "./merge.ts";
export { changedBlocks, type ChangedBlock } from "./blocks.ts";
export { assignKeys, withPositionalKeys } from "./keys.ts";
