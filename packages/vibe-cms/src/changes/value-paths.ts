/** A step into a value: an object key, an item of a keyed list by its `_key`, or a list position. */
export type Segment = string | { key: string } | number;

/** The key list items are matched by across versions. Blocks carry one. */
export const ITEM_KEY = "_key";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if(a === b) return true;
  if(typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  if(Array.isArray(a) !== Array.isArray(b)) return false;
  if(Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((item, i) => deepEqual(item, other[i]));
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(ra), ...Object.keys(rb)]);
  for(const key of keys) if(!deepEqual(ra[key], rb[key])) return false;
  return true;
}

export function pathString(segments: Segment[]): string {
  let out = "";
  for(const segment of segments) {
    if(typeof segment === "string") out += out ? `.${segment}` : segment;
    else if(typeof segment === "number") out += `[${segment}]`;
    else out += `[${segment.key}]`;
  }
  return out;
}

export function itemKey(item: unknown): string | null {
  return isRecord(item) && typeof item[ITEM_KEY] === "string" && item[ITEM_KEY] ? item[ITEM_KEY] as string : null;
}

/** Whether every item of both lists has a distinct key, so they can be matched by it. */
export function keyable(...lists: unknown[][]): boolean {
  return lists.every(list => {
    const keys = list.map(itemKey);
    return keys.every(Boolean) && new Set(keys).size === keys.length;
  });
}

function step(value: unknown, segment: Segment): unknown {
  if(typeof segment === "string") return isRecord(value) ? value[segment] : undefined;
  if(!Array.isArray(value)) return undefined;
  if(typeof segment === "number") return value[segment];
  return value.find(item => itemKey(item) === segment.key);
}

/** The value at a path, or `undefined` when the path doesn't exist (a removed block, a missing key). */
export function getAt(value: unknown, segments: Segment[]): unknown {
  let current = value;
  for(const segment of segments) {
    current = step(current, segment);
    if(current === undefined) return undefined;
  }
  return current;
}

/** Whether every container on the way to the path exists, so a value can be set there. */
export function parentExists(value: unknown, segments: Segment[]): boolean {
  return segments.length === 0 || getAt(value, segments.slice(0, -1)) !== undefined;
}
