import { countPages, type PathNode } from "../../../page-paths.ts";

/** A level's label: the page's title, or for a group its path. */
export function nodeTitle(node: PathNode, siteName = "Home"): string {
  if(node.page?.title) return node.page.title;
  if(node.path === "/") return siteName;
  return node.page ? "Untitled" : `/${node.segment}`;
}

/** Pages under a level, not counting its own. */
export function pagesUnder(node: PathNode): number {
  return countPages(node) - (node.page ? 1 : 0);
}
