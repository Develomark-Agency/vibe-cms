import { getSchema, HttpError } from "../../config.ts";
import type { DocumentData, TextSchema } from "../../schema/types.ts";
import { isRecord, validate } from "../../schema/validate/index.ts";
import { can, require, type Permit } from "../auth.ts";
import { all, getMeta, run } from "../db.ts";
import type { D1Statement } from "../platform.ts";
import { checkUses, findUses, findVariable, formatterRegistry, isVariableKey, mergeValues, renameUses, readsVariables, suggestVariable, valueAt, variableList, VARIABLES_ID, VARIABLES_TYPE, VariableResolver, type VariableInfo } from "../../variables/index.ts";
import { toJsonSchema } from "../../schema/standard.ts";
import { documentStatus } from "./rows.ts";
import { mightUseVariables } from "../../variables/index.ts";
import { unwrapOptional } from "../../schema/builders.ts";
import type { Engine } from "./index.ts";

/** Values by dot path down to each leaf, as JSON, to compare two sets of variables key by key. */
function flattenValues(value: unknown, prefix = "", out: Record<string, string> = {}): Record<string, string> {
  if(isRecord(value) && !Array.isArray(value)) {
    for(const [key, item] of Object.entries(value)) flattenValues(item, prefix ? `${prefix}.${key}` : key, out);
  } else if(prefix && value !== undefined && value !== null) {
    out[prefix] = JSON.stringify(value);
  }
  return out;
}

/** A document row with its branches' copies, as the usage index reads it. */
interface UseSource {
  id: string,
  type: string,
  locale: string,
  published: string | null,
  /** JSON array of the branches' `data`. */
  branches: string
}

/** Site-wide variables: their values per language, where they're used, renaming and publishing them. */
export const variablesMethods = {
  /**
   * Every variable with its value in a locale: your working copy (`value`), the live one (`published`),
   * and in another locale the default locale's (`inherited`) that shows while it's unset. Also the
   * formatters content can use, and the variables document's state.
   */
  async listVariables(this: Engine, localeInput?: string) {
    const locale = this.locale(localeInput);
    if(!this.scope.trusted || this.scope.session) require(this.state, this.scope.session, { action: "read", type: VARIABLES_TYPE });
    const enabled = Boolean(this.config.schemas[VARIABLES_TYPE]);
    const [draft, live, inherited, own] = await Promise.all([
      this.variableValues(locale, true),
      this.variableValues(locale, false),
      locale === this.defaultLocale ? Promise.resolve(null) : this.variableValues(this.defaultLocale, true),
      enabled ? this.ownVariables(locale) : Promise.resolve(null)
    ]);
    const resolver = await this.variableResolver(locale, true);
    const variables = variableList(this.config).map(info => this.variableRow(info, resolver, draft, live, inherited, own));
    const registry = formatterRegistry(this.config);
    return {
      locale,
      enabled,
      variables,
      formatters: registry.all().map(formatter => ({
        name: formatter.id,
        label: formatter.label,
        ...(formatter.description ? { description: formatter.description } : {}),
        ...(formatter.plugin ? { plugin: formatter.plugin } : {}),
        input: typeof formatter.input === "string" ? [formatter.input] : [...formatter.input],
        output: formatter.output,
        args: formatter.args ? toJsonSchema(formatter.args) : null
      })),
      document: enabled ? await this.getDocument(VARIABLES_TYPE, VARIABLES_ID, locale).catch(error => {
        if(error instanceof HttpError && error.status === 404) return null;
        throw error;
      }) : null
    };
  },

  /** One variable, as `listVariables` describes it. */
  async getVariable(this: Engine, key: string, localeInput?: string) {
    const listing = await this.listVariables(localeInput);
    const found = listing.variables.find(variable => variable.key === key);
    if(!found) throw new HttpError(404, `No variable "${key}"${suggestVariable(this.config, key) ? `. Did you mean "${suggestVariable(this.config, key)}"?` : ""}`);
    return { locale: listing.locale, ...found };
  },

  /** The values this locale's own copy sets, without the default locale's. */
  async ownVariables(this: Engine, locale: string): Promise<DocumentData | null> {
    const row = (await this.workingRows(VARIABLES_ID)).find(r => r.type === VARIABLES_TYPE && r.locale === locale);
    return row?.draft ? JSON.parse(row.draft) as DocumentData : null;
  },

  variableRow(this: Engine, info: VariableInfo, resolver: VariableResolver, draft: DocumentData, live: DocumentData, inherited: DocumentData | null, own: DocumentData | null) {
    const value = info.builtin ? resolver.value(info.key) : valueAt(draft, info.key);
    return {
      key: info.key,
      label: info.label,
      ...(info.description ? { description: info.description } : {}),
      type: info.schema.type,
      /** What it is in text: `text`, `number`, `date` or `boolean`; null when it can only be bound to a whole field. */
      kind: info.kind,
      builtin: info.builtin,
      schema: toJsonSchema(info.schema),
      value: value ?? null,
      /** As text, the way `{{key}}` reads with no formatters. */
      text: info.kind ? resolver.format({ key: info.key }) : null,
      published: info.builtin ? value ?? null : valueAt(live, info.key) ?? null,
      ...(inherited && !info.builtin ? { inherited: valueAt(inherited, info.key) ?? null, own: own ? valueAt(own, info.key) !== undefined : false } : {})
    };
  },

  /**
   * Sets variables in your copy of the variables document, a candidate for publishing like any document's.
   * Keys are dot paths (`office.address.city`); null unsets one, so a translation shares the default
   * locale's again.
   */
  async setVariables(this: Engine, input: { values: Record<string, unknown>, locale?: string, publish?: boolean }) {
    if(!this.config.schemas[VARIABLES_TYPE]) throw new HttpError(404, "This site declares no variables (`variables` in vibe-cms.config.ts)");
    const locale = this.locale(input.locale);
    for(const key of Object.keys(input.values)) {
      const info = findVariable(this.config, key);
      if(!info) throw new HttpError(400, `No variable "${key}"${suggestVariable(this.config, key) ? `. Did you mean "${suggestVariable(this.config, key)}"?` : ""}`);
      if(info.builtin) throw new HttpError(400, `"${key}" is built in and can't be set`);
    }
    const row = (await this.workingRows(VARIABLES_ID)).find(r => r.type === VARIABLES_TYPE && r.locale === locale);
    const data = (row?.draft ? JSON.parse(row.draft) : {}) as DocumentData;
    for(const [key, value] of Object.entries(input.values)) {
      const parts = key.split(".");
      let target: Record<string, unknown> = data;
      for(const part of parts.slice(0, -1)) {
        if(!isRecord(target[part])) target[part] = {};
        target = target[part] as Record<string, unknown>;
      }
      const last = parts[parts.length - 1]!;
      if(value === null || value === undefined) delete target[last];
      else target[last] = value;
    }
    return this.save({ type: VARIABLES_TYPE, id: VARIABLES_ID, locale, data, ...(input.publish ? { publish: true } : {}) });
  },

  /**
   * Brings `vibe_variable_uses` up to date: re-reads each document written since the last call (the
   * triggers in `variableTriggers` mark them), or every document once after the config changes, since
   * which fields read variables and what fits where depend on it. A big first index carries over to
   * the next call rather than running past a request's limits.
   */
  async refreshUses(this: Engine): Promise<void> {
    const registry = formatterRegistry(this.config);
    const version = `${this.state.schemaHash}:${JSON.stringify(registry.all().map(f => [f.id, f.input, f.output]))}`;
    if(await getMeta(this.db, "variable_index") !== version) {
      await this.db.batch([
        this.db.prepare("DELETE FROM vibe_variable_uses"),
        this.db.prepare("INSERT OR REPLACE INTO vibe_variable_stale (id, locale, seq) SELECT id, locale, random() >> 11 FROM vibe_documents"),
        this.db.prepare("INSERT OR REPLACE INTO vibe_meta (key, value) VALUES ('variable_index', ?)").bind(version)
      ]);
    }
    // 50 documents a round: D1 takes at most 100 parameters a query.
    for(let round = 0; round < 100; round++) {
      const stale = await all<{ id: string, locale: string, seq: number }>(this.db, "SELECT id, locale, seq FROM vibe_variable_stale LIMIT 50");
      if(!stale.length) return;
      const rows = await all<UseSource>(this.db,
        `SELECT d.id, d.type, d.locale, d.published,
          (SELECT json_group_array(b.data) FROM vibe_branches b WHERE b.id = d.id AND b.locale = d.locale) AS branches
         FROM vibe_documents d WHERE ${stale.map(() => "(d.id = ? AND d.locale = ?)").join(" OR ")}`,
        stale.flatMap(s => [s.id, s.locale]));
      const found = new Map(rows.map(row => [`${row.id}\u0000${row.locale}`, row]));
      const statements: D1Statement[] = [];
      for(const s of stale) {
        statements.push(this.db.prepare("DELETE FROM vibe_variable_uses WHERE id = ? AND locale = ?").bind(s.id, s.locale));
        const row = found.get(`${s.id}\u0000${s.locale}`);
        for(const use of row ? this.usesIn(row) : []) {
          statements.push(this.db.prepare(
            "INSERT INTO vibe_variable_uses (id, locale, type, title, live, key, path, kind, checked, issue) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
          ).bind(s.id, s.locale, row!.type, use.title, use.live ? 1 : 0, use.key, use.path, use.kind, use.checked ? 1 : 0, use.issue));
        }
        // Only if nothing wrote to it since it was read: otherwise it stays marked for the next round.
        statements.push(this.db.prepare("DELETE FROM vibe_variable_stale WHERE id = ? AND locale = ? AND seq = ?").bind(s.id, s.locale, s.seq));
      }
      await this.db.batch(statements);
    }
  },

  /** The variables one document uses, in its live copy and every branch, once per key, field and copy. */
  usesIn(this: Engine, row: UseSource): Array<{ title: string, live: boolean, key: string, path: string, kind: string, checked: boolean, issue: string | null }> {
    if(row.type === VARIABLES_TYPE || !(row.type in this.config.schemas)) return [];
    const raw = [row.published ?? "", ...(JSON.parse(row.branches || "[]") as Array<string | null>).map(json => json ?? "")];
    const copies = raw.map((json, i) => ({ json, live: i === 0 })).filter(copy => copy.json && mightUseVariables(copy.json));
    if(!copies.length) return [];
    const schema = getSchema(this.config, row.type);
    const registry = formatterRegistry(this.config);
    const newest = raw.slice(1).filter(Boolean).at(-1) ?? row.published;
    const title = this.titleOf(row.type, newest ? JSON.parse(newest) as DocumentData : null);
    const out: ReturnType<Engine["usesIn"]> = [];
    const seen = new Set<string>();
    for(const copy of copies) {
      for(const use of findUses(schema, JSON.parse(copy.json) as DocumentData, registry)) {
        const path = use.path.join(".");
        const marker = `${use.key}\u0000${path}\u0000${copy.live}\u0000${use.where}`;
        if(seen.has(marker)) continue;
        seen.add(marker);
        const field = unwrapOptional(use.field) as TextSchema;
        const issues = checkUses(this.config, [use]).filter(issue => !issue.message.startsWith("Unknown variable"));
        out.push({
          title,
          live: copy.live,
          key: use.key,
          path,
          kind: use.where,
          checked: use.where === "text" && (field.min !== undefined || field.max !== undefined || field.format !== undefined || field.pattern !== undefined),
          issue: issues.length ? issues.map(issue => issue.message).join("; ") : null
        });
      }
    }
    return out;
  },

  /**
   * Changes every use of the variable `from` (and its nested keys) to `to`, for a key renamed in the
   * config. Each document is saved like any edit, as your copy, and republished only when it was live
   * with no unpublished changes, so drafts stay drafts. Documents you can't edit, and other people's
   * unpublished changes, are left as they are and listed. When `from` is no longer declared, its stored
   * value moves to `to` too, unless `to` has one. `dryRun` lists what would change.
   */
  async renameVariable(this: Engine, input: { from: string, to: string, dryRun?: boolean }) {
    this.writer({ action: "write", type: VARIABLES_TYPE });
    const allowed = (permit: Permit) => (this.scope.trusted && !this.scope.session) || can(this.state, this.scope.session, permit);
    const { from, to } = input;
    if(!isVariableKey(from)) throw new HttpError(400, `"${from}" isn't a variable key`);
    if(from === to) throw new HttpError(400, "Pick a different name to change it to");
    const target = findVariable(this.config, to);
    if(!target) throw new HttpError(400, `No variable "${to}"${suggestVariable(this.config, to) ? `. Did you mean "${suggestVariable(this.config, to)}"?` : ""}`);
    await this.refreshUses();
    const docs = await all<{ id: string, locale: string, type: string, title: string }>(this.db,
      "SELECT DISTINCT id, locale, type, title FROM vibe_variable_uses WHERE key = ? OR substr(key, 1, ?) = ? ORDER BY type, id, locale",
      [from, from.length + 1, `${from}.`]);
    const registry = formatterRegistry(this.config);
    const changed: Array<{ type: string, id: string, locale: string, title: string, uses: number, published: boolean }> = [];
    const skipped: Array<{ type: string, id: string, locale: string, title: string, reason: string }> = [];
    for(const doc of docs) {
      const base = { type: doc.type, id: doc.id, locale: doc.locale, title: doc.title };
      if(!(doc.type in this.config.schemas) || doc.type === VARIABLES_TYPE) continue;
      if(!allowed({ action: "write", type: doc.type, locale: doc.locale })) {
        skipped.push({ ...base, reason: "You can't edit this document" });
        continue;
      }
      const state = await this.getDocument(doc.type, doc.id, doc.locale);
      const result = state.draft ? renameUses(getSchema(this.config, doc.type), state.draft, from, to, registry) : { value: null, count: 0 };
      if(!result.count) {
        skipped.push({ ...base, reason: "Only in someone else's unpublished changes" });
        continue;
      }
      const publish = state.status === "published" && allowed({ action: "publish", type: doc.type, locale: doc.locale });
      if(!input.dryRun) {
        try {
          await this.save({ type: doc.type, id: doc.id, locale: doc.locale, data: result.value, baseUpdatedAt: state.updatedAt ?? 0, ...(publish ? { publish: true } : {}) });
        } catch (error) {
          skipped.push({ ...base, reason: error instanceof Error ? error.message : String(error) });
          continue;
        }
      }
      changed.push({ ...base, uses: result.count, published: publish });
    }
    // The value, from where the old key stored it, when the config no longer has it.
    const values: Array<{ locale: string, published: boolean }> = [];
    if(!findVariable(this.config, from) && !target.builtin) {
      for(const row of (await this.workingRows(VARIABLES_ID)).filter(r => r.type === VARIABLES_TYPE)) {
        const draft = row.draft ? JSON.parse(row.draft) as DocumentData : null;
        const value = valueAt(draft, from);
        if(value === undefined || valueAt(draft, to) !== undefined) continue;
        const publish = documentStatus(row) === "published" && allowed({ action: "publish", type: VARIABLES_TYPE, locale: row.locale });
        if(!input.dryRun) await this.setVariables({ values: { [to]: value }, locale: row.locale, ...(publish ? { publish: true } : {}) });
        values.push({ locale: row.locale, published: publish });
      }
    }
    return { changed, skipped, values, dryRun: Boolean(input.dryRun) };
  },

  /**
   * After any write to the variables: when their live values changed since the last time, tells
   * `variables.afterPublish` what changed and which live documents show it. The live values each
   * locale reads (its own over the default locale's) are kept in `vibe_meta` to compare against.
   */
  async variablesPublished(this: Engine): Promise<void> {
    const stored = await all<{ locale: string, published: string | null }>(this.db,
      "SELECT locale, published FROM vibe_documents WHERE id = ? AND type = ?", [VARIABLES_ID, VARIABLES_TYPE]);
    const live = new Map(stored.map(row => [row.locale, row.published ? JSON.parse(row.published) as DocumentData : null]));
    const base = live.get(this.defaultLocale) ?? null;
    const now = Object.fromEntries(this.locales.map(locale => [locale, flattenValues(locale === this.defaultLocale ? base ?? {} : mergeValues(live.get(locale), base))]));
    const before = JSON.parse(await getMeta(this.db, "variables_live") ?? "null") as Record<string, Record<string, string>> | null;
    const changes = new Map<string, string[]>();
    for(const locale of this.locales) {
      const was = before?.[locale];
      const is = now[locale]!;
      const keys = [...new Set([...Object.keys(was ?? {}), ...Object.keys(is)])].filter(key => !was || was[key] !== is[key]);
      if(keys.length) changes.set(locale, keys);
    }
    if(before && !changes.size) return;
    await run(this.db, "INSERT OR REPLACE INTO vibe_meta (key, value) VALUES ('variables_live', ?)", [JSON.stringify(now)]);
    if(!changes.size) return;
    await this.refreshUses();
    const uses = await all<{ id: string, locale: string, type: string, key: string }>(this.db, "SELECT DISTINCT id, locale, type, key FROM vibe_variable_uses WHERE live = 1");
    const affected = new Map<string, { type: string, id: string, locale: string, url: string | null, keys: string[] }>();
    for(const use of uses) {
      if(!changes.get(use.locale)?.some(key => key === use.key || key.startsWith(`${use.key}.`) || use.key.startsWith(`${key}.`))) continue;
      const doc = `${use.id}\u0000${use.locale}`;
      const entry = affected.get(doc) ?? { type: use.type, id: use.id, locale: use.locale, url: null, keys: [] };
      if(!entry.keys.includes(use.key)) entry.keys.push(use.key);
      affected.set(doc, entry);
    }
    // Pages: by each document's live copy.
    const list = [...affected.values()].filter(entry => entry.type in this.config.schemas);
    for(let i = 0; i < list.length; i += 50) {
      const chunk = list.slice(i, i + 50);
      const rows = await all<{ id: string, locale: string, published: string | null }>(this.db,
        `SELECT id, locale, published FROM vibe_documents WHERE ${chunk.map(() => "(id = ? AND locale = ?)").join(" OR ")}`,
        chunk.flatMap(entry => [entry.id, entry.locale]));
      for(const entry of chunk) {
        const json = rows.find(row => row.id === entry.id && row.locale === entry.locale)?.published;
        entry.url = json ? this.documentUrl(entry.type, JSON.parse(json) as DocumentData, entry.id, entry.locale) : null;
      }
    }
    await this.state.plugins.observeVariables({ changed: [...new Set([...changes.values()].flat())].sort(), affected: list });
  },

  /**
   * Where variables are used, across every document you can read, in their live copies and in anyone's
   * unpublished changes, from the usage index: per variable, how many documents use it; with `keys`,
   * the live documents a change to those variables would show in. Also every use of a variable that
   * doesn't exist (with a "Did you mean…?"), and fields a variable's value makes invalid.
   */
  async variableUsage(this: Engine, input: { keys?: string[], locale?: string } = {}) {
    if(!this.scope.trusted || this.scope.session) require(this.state, this.scope.session, { action: "read", type: VARIABLES_TYPE });
    const readable = (type: string) => (this.scope.trusted && !this.scope.session) || can(this.state, this.scope.session, { action: "read", type });
    await this.refreshUses();
    const rows = (await all<{ id: string, locale: string, type: string, title: string, live: number, key: string, path: string, kind: string, checked: number, issue: string | null }>(this.db,
      `SELECT u.id, u.locale, u.type, u.title, u.live, u.key, u.path, u.kind, u.checked, u.issue FROM vibe_variable_uses u
        JOIN vibe_documents d ON d.id = u.id AND d.locale = u.locale
        ORDER BY d.updated_at DESC, u.rowid`)).filter(row => row.type in this.config.schemas && readable(row.type));
    const counts = new Map<string, { documents: Set<string>, live: Set<string> }>();
    const uses: Array<{ type: string, id: string, locale: string, title: string, key: string, path: string, where: string, live: boolean }> = [];
    const unknown: Array<{ type: string, id: string, locale: string, title: string, key: string, path: string, suggestion: string | null, live: boolean }> = [];
    const problems: Array<{ type: string, id: string, locale: string, title: string, path: string, message: string, live: boolean }> = [];
    const affected = new Map<string, { type: string, id: string, locale: string, title: string, keys: string[] }>();
    const checked = new Map<string, { type: string, id: string, locale: string, title: string, paths: Set<string> }>();
    function touches(used: string, changed: string) {
      return used === changed || used.startsWith(`${changed}.`) || changed.startsWith(`${used}.`);
    }
    for(const row of rows) {
      const live = Boolean(row.live);
      const base = { type: row.type, id: row.id, locale: row.locale, title: row.title };
      const doc = `${row.type}\u0000${row.id}\u0000${row.locale}`;
      if(!findVariable(this.config, row.key)) {
        unknown.push({ ...base, key: row.key, path: row.path, suggestion: suggestVariable(this.config, row.key) ?? null, live });
        continue;
      }
      uses.push({ ...base, key: row.key, path: row.path, where: row.kind, live });
      if(row.issue) problems.push({ ...base, path: row.path, message: row.issue, live });
      const count = counts.get(row.key) ?? { documents: new Set(), live: new Set() };
      count.documents.add(doc);
      if(live) count.live.add(doc);
      counts.set(row.key, count);
      if(live && input.keys?.some(key => touches(row.key, key))) {
        const entry = affected.get(doc) ?? { ...base, keys: [] };
        if(!entry.keys.includes(row.key)) entry.keys.push(row.key);
        affected.set(doc, entry);
      }
      if(live && row.checked) {
        const entry = checked.get(doc) ?? { ...base, paths: new Set() };
        entry.paths.add(row.path);
        checked.set(doc, entry);
      }
    }
    // A live field whose checks the variables' current values break: a warning, never a failed read.
    // Only documents with such fields are loaded.
    const pending = [...checked.values()];
    for(let i = 0; i < pending.length; i += 50) {
      const chunk = pending.slice(i, i + 50);
      const live = await all<{ id: string, locale: string, published: string | null }>(this.db,
        `SELECT id, locale, published FROM vibe_documents WHERE ${chunk.map(() => "(id = ? AND locale = ?)").join(" OR ")}`,
        chunk.flatMap(entry => [entry.id, entry.locale]));
      for(const entry of chunk) {
        const json = live.find(row => row.id === entry.id && row.locale === entry.locale)?.published;
        if(!json) continue;
        const resolver = await this.variableResolver(entry.locale, false);
        const result = validate(getSchema(this.config, entry.type), JSON.parse(json) as DocumentData, { text: (value, field) => (readsVariables(field) ? resolver.text(value) : value) });
        for(const issue of result.issues) {
          const path = issue.path.join(".");
          if(entry.paths.has(path)) problems.push({ type: entry.type, id: entry.id, locale: entry.locale, title: entry.title, path, message: issue.message, live: true });
        }
      }
    }
    const byKey = Object.fromEntries([...counts].map(([key, count]) => [key, { documents: count.documents.size, live: count.live.size }]));
    return {
      variables: byKey,
      uses,
      unknown,
      problems,
      ...(input.keys ? { affected: [...affected.values()] } : {})
    };
  }
};
