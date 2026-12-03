import { getSchema, HttpError } from "../../config.ts";
import type { SerializedQuery, QueryArgs, DocumentMeta } from "../../query/index.ts";
import type { DocumentData, ObjectSchema } from "../../schema/types.ts";
import { hasLinks, hasTextLinks, readTextLinks, shapeMismatches } from "../../schema/validate/index.ts";
import { hasSections, resolveSections } from "../../sections.ts";
import { require } from "../auth.ts";
import { all, first } from "../db.ts";
import type { HookArgs } from "../plugins.ts";
import { SqlBuilder } from "../sql.ts";
import { formatDefaults, mergeValues, VARIABLES_ID, VARIABLES_TYPE, VariableResolver } from "../../variables/index.ts";
import type { Doc, Engine } from "./index.ts";
import { iso, documentStatus, workingColumns, type WorkingRow } from "./rows.ts";
import { targetKey } from "../../links.ts";
import { mightUseVariables } from "../../variables/index.ts";

/** Rebuilds a value with every asset usage passed through `fn`. */
/**
 * Published reads fail with the documents and fields whose stored values no longer fit the schema,
 * rather than returning values of the wrong type (or failing deep inside D1).
 */
function checkStoredShape(type: string, schema: ObjectSchema, docs: Doc[]) {
  const found = docs.flatMap(doc => shapeMismatches(schema, doc).map(m => ({ type, id: doc.id, locale: doc.$meta.locale, ...m })));
  if(found.length === 0) return;
  const [first] = found;
  const field = first!.path.join(".");
  const more = found.length > 1 ? ` (and ${found.length - 1} more; see details)` : "";
  throw new HttpError(
    409,
    `Stored content doesn't match the schema: ${type} ${first!.id} (${first!.locale}) has ${first!.found} in "${field}", which expects ${first!.expected}${more}. `
    + "The field's type probably changed after this was published. Fix the document in the editor, or move the data to a new field: `vibe-cms docs schema-changes`.",
    { mismatches: found.slice(0, 20) }
  );
}

/** Reading documents the way the site's queries ask for them: resolved, expanded, and with variables filled in. */
export const queryMethods = {
  async execute(this: Engine, queries: SerializedQuery[]): Promise<unknown[]> {
    return Promise.all(queries.map(query => this.run(query)));
  },

  async run(this: Engine, query: SerializedQuery): Promise<unknown> {
    const drafts = Boolean(query.drafts);
    const args = query.args ?? {};
    // Any type's: it answers only for the types this reader may read.
    if(query.op === "linkFor") {
      if(typeof args.path !== "string") throw new HttpError(400, "linkFor needs a path");
      return this.linkFor(args.path, { locale: args.locale, drafts });
    }
    if(drafts && !this.scope.trusted) require(this.state, this.scope.session, { action: "read", type: query.type });
    getSchema(this.config, query.type);
    switch(query.op) {
      case "urlOf": {
        if(typeof args.id !== "string") throw new HttpError(400, "urlOf needs an id");
        const target = { type: query.type, id: args.id };
        return (await this.linkUrls([target], this.locale(args.locale), drafts)).get(targetKey(target)) ?? null;
      }
      case "findMany":
        return this.find(query.type, args, drafts);
      case "findFirst":
        return (await this.find(query.type, { ...args, limit: 1 }, drafts))[0] ?? null;
      case "findById":
        if(typeof args.id !== "string") throw new HttpError(400, "findById needs an id");
        return (await this.find(query.type, { ...args, where: { op: "eq", path: ["id"], value: args.id }, limit: 1 }, drafts))[0] ?? null;
      case "count":
        return this.count(query.type, args, drafts);
      default:
        throw new HttpError(400, `Unknown query op "${(query as { op: string }).op}"`);
    }
  },

  /** Rows for a type in one locale, falling back to the default locale per document. */
  source(this: Engine, type: string, locale: string, drafts: boolean): { sql: string, params: unknown[] } {
    const published = drafts ? "" : " AND d.published IS NOT NULL";
    if(locale === this.defaultLocale) {
      return { sql: `(SELECT ${workingColumns()} FROM vibe_documents d WHERE d.type = ? AND d.locale = ?${published})`, params: [this.reader, type, locale] };
    }
    return {
      sql: `(SELECT * FROM (SELECT ${workingColumns()}, ROW_NUMBER() OVER (PARTITION BY d.id ORDER BY CASE d.locale WHEN ? THEN 0 ELSE 1 END) AS rn
        FROM vibe_documents d WHERE d.type = ? AND d.locale IN (?, ?)${published}) WHERE rn = 1)`,
      params: [this.reader, locale, type, locale, this.defaultLocale]
    };
  },

  async count(this: Engine, type: string, args: QueryArgs, drafts: boolean): Promise<number> {
    const locale = this.locale(args.locale);
    const source = this.source(type, locale, drafts);
    const sql = new SqlBuilder(drafts ? "c.draft" : "c.published");
    const where = sql.where(args.where);
    const row = await first<{ n: number }>(this.db, `SELECT COUNT(*) AS n FROM ${source.sql} c WHERE ${where}`, [
      ...source.params,
      ...sql.params
    ]);
    return row?.n ?? 0;
  },

  async find(this: Engine, type: string, args: QueryArgs, drafts: boolean): Promise<Doc[]> {
    const locale = this.locale(args.locale);
    const source = this.source(type, locale, drafts);
    const sql = new SqlBuilder(drafts ? "c.draft" : "c.published");
    const where = sql.where(args.where);
    const order = args.orderBy?.length || !this.isOrdered(type)
      ? sql.orderBy(args.orderBy?.length ? args.orderBy : [{ path: ["$updatedAt"], dir: "desc" }], "")
      : sql.orderBy([{ path: ["$order"], dir: "asc" }], "");
    const limit = Math.min(Math.max(args.limit ?? 100, 0), 1000);
    const rows = await all<WorkingRow>(
      this.db,
      `SELECT c.id, c.type, c.locale, c.draft, c.published, c.pending, c.pending_by, c.created_at, c.updated_at, c.published_at
       FROM ${source.sql} c WHERE ${where} ORDER BY ${order}, c.id LIMIT ? OFFSET ?`,
      [...source.params, ...sql.params, limit, Math.max(args.offset ?? 0, 0)]
    );
    const schema = getSchema(this.config, type);
    let docs = rows.map(row => this.toDoc(row, drafts));
    if(type !== VARIABLES_TYPE) docs = await this.fillVariables(schema, docs, rows.map(row => (drafts ? row.draft : row.published) ?? ""), locale, drafts);
    // Drafts may be invalid by design; a published copy that doesn't fit was stored under an older schema.
    if(!drafts) checkStoredShape(type, schema, docs);
    docs = await this.resolveAssets(schema, docs);
    // Each block with a Section ID comes back with its ID as `anchor`: the typed one, else its default.
    if(hasSections(schema)) docs = docs.map(doc => resolveSections(schema, doc));
    if(hasTextLinks(schema)) docs = await this.matchTextLinks(schema, docs, locale, drafts);
    if(hasLinks(schema)) docs = await this.resolveLinks(schema, docs, locale, drafts);
    if(args.with) await this.expand(type, docs, args.with, locale, drafts);
    if(this.state.plugins.has.read) {
      for(const doc of docs) {
        // The engine is type-erased: published reads are valid documents, drafts may not be.
        const output = { type, drafts, doc: doc as DocumentData } as HookArgs<"content.read">[1];
        await this.state.plugins.transform("content.read", { type, drafts }, output);
        Object.assign(doc, output.doc);
      }
    }
    return docs;
  },

  /**
   * The site's variable values in a locale, the default locale's filling what it leaves unset: live, or
   * with `drafts` this reader's working copy.
   */
  async variableValues(this: Engine, localeInput: string | undefined, drafts: boolean): Promise<DocumentData> {
    if(!this.config.schemas[VARIABLES_TYPE]) return {};
    const locale = this.locale(localeInput);
    const rows = await all<WorkingRow>(this.db,
      `SELECT ${workingColumns()} FROM vibe_documents d WHERE d.type = ? AND d.id = ? AND d.locale IN (?, ?)`,
      [this.reader, VARIABLES_TYPE, VARIABLES_ID, locale, this.defaultLocale]);
    function copy(loc: string): DocumentData | null {
      const row = rows.find(r => r.locale === loc);
      const json = row ? (drafts ? row.draft : row.published) : null;
      return json ? JSON.parse(json) as DocumentData : null;
    }
    return locale === this.defaultLocale ? copy(locale) ?? {} : mergeValues(copy(locale), copy(this.defaultLocale));
  },

  /** Fills in variables for one locale, live or as this reader's drafts. One per request and locale. */
  variableResolver(this: Engine, localeInput: string | undefined, drafts: boolean): Promise<VariableResolver> {
    const locale = this.locale(localeInput);
    const key = `${locale}\u0000${drafts}`;
    let resolver = this.resolvers.get(key);
    if(!resolver) {
      resolver = (async () => {
        const [values, stored] = await Promise.all([this.variableValues(locale, drafts), this.storedSite()]);
        const siteName = stored.name ?? (this.scope.origin ? new URL(this.scope.origin).hostname : "");
        return new VariableResolver(this.config, values, { locale, siteName, ...formatDefaults(this.config) });
      })();
      resolver.catch(() => this.resolvers.delete(key));
      this.resolvers.set(key, resolver);
    }
    return resolver;
  },

  /** Query results with their variables filled in. Only documents whose JSON could hold a use are walked. */
  async fillVariables(this: Engine, schema: ObjectSchema, docs: Doc[], json: string[], locale: string, drafts: boolean): Promise<Doc[]> {
    if(!json.some(mightUseVariables)) return docs;
    const resolver = await this.variableResolver(locale, drafts);
    return docs.map((doc, i) => (mightUseVariables(json[i]!) ? resolver.resolve(schema, doc) as Doc : doc));
  },

  /** A document of `type` with its variables filled in, as a query would return it (before files and `with:`). */
  async resolveDocument(this: Engine, type: string, doc: DocumentData, options: { locale?: string, drafts?: boolean } = {}): Promise<DocumentData> {
    if(!this.config.schemas[type]) throw new HttpError(400, `Unknown content type "${type}"`);
    const drafts = Boolean(options.drafts);
    if(drafts && !this.scope.trusted) require(this.state, this.scope.session, { action: "read", type: VARIABLES_TYPE });
    if(type === VARIABLES_TYPE || !mightUseVariables(JSON.stringify(doc) ?? "")) return doc;
    return (await this.variableResolver(options.locale, drafts)).resolve(getSchema(this.config, type), doc) as DocumentData;
  },

  /** Text with its variables filled in, as a query would return it in a text field. */
  async resolveText(this: Engine, text: string, options: { locale?: string, drafts?: boolean } = {}): Promise<{ text: string }> {
    const drafts = Boolean(options.drafts);
    if(drafts && !this.scope.trusted) require(this.state, this.scope.session, { action: "read", type: VARIABLES_TYPE });
    return { text: (await this.variableResolver(options.locale, drafts)).text(text) };
  },

  toDoc(this: Engine, row: WorkingRow, drafts: boolean): Doc {
    const data = readTextLinks(getSchema(this.config, row.type), JSON.parse((drafts ? row.draft : row.published) ?? "{}")) as DocumentData;
    return {
      ...data,
      id: row.id,
      $meta: {
        locale: row.locale,
        createdAt: iso(row.created_at)!,
        updatedAt: iso(row.updated_at)!,
        publishedAt: iso(row.published_at),
        status: documentStatus(row),
        // Who's editing is for signed-in editors, not published reads.
        ...(drafts ? { pending: JSON.parse(row.pending_by ?? "[]") as NonNullable<DocumentMeta["pending"]> } : {})
      }
    };
  }
};
