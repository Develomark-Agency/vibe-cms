// @ts-ignore: sites needn't have node's types; Workers provide the module under `nodejs_compat`, which vibe-cms requires.
import { AsyncLocalStorage } from "node:async_hooks";
import type { Session } from "../../server/index.ts";

/**
 * Draft preview: the editor opens the site with a `vibe_preview` cookie, and every request carrying a
 * valid one renders inside this scope, where `vibe.client(env)` reads drafts. One store per isolate,
 * on a global symbol, so `vibe-cms/blocks` and `field()` can check it without importing node APIs into browser bundles.
 */
export interface PreviewScope {
  session: Session,
  /** Where each array and object in this render's query results came from, for `field()` and `<Blocks>`. */
  sources: WeakMap<object, PickSource>,
  /**
   * The preview script's background render for the editor's picker (the `x-vibe-pick` header), never
   * the page on screen: `<Blocks>` adds each block's variants.
   */
  pick?: boolean
}

/** Where a value in a query result lives: its document, and its path in the document's fields. */
export interface PickSource {
  type: string,
  id: string,
  locale: string,
  path: Array<string | number>
}

export const PICK_HEADER = "x-vibe-pick";

/** The part of node's `AsyncLocalStorage` this uses. */
interface Store<T> {
  getStore(): T | undefined,
  run<R>(store: T, fn: () => R): R
}

const KEY = Symbol.for("vibe-cms.preview");
const global = globalThis as { [KEY]?: Store<PreviewScope> };
export const previewScope: Store<PreviewScope> = global[KEY] ??= new (AsyncLocalStorage as new () => Store<PreviewScope>)();

/** Whether the current request is an editor's draft preview. Use it to skip caches of your own. */
export function isPreview(): boolean {
  return previewScope.getStore() !== undefined;
}
