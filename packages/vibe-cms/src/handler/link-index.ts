import { or, sql, type SQL } from "drizzle-orm";
import { documents } from "../db/schema.ts";
import { getSchema, type AnyConfig } from "../config.ts";
import type { LinkTarget, RefSchema } from "../schema/types.ts";
import { findReferences, readTextLinks } from "../schema/validate/index.ts";
import { all, getMeta } from "./db.ts";
import type { D1, D1Statement, ExecutionContext } from "./platform.ts";

/**
 * `vibe_links`: what every stored copy of a document points at, so "what points at this?" is an indexed
 * lookup instead of a read of every document.
 *
 * - Rows come from `findReferences` with the current schema: refs, link fields, rich text link nodes (with
 *   their sections) and assets, in each document's live copy and everyone's branches. Plain-string button
 *   links (`fromText`) aren't indexed: they name an address, not a document, and which document owns an
 *   address changes when pages move. They become document links the next time someone saves them.
 * - Every write that changes a copy adds `copyStatements` (or `dropStatements`) to its own batch, after the
 *   write, so the index changes in the same transaction as the content.
 * - Triggers (`linkTriggers`) mark each written copy in `vibe_link_stale`, and the write's statements clear
 *   the mark. A copy left marked (a backfill, a restore, a schema change, any write that didn't maintain the
 *   index) is refreshed in rounds by `LinkIndex.refresh`, and `LinkIndex.ready` says no until none is left, so
 *   lookups fall back to reading documents meanwhile and never answer from a stale index.
 * - It's derived data: backups leave it out, and a restore marks every copy for a rebuild.
 */

/** Bump when what's derived from a copy changes, so every site rebuilds its index once. */
const FORMAT = 1;
const META_KEY = "link_index";
/** Copies per refresh round: a round's reads bind three parameters per copy, and D1 takes 100. */
const ROUND = 30;

export const LIVE_COPY = "live";

/** What `vibe_meta.link_index` holds once the index is built for this format and schema. */
export function linkIndexVersion(schemaHash: string): string {
  return `${FORMAT}:${schemaHash}`;
}

/**
 * True while the index is meant for `version`. A write or refresh only clears its copy's mark under it: while
 * another deployment's schema is the index's (both run for a while during a deploy), what this one derived
 * stays marked, and the index's own schema derives it again.
 */
function builtFor(version: string): SQL {
  return sql`EXISTS (SELECT 1 FROM vibe_meta WHERE key = ${META_KEY} AND value = ${version})`;
}

/** The `copy` of someone's branch. */
export function branchCopy(owner: string): string {
  return `branch:${owner}`;
}

export type LinkKind = "ref" | "link" | "richtext" | "asset";

/** One indexed reference, as a copy holds it. `path` is JSON: keys and indexes to the field. */
export interface IndexedLink {
  path: string,
  kind: LinkKind,
  to_type: string | null,
  to_id: string,
  anchor: string | null
}

/** Everything a stored copy of a `type` document points at, read with the current schema. */
export function linksIn(config: AnyConfig, type: string, json: string | null): IndexedLink[] {
  if(json === null || !(type in config.schemas)) return [];
  const schema = getSchema(config, type);
  let value: unknown;
  try {
    value = readTextLinks(schema, JSON.parse(json));
  } catch {
    return [];
  }
  const out: IndexedLink[] = [];
  for(const found of findReferences(schema, value)) {
    if(found.kind === "asset") {
      out.push({ path: JSON.stringify(found.path), kind: "asset", to_type: null, to_id: (found.value as { asset: string }).asset, anchor: null });
    } else if(found.kind === "link") {
      // Its path is the link's `to`; the row names the field.
      const target = found.value as LinkTarget;
      out.push({ path: JSON.stringify(found.path.slice(0, -1)), kind: "link", to_type: target.type, to_id: target.id, anchor: found.anchor ?? null });
    } else {
      const to = (found.schema as RefSchema).to;
      const target = to ? { type: to, id: found.value as string } : found.value as LinkTarget;
      out.push({
        path: JSON.stringify(found.node ? found.path.slice(0, -1) : found.path),
        kind: found.node ? "richtext" : "ref",
        to_type: target.type,
        to_id: target.id,
        anchor: found.anchor ?? null
      });
    }
  }
  return out;
}

/** One copy of a document: its live copy (`owner` null) or someone's branch. */
export interface CopyKey {
  id: string,
  locale: string,
  owner: string | null
}

function copyName(key: CopyKey): string {
  return key.owner === null ? LIVE_COPY : branchCopy(key.owner);
}

/** True while the copy holds exactly `json` (null: it doesn't exist, or for live, isn't published). */
function holds(key: CopyKey, json: string | null): SQL {
  if(key.owner === null) return sql`EXISTS (SELECT 1 FROM vibe_documents WHERE id = ${key.id} AND locale = ${key.locale} AND published IS ${json})`;
  const branch = sql`FROM vibe_branches WHERE id = ${key.id} AND locale = ${key.locale} AND owner = ${key.owner}`;
  return json === null ? sql`NOT EXISTS (SELECT 1 ${branch})` : sql`EXISTS (SELECT 1 ${branch} AND data = ${json})`;
}

const INSERT_COLUMNS = "from_id, from_locale, copy, from_type, path, kind, to_type, to_id, anchor";
const FROM_JSON = "json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]')";

function encode(rows: IndexedLink[]): string {
  return JSON.stringify(rows.map(row => [row.path, row.kind, row.to_type, row.to_id, row.anchor]));
}

/**
 * The statements that set one copy's rows to what `json` holds (none when it's null), for the batch that
 * writes it, after the write. `guarded` for writes that may not happen (an update that only applies if no
 * one saved since, an insert that does nothing on conflict): the rows change only if the copy then holds `json`.
 */
export function copyStatements(config: AnyConfig, version: string, type: string, key: CopyKey, json: string | null, options: { guarded?: boolean } = {}): SQL[] {
  const copy = copyName(key);
  const rows = linksIn(config, type, json);
  const guard = options.guarded ? holds(key, json) : null;
  const and = guard ? sql` AND ${guard}` : sql``;
  return [
    sql`DELETE FROM vibe_links WHERE from_id = ${key.id} AND from_locale = ${key.locale} AND copy = ${copy}${and}`,
    ...rows.length ? [sql`INSERT INTO vibe_links (${sql.raw(INSERT_COLUMNS)}) SELECT ${key.id}, ${key.locale}, ${copy}, ${type}, ${sql.raw(FROM_JSON)} FROM json_each(${encode(rows)})${guard ? sql` WHERE ${guard}` : sql``}`] : [],
    sql`DELETE FROM vibe_link_stale WHERE id = ${key.id} AND locale = ${key.locale} AND copy = ${copy}${and} AND ${builtFor(version)}`
  ];
}

/** For a batch that deletes a document (or one translation) with all its branches, after the deletes. */
export function dropStatements(id: string, locale?: string): SQL[] {
  return locale === undefined
    ? [sql`DELETE FROM vibe_links WHERE from_id = ${id}`, sql`DELETE FROM vibe_link_stale WHERE id = ${id}`]
    : [sql`DELETE FROM vibe_links WHERE from_id = ${id} AND from_locale = ${locale}`, sql`DELETE FROM vibe_link_stale WHERE id = ${id} AND locale = ${locale}`];
}

/** Empties the index and marks every copy for a rebuild. For restores, and when the schema changes. */
export const resetStatements = [
  "DELETE FROM vibe_links",
  "DELETE FROM vibe_link_stale",
  `INSERT INTO vibe_link_stale (id, locale, copy, seq) SELECT id, locale, '${LIVE_COPY}', random() >> 11 FROM vibe_documents`,
  "INSERT INTO vibe_link_stale (id, locale, copy, seq) SELECT id, locale, 'branch:' || owner, random() >> 11 FROM vibe_branches"
];

function mark(row: string, copy: string): string {
  return `DELETE FROM vibe_link_stale WHERE id = ${row}.id AND locale = ${row}.locale AND copy = ${copy};
  INSERT INTO vibe_link_stale (id, locale, copy, seq) VALUES (${row}.id, ${row}.locale, ${copy}, random() >> 11);`;
}

/**
 * Triggers that mark a copy in `vibe_link_stale` on every write to it, whoever makes it. Delete, then insert, as
 * the variable triggers do: a conflict clause in a trigger gives way to the writing statement's own. A type
 * change marks the branches too, since their rows carry the type.
 */
export const linkTriggers: Array<{ name: string, sql: string }> = [
  ["documents_insert", "AFTER INSERT ON vibe_documents", mark("NEW", `'${LIVE_COPY}'`)],
  ["documents_update", "AFTER UPDATE OF published ON vibe_documents", mark("NEW", `'${LIVE_COPY}'`)],
  ["documents_type", "AFTER UPDATE OF type ON vibe_documents WHEN OLD.type IS NOT NEW.type", `${mark("NEW", `'${LIVE_COPY}'`)}
  DELETE FROM vibe_link_stale WHERE id = NEW.id AND locale = NEW.locale AND copy != '${LIVE_COPY}';
  INSERT INTO vibe_link_stale (id, locale, copy, seq) SELECT id, locale, 'branch:' || owner, random() >> 11 FROM vibe_branches WHERE id = NEW.id AND locale = NEW.locale;`],
  ["documents_delete", "AFTER DELETE ON vibe_documents", mark("OLD", `'${LIVE_COPY}'`)],
  ["branches_insert", "AFTER INSERT ON vibe_branches", mark("NEW", "'branch:' || NEW.owner")],
  ["branches_update", "AFTER UPDATE OF data ON vibe_branches", mark("NEW", "'branch:' || NEW.owner")],
  ["branches_delete", "AFTER DELETE ON vibe_branches", mark("OLD", "'branch:' || OLD.owner")]
].map(([name, when, body]) => ({ name: `vibe_link_stale_${name}`, sql: `CREATE TRIGGER vibe_link_stale_${name} ${when} BEGIN\n  ${body}\nEND` }));

// Times and flags, not promises: on Workers a promise settles only in the request that created it, so one
// request can't await another's check, and a cleanup scheduled by a request that ended never runs.
interface Isolate {
  /** Whether the once-per-isolate check that the index was built for this format and schema passed. */
  checked?: boolean,
  /** When a refresh after the response started, so only one runs at a time. */
  drainingSince?: number,
  warmed?: boolean
}

/** A drain still marked running after this long was cut off with its request. */
const DRAIN_STALE = 5 * 60_000;

const isolates = new WeakMap<object, Isolate>();

/** The index's upkeep and readiness for one site: `owner` is per isolate (the engine's state), so are its checks. */
export class LinkIndex {
  constructor(
    private readonly owner: object,
    private readonly db: D1,
    private readonly config: AnyConfig,
    private readonly schemaHash: string
  ) {}

  get version(): string {
    return linkIndexVersion(this.schemaHash);
  }

  private get isolate(): Isolate {
    let isolate = isolates.get(this.owner);
    if(!isolate) isolates.set(this.owner, isolate = {});
    return isolate;
  }

  /**
   * Once per isolate: starts a rebuild when the index was built for another format or schema, or never.
   * Requests before the first check passes each make it. Two resetting at once is harmless: each marks every copy again.
   */
  async ensure(): Promise<void> {
    const isolate = this.isolate;
    if(isolate.checked) return;
    const version = this.version;
    if(await getMeta(this.db, META_KEY) !== version) {
      await this.db.batch([
        ...resetStatements.map(statement => this.db.prepare(statement)),
        this.db.prepare("INSERT OR REPLACE INTO vibe_meta (key, value) VALUES (?, ?)").bind(META_KEY, version)
      ]);
    }
    isolate.checked = true;
  }

  /**
   * Re-reads up to `rounds` rounds of marked copies and writes their rows. A copy written again since it was
   * read keeps its mark (its `seq` changed, or the write cleared it with rows of its own), and this leaves it
   * alone. Answers whether no copy is marked any more.
   */
  async refresh(rounds: number): Promise<boolean> {
    for(let round = 0; round < rounds; round++) {
      // With the index's version: another deployment (another schema) may have rebuilt it since this isolate checked.
      const read = await all<{ version: string | null, id: string | null, locale: string, copy: string, seq: number }>(this.db,
        `SELECT (SELECT value FROM vibe_meta WHERE key = ?) AS version, s.* FROM (SELECT 1) LEFT JOIN (SELECT id, locale, copy, seq FROM vibe_link_stale LIMIT ${ROUND}) s`,
        [META_KEY]);
      if(read[0]?.version !== this.version) {
        // Not built for this schema: answer no, and check again (rebuilding for this one) next time.
        this.isolate.checked = undefined;
        return false;
      }
      const stale = read.filter(s => s.id !== null) as Array<{ id: string, locale: string, copy: string, seq: number }>;
      if(!stale.length) return true;
      const live = stale.filter(s => s.copy === LIVE_COPY);
      const branches = stale.filter(s => s.copy !== LIVE_COPY);
      const copies = new Map<string, { type: string, json: string | null }>();
      if(live.length) {
        const rows = await all<{ id: string, locale: string, type: string, published: string | null }>(this.db,
          `SELECT id, locale, type, published FROM vibe_documents WHERE ${live.map(() => "(id = ? AND locale = ?)").join(" OR ")}`,
          live.flatMap(s => [s.id, s.locale]));
        for(const row of rows) copies.set(`${row.id}\u0000${row.locale}\u0000${LIVE_COPY}`, { type: row.type, json: row.published });
      }
      if(branches.length) {
        const rows = await all<{ id: string, locale: string, owner: string, type: string, data: string }>(this.db,
          `SELECT b.id, b.locale, b.owner, d.type, b.data FROM vibe_branches b JOIN vibe_documents d ON d.id = b.id AND d.locale = b.locale
            WHERE ${branches.map(() => "(b.id = ? AND b.locale = ? AND b.owner = ?)").join(" OR ")}`,
          branches.flatMap(s => [s.id, s.locale, s.copy.slice("branch:".length)]));
        for(const row of rows) copies.set(`${row.id}\u0000${row.locale}\u0000${branchCopy(row.owner)}`, { type: row.type, json: row.data });
      }
      const statements: D1Statement[] = [];
      for(const s of stale) {
        const found = copies.get(`${s.id}\u0000${s.locale}\u0000${s.copy}`);
        const rows = found ? linksIn(this.config, found.type, found.json) : [];
        const marked = "EXISTS (SELECT 1 FROM vibe_link_stale WHERE id = ? AND locale = ? AND copy = ? AND seq = ?)";
        const key = [s.id, s.locale, s.copy, s.seq];
        statements.push(this.db.prepare(`DELETE FROM vibe_links WHERE from_id = ? AND from_locale = ? AND copy = ? AND ${marked}`).bind(s.id, s.locale, s.copy, ...key));
        if(rows.length) {
          statements.push(this.db.prepare(`INSERT INTO vibe_links (${INSERT_COLUMNS}) SELECT ?, ?, ?, ?, ${FROM_JSON} FROM json_each(?) WHERE ${marked}`)
            .bind(s.id, s.locale, s.copy, found!.type, encode(rows), ...key));
        }
        statements.push(this.db.prepare("DELETE FROM vibe_link_stale WHERE id = ? AND locale = ? AND copy = ? AND seq = ? AND EXISTS (SELECT 1 FROM vibe_meta WHERE key = ? AND value = ?)")
          .bind(...key, META_KEY, this.version));
      }
      await this.db.batch(statements);
    }
    const left = await all<{ built: number, marked: number }>(this.db,
      "SELECT EXISTS (SELECT 1 FROM vibe_meta WHERE key = ? AND value = ?) AS built, EXISTS (SELECT 1 FROM vibe_link_stale) AS marked",
      [META_KEY, this.version]);
    return Boolean(left[0]?.built) && !left[0]?.marked;
  }

  /**
   * Whether lookups can trust the index: built for this schema, and no copy marked. Refreshes a couple of
   * rounds first, which is all there is after the odd unmaintained write; a backfill carries on after the response.
   */
  async ready(ctx?: ExecutionContext): Promise<boolean> {
    await this.ensure();
    if(await this.refresh(2)) return true;
    this.drain(ctx);
    return false;
  }

  /** On an isolate's first request: brings the index up to date after the response, without holding it up. */
  warm(ctx: ExecutionContext | undefined) {
    const isolate = this.isolate;
    if(isolate.warmed || !ctx) return;
    isolate.warmed = true;
    this.drain(ctx);
  }

  /** Refreshes in the background, up to a few thousand copies per request: a big backfill spreads over several. */
  drain(ctx: ExecutionContext | undefined, rounds = 60) {
    const isolate = this.isolate;
    const now = Date.now();
    if(!ctx || (isolate.drainingSince !== undefined && now - isolate.drainingSince < DRAIN_STALE)) return;
    isolate.drainingSince = now;
    ctx.waitUntil(this.ensure().then(() => this.refresh(rounds))
      .catch(error => console.error("vibe-cms: refreshing the link index failed", error))
      .finally(() => {
        if(isolate.drainingSince === now) isolate.drainingSince = undefined;
      }));
  }
}

/**
 * Matches a document whose live copy or any branch references `id`. Uses `instr` rather than `LIKE`: D1 caps
 * LIKE patterns at 50 bytes (so IDs of 47+ characters failed), and `instr` also keeps `%` and `_` literal.
 */
export function mentions(id: string): SQL {
  const needle = `"${id}"`;
  return or(
    sql`instr(${documents.published}, ${needle}) > 0`,
    sql`EXISTS (SELECT 1 FROM vibe_branches b WHERE b.id = ${documents.id} AND b.locale = ${documents.locale} AND instr(b.data, ${needle}) > 0)`
  )!;
}
