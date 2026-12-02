/*
 * Where pages live, as pure functions shared by the engine and the editor: cleaning up a typed path,
 * the tree of pages and groups the stored paths make, and the checks run on a path while it's typed.
 *
 * A page's path is stored as one string. Groups (a shared start of other pages' paths with no page of
 * its own, like /careers when only /careers/drivers exists) are worked out from the paths, never stored.
 */

import { RedirectIndex } from "./redirects.ts";

/** A page, or an unpublished draft of one, at a path. A page with a draft elsewhere is listed at both. */
export interface PagePath {
  id: string,
  path: string,
  title: string | null,
  /** Whether this is where the page lives now. False for a path only someone's unpublished changes use. */
  live: boolean
}

/** Addresses another collection's pages use: everything under `prefix`, or exactly `prefix` when `exact`. */
export interface OwnedPath {
  prefix: string,
  exact: boolean,
  type: string
}

/** What the editor needs to suggest, place and check page paths in one language. */
export interface PagePaths {
  pages: PagePath[],
  owned: OwnedPath[],
  /** Paths an exact redirect in effect starts at. */
  redirects: string[],
  /** Redirects in effect that match many paths (`/blog/*`, `/items/{id}`), which catch pages under them. */
  patterns: Array<{ from: string, to: string }>
}

/** A path segment as the `path` format takes it: lowercase letters and numbers, joined by `-`, `_` or `.`. */
export function cleanSegment(segment: string): string {
  return segment
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/([-_.])[-_.]+/g, "$1")
    .replace(/^[-_.]+|[-_.]+$/g, "");
}

/** A typed path tidied into one the `path` format accepts: `/Now Hiring/` → `/now-hiring`. */
export function cleanPath(input: string): string {
  const segments = input.trim().split("/").map(cleanSegment).filter(Boolean);
  return `/${segments.join("/")}`;
}

/** The path's levels, root excluded: `/a/b` → `["a", "b"]`. */
export function segmentsOf(path: string): string[] {
  return path.split("/").filter(Boolean);
}

/** The path one level up, or null for the root. `/a/b` → `/a`, `/a` → `/`. */
export function parentOf(path: string): string | null {
  if(path === "/") return null;
  const segments = segmentsOf(path);
  return `/${segments.slice(0, -1).join("/")}`;
}

/** A path under a parent: `join("/", "a")` → `/a`, `join("/a", "b")` → `/a/b`. */
export function joinPath(parent: string, segment: string): string {
  return parent === "/" ? `/${segment}` : `${parent}/${segment}`;
}

/**
 * The addresses a `url` or `preview` template claims: the fixed levels before its first placeholder
 * (`/posts/{slug}` claims what's under /posts), or the whole path when it has none. Null when it
 * claims nothing a page could use, like `/{slug}`.
 */
export function ownedByTemplate(template: string): { prefix: string, exact: boolean } | null {
  if(!template.startsWith("/")) return null;
  const path = template.split(/[?#]/)[0]!;
  const segments = segmentsOf(path);
  const placeholder = segments.findIndex(segment => segment.includes("{"));
  if(placeholder < 0) return { prefix: `/${segments.join("/")}`, exact: true };
  if(placeholder === 0) return null;
  return { prefix: `/${segments.slice(0, placeholder).join("/")}`, exact: false };
}

/** The collection whose addresses include this path, if any. A prefix's own address (/posts) stays free for a page. */
export function ownerOf(path: string, owned: readonly OwnedPath[]): OwnedPath | undefined {
  return owned.find(o => (o.exact ? path === o.prefix : path.startsWith(`${o.prefix}/`)));
}

/** A level of the site: a page, a group, or both. */
export interface PathNode {
  path: string,
  /** The last segment, or "" for the root. */
  segment: string,
  /** The page that lives here, if any. */
  page: PagePath | null,
  children: PathNode[]
}

/**
 * The site as a tree of levels, from the pages' paths. Each path's parents become groups unless a page
 * lives there too. Children are sorted by segment. `exclude` leaves out one page (the one being placed).
 */
export function buildTree(pages: readonly PagePath[], exclude?: string): PathNode {
  const root: PathNode = { path: "/", segment: "", page: null, children: [] };
  const nodes = new Map<string, PathNode>([["/", root]]);
  function node(path: string): PathNode {
    const found = nodes.get(path);
    if(found) return found;
    const parent = node(parentOf(path)!);
    const made: PathNode = { path, segment: segmentsOf(path).at(-1)!, page: null, children: [] };
    parent.children.push(made);
    nodes.set(path, made);
    return made;
  }
  // Live pages first, so a level shows where a page lives now over someone's draft that would put another one there.
  const ordered = [...pages].sort((a, b) => Number(b.live) - Number(a.live));
  for(const page of ordered) {
    if(page.id === exclude) continue;
    const at = node(page.path);
    if(!at.page) at.page = page;
  }
  for(const each of nodes.values()) each.children.sort((a, b) => a.segment.localeCompare(b.segment));
  return root;
}

/** The level at a path, or null when nothing lives at or under it. */
export function findNode(root: PathNode, path: string): PathNode | null {
  let at: PathNode | undefined = root;
  for(const segment of segmentsOf(path)) {
    at = at.children.find(child => child.segment === segment);
    if(!at) return null;
  }
  return at;
}

/** Pages at and under a level. */
export function countPages(node: PathNode): number {
  return (node.page ? 1 : 0) + node.children.reduce((sum, child) => sum + countPages(child), 0);
}

/** Every path in the tree that has something at it, for suggestions: pages and groups, root first. */
export function allLevels(root: PathNode): PathNode[] {
  const out: PathNode[] = [];
  (function walk(node: PathNode) {
    out.push(node);
    for(const child of node.children) walk(child);
  })(root);
  return out;
}

/** Edit distance with swaps of neighbours counting as one: `carrers` is 1 from `careers`. */
export function editDistance(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for(let i = 1; i <= a.length; i++) {
    for(let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if(i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      rows[i]![j] = best;
    }
  }
  return rows[a.length]![b.length]!;
}

/** How far apart two segments may be and still read as a typo: one edit for short words, two from seven letters. */
function closeEnough(typed: string, existing: string): boolean {
  if(typed === existing) return false;
  const allowed = Math.min(typed.length, existing.length) >= 7 ? 2 : Math.min(typed.length, existing.length) >= 3 ? 1 : 0;
  return allowed > 0 && editDistance(typed, existing) <= allowed;
}

/** One finding about a path. `error`s block saving; `warning`s and `info` don't. */
export type PathVerdict =
  | { kind: "cleaned", level: "info", to: string }
  | { kind: "taken", level: "error", page: PagePath }
  | { kind: "owned", level: "error", owner: OwnedPath }
  | { kind: "redirect", level: "warning" }
  | { kind: "covered", level: "warning", from: string, to: string }
  | { kind: "typo", level: "warning", missing: string, suggestion: string, fixed: string }
  | { kind: "new-group", level: "info", group: string }
  | { kind: "move", level: "info", from: string };

export interface CheckInput {
  /** What was typed. */
  input: string,
  data: PagePaths,
  /** The page being edited; it doesn't clash with itself. Null for a page not yet saved. */
  self: string | null,
  /** Where the page lives now, when it's published. */
  live?: string | null,
  /** The tree of `data.pages`, without `self`, when the caller already has it. */
  tree?: PathNode
}

/** What to say about a path while it's typed, most serious first. Nothing for an empty input. */
export function checkPath({ input, data, self, live, tree }: CheckInput): PathVerdict[] {
  if(!input.trim()) return [];
  const path = cleanPath(input);
  const verdicts: PathVerdict[] = [];
  const root = tree ?? buildTree(data.pages, self ?? undefined);
  const taken = data.pages.filter(page => page.path === path && page.id !== self).sort((a, b) => Number(b.live) - Number(a.live))[0];
  if(taken) verdicts.push({ kind: "taken", level: "error", page: taken });
  const owner = ownerOf(path, data.owned);
  if(owner) verdicts.push({ kind: "owned", level: "error", owner });
  if(path !== input) verdicts.push({ kind: "cleaned", level: "info", to: path });
  if(!owner) {
    const missing = missingParent(root, path);
    if(missing) {
      const typo = suggestFor(root, missing, path);
      verdicts.push(typo ?? { kind: "new-group", level: "info", group: missing });
    }
  }
  if(data.redirects.includes(path)) verdicts.push({ kind: "redirect", level: "warning" });
  else {
    const caught = coveringRedirect(path, data.patterns);
    if(caught) verdicts.push({ kind: "covered", level: "warning", ...caught });
  }
  if(live && live !== path) verdicts.push({ kind: "move", level: "info", from: live });
  const order = { error: 0, warning: 1, info: 2 } as const;
  return verdicts.sort((a, b) => order[a.level] - order[b.level]);
}

/**
 * The pattern redirect that would send visitors to `path` elsewhere, and where to. Redirects run before
 * the site's pages, so a page there can't be reached; unlike an exact redirect, publishing doesn't pause it.
 */
export function coveringRedirect(path: string, patterns: PagePaths["patterns"]): { from: string, to: string } | null {
  if(!patterns.length) return null;
  const index = new RedirectIndex(patterns.map((rule, i) => ({ id: String(i), from: rule.from, to: rule.to, status: 301, keepQuery: false })));
  const found = index.match(path);
  return found ? { from: found.rule.from, to: found.target } : null;
}

/** The highest level above `path` that has nothing at it yet, or null when its parent exists. */
export function missingParent(root: PathNode, path: string): string | null {
  const segments = segmentsOf(path);
  let at = root;
  for(let i = 0; i < segments.length - 1; i++) {
    const next = at.children.find(child => child.segment === segments[i]);
    if(!next) return `/${segments.slice(0, i + 1).join("/")}`;
    at = next;
  }
  return null;
}

/** "Did you mean /careers?" when the missing level is a near miss of one that exists beside it. */
function suggestFor(root: PathNode, missing: string, path: string): PathVerdict | null {
  const parent = findNode(root, parentOf(missing)!);
  const typed = segmentsOf(missing).at(-1)!;
  const candidates = (parent?.children ?? [])
    .filter(child => closeEnough(typed, child.segment))
    .sort((a, b) => editDistance(typed, a.segment) - editDistance(typed, b.segment) || countPages(b) - countPages(a));
  const best = candidates[0];
  if(!best) return null;
  return { kind: "typo", level: "warning", missing, suggestion: best.path, fixed: best.path + path.slice(missing.length) };
}

/** Whether a set of verdicts lets the page be saved at the path. */
export function blocksSaving(verdicts: readonly PathVerdict[]): boolean {
  return verdicts.some(v => v.level === "error");
}

/**
 * Paths to suggest while typing: levels whose path starts with what's typed, then ones whose last
 * segment does, closest first. Groups are offered too, with a trailing `/` to keep going.
 */
export function suggestPaths(root: PathNode, input: string, limit = 8): PathNode[] {
  const typed = input.trim().toLowerCase();
  const levels = allLevels(root).filter(node => node.path !== "/" || typed === "" || typed === "/");
  if(!typed) return levels.slice(0, limit);
  const query = typed.startsWith("/") ? typed : `/${typed}`;
  const prefixed = levels.filter(node => node.path.startsWith(query) && node.path !== query);
  // After a trailing `/` only what is under it fits.
  const last = query.endsWith("/") ? "" : segmentsOf(query).at(-1) ?? "";
  const matched = last
    ? levels.filter(node => !prefixed.includes(node) && node.path !== query && node.segment.includes(last))
    : [];
  return [...prefixed.sort((a, b) => segmentsOf(a.path).length - segmentsOf(b.path).length || a.path.localeCompare(b.path)), ...matched].slice(0, limit);
}
