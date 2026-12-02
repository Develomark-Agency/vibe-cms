/**
 * Fractional indexing for `ordered: true` collections: each document's position is a string, and documents
 * sort by comparing them as text (SQLite's default BINARY collation, the same as JavaScript's `<`). A key
 * can always be made between any two, so a move rewrites only the document that moved.
 *
 * Keys use the digits `0-9A-Za-z` in ASCII order and never end in `0`, so there is always room between two
 * of them. Appending keeps keys short: one character for the first 61 documents, then one more per 61.
 */
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = DIGITS.length;

function digit(char: string | undefined): number {
  return char === undefined ? 0 : DIGITS.indexOf(char);
}

/** A key strictly between `a` and `b`; `""` is before everything and `null` after everything. */
function midpoint(a: string, b: string | null): string {
  if(b !== null) {
    let n = 0;
    while((a[n] ?? "0") === b[n]) n++;
    if(n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const low = digit(a[0]);
  const high = b === null ? BASE : digit(b[0]);
  if(high - low > 1) return DIGITS[Math.round((low + high) / 2)]!;
  if(b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[low] + midpoint(a.slice(1), null);
}

/** A key after `a`, as short as it can be: the next digit, or `z` and on. */
function after(a: string): string {
  const first = digit(a[0]);
  if(a && first < BASE - 1) return DIGITS[first + 1]!;
  if(!a) return DIGITS[1]!;
  return DIGITS[BASE - 1] + after(a.slice(1));
}

/** Whether a string is a key this module could have made. */
export function isPositionKey(key: unknown): key is string {
  return typeof key === "string" && /^[0-9A-Za-z]*[1-9A-Za-z]$/.test(key);
}

/**
 * A key between two others: `null` for `before` means the start, `null` for `after` the end. Throws when
 * they're out of order or equal.
 */
export function positionBetween(before: string | null, next: string | null): string {
  if(before !== null && next !== null && before >= next) throw new Error(`Position keys out of order: "${before}" isn't before "${next}"`);
  if(next === null) return after(before ?? "");
  return midpoint(before ?? "", next);
}

/** `count` keys in order, after `start` (or from the beginning). */
export function positionsAfter(start: string | null, count: number): string[] {
  const keys: string[] = [];
  let last = start;
  for(let i = 0; i < count; i++) keys.push(last = positionBetween(last, null));
  return keys;
}
