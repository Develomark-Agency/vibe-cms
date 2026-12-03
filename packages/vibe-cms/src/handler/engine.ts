import { getSchema, HttpError, linkableTypes, pagesType, type AnyConfig } from "../config.ts";
import type { SiteOrg } from "./org.ts";
import type { RoleStore } from "./roles.ts";
import type { SignInConfig } from "./signin.ts";
import type { SerializedQuery, QueryArgs, WithOptions, DocumentMeta, Order, Condition } from "../query/index.ts";
import { parseSize } from "../schema/builders.ts";
import type {
  AnySchema,
  ArraySchema,
  AssetMeta,
  AssetSchema,
  DocumentData,
  LinkSchema,
  LinkTarget,
  ObjectSchema,
  OptionalSchema,
  RefSchema,
  TextSchema,
  UnionSchema
} from "../schema/types.ts";
import { findReferences, hasLinks, hasTextLinks, isAssetValue, isRecord, mapLinks, readTextLinks, pickUnionOption, schemaAt, shapeMismatches, validate, type FoundReference, type Issue } from "../schema/validate.ts";
import { applies, describeCondition, inactiveFields, matches, stripInactive, type Condition as FieldCondition } from "../schema/conditions.ts";
import { exclusiveFields, hasWhere } from "../schema/lists.ts";
import { documentLink, isExternalHref, linkTarget, normalizeAnchor, outputHref, withAnchor } from "../links.ts";
import { findSections, hasSections, labelAt, resolveSections, sectionIds, sectionIssues } from "../sections.ts";
import type { Session, WriteAction } from "../server/index.ts";
import { analyzeImage, extensionFor, mimeFor, mimeMatches } from "./analyze.ts";
import { BACKUP_ACCESS_KEY, backupAccess, can, canPlugin, require, requirePlugin, type Permit, type PluginPermit } from "./auth.ts";
import { detectFavicon, inlineIcon, type SiteFetch } from "./favicon.ts";
import { and, count, desc, eq, inArray, isNotNull, isNull, like, lte, ne, notExists, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { createDb } from "../db/client.ts";
import { assets, branches, documents, folders, meta, schedules, trash, versions, type AssetRow, type BranchRow, type DocumentRow, type ScheduleRow, type TrashRow, type VersionRow } from "../db/schema.ts";
import { assignKeys, check, deepEqual, merge, rebase, withPositionalKeys, type Branch, type CheckedChange, type Resolution } from "../changes/index.ts";
import { all, first, getMeta, newId, run } from "./db.ts";
import type { D1, D1Statement, ExecutionContext, ImagesBinding, R2 } from "./platform.ts";
import { serveTransformed, type ImageHealth } from "./images.ts";
import { hasMetadataSupport, stripMetadata } from "../media/metadata.ts";
import type { HookArgs, PluginHost } from "./plugins.ts";
import { ftsQuery, jsonPath, searchWords, SqlBuilder } from "./sql.ts";
import { covers, documentUrl, isDynamic, normalizePath, type RedirectSource, type RuleInput } from "../redirects.ts";
import { isPositionKey, positionBetween, positionsAfter } from "./position.ts";
import { titleField } from "../title.ts";
import { branchCopy, copyStatements, dropStatements, LinkIndex, linkIndexVersion, linksIn, LIVE_COPY, type CopyKey } from "./link-index.ts";
import { ownedByTemplate, ownerOf, type OwnedPath, type PagePath, type PagePaths } from "../page-paths.ts";
import { toRedirect, type RedirectFilter, type RedirectStore } from "./redirects.ts";
import type { NoindexPages } from "./noindex.ts";
import {
  checkUses,
  findUses,
  findVariable,
  formatDefaults,
  formatterRegistry,
  isVariableKey,
  mergeValues,
  renameUses,
  readsVariables,
  suggestVariable,
  valueAt,
  variableList,
  VARIABLES_ID,
  VARIABLES_TYPE,
  VariableResolver,
  type VariableInfo
} from "../variables/index.ts";
import { toJsonSchema } from "../schema/standard.ts";

/** Where a search hit the body, words between \u0001 and \u0002. */
const SNIPPET = "snippet(vibe_search, 4, char(1), char(2), '…', 12)";

/** A search hit's body excerpt, or null when its title already shows every word matched. */
function bodyExcerpt(row: { title: string | null, excerpt: string | null }, query: string): string | null {
  const titleWords = searchWords(row.title ?? "");
  const inTitle = searchWords(query).every(word => titleWords.some(t => t.startsWith(word)));
  return inTitle || !row.excerpt?.includes("\u0001") ? null : row.excerpt;
}
import { MAX_TEXT_EDIT_BYTES, textKind } from "../text-files.ts";
import { activityRow, DEFAULT_ACTIVITY_DAYS, listActivity, pruneActivity, recordActivity, type ActivityFilter, type ActivityInput, type ActivityScope } from "./activity.ts";

export interface EngineState {
  config: AnyConfig,
  db: D1,
  storage: R2 | undefined,
  /** Cloudflare's Images binding; `false` when the site opted out of optimization. */
  images?: ImagesBinding | false,
  /** Whether optimization is working, for warnings. */
  imageHealth?: ImageHealth,
  plugins: PluginHost,
  schemaHash: string,
  prefix: string,
  /** Random, made on first boot and kept in the database: the site's identity to panels and in session tokens. */
  siteId: string,
  /** The site's stored roles; `can()` reads them. */
  roles: RoleStore,
  /** The org whose hub the site trusts (`VIBE_ORG`), and moves to another. */
  org: SiteOrg,
  /** How the site signs people in when it has no org: its identity provider, or passkeys; and its email sender. */
  signIn: SignInConfig,
  /** The site's own pages, for finding its favicon. */
  siteFetch?: SiteFetch,
  /** The site's redirect rules, and the copy requests are matched against. */
  redirects: RedirectStore,
  /** The pages editors hid from search engines, for the header that keeps them out. */
  noindex: NoindexPages
}

export interface RequestScope {
  /** Prepended to asset URLs. Empty for in-process queries, which get root-relative URLs. */
  origin: string,
  session: Session | null,
  /** In-process callers (site code, server plugins) may read drafts without a session. */
  trusted: boolean,
  /** Whose unpublished changes draft reads show, when it isn't the session's: the editor behind a preview. */
  reader?: string,
  ctx?: ExecutionContext,
  /** The channel this request came through, for the activity log. Defaults to `rest`, or `plugin` for trusted in-process callers. */
  activity?: ActivityScope
}

export type Doc = DocumentData & { id: string, $meta: DocumentMeta };

/** How the site presents itself in the editor and the panel, as editors set it on the Site page. */
export interface SiteSettings {
  id: string,
  /** The saved name, else the host name. */
  name: string,
  /** `#rrggbb`, or null for the neutral default. */
  accent: string | null,
  /** The icon chosen on the Site page. */
  icon: { id: string, url: string } | null,
  /** The site's own favicon, found on its home page. Shown when no icon is chosen. */
  favicon: string | null,
  /**
   * Whether uploads lose their location and camera details, keeping orientation. The editor asks
   * when a photo has them, suggesting this; uploads from the CLI and agents follow it. Default true.
   */
  stripMetadata: boolean,
  /** Whether the site's hub may back it up on a schedule. Off until turned on from the Site page. */
  backups: boolean
}

export interface SiteSettingsPatch {
  name?: string,
  accent?: string | null,
  /** Asset ID; null removes the icon. */
  icon?: string | null,
  stripMetadata?: boolean
}

interface StoredSite {
  name?: string,
  accent?: string,
  icon?: string,
  /** Only stored when it differs from the default. */
  stripMetadata?: false,
  /** How long deleted items stay in the trash. Only stored when it differs from the default. */
  trashDays?: number,
  /** How long activity is kept. Only stored when it differs from the default. */
  activityDays?: number
}

/** What the CMS has seen of the site from its requests, refreshed daily. */
interface DetectedSite {
  host: string,
  /** Root-relative when it's on the site itself. */
  favicon: string | null,
  /** The favicon's bytes as a `data:` URI, for panels on other origins. Only when it's on the site and small. */
  inline?: string,
  checked: number
}

/** What `readAsset` reads without being told a larger limit. */
const READ_ASSET_MAX_BYTES = 10 * 1024 * 1024;

const SITE_KEY = "site";
const DETECTED_KEY = "site_detected";
const DETECT_EVERY = 24 * 60 * 60 * 1000;
// Sooner when there was none, so a favicon added in development shows up.
const DETECT_NONE_EVERY = 5 * 60 * 1000;
const detecting = new WeakMap<D1, Promise<DetectedSite | null>>();

/** How long deleted items stay in the trash unless the Trash page says otherwise. */
export const DEFAULT_TRASH_DAYS = 30;

/** Documents of one content type the config no longer defines. */
export interface UnknownTypeCount {
  type: string,
  /** Live documents, each counted once whatever its languages. */
  documents: number,
  /** Live rows: one per document and language. */
  translations: number,
  /** Trash entries: whole documents or single translations. */
  trashed: number
}

export interface TrashItem {
  id: string,
  kind: "document" | "asset",
  /** Content type, for documents. */
  type: string | null,
  /** The document or asset ID it restores to. */
  itemId: string,
  /** Set when only one translation was deleted. */
  locale: string | null,
  label: string,
  deletedAt: string,
  deletedBy: string,
  /** When it's purged for good. */
  expiresAt: string
}

/** One document in one language, as the editor works on it. */
export interface DocumentState {
  id: string,
  type: string,
  locale: string,
  exists: boolean,
  locales: Array<{ locale: string, status: "draft" | "published" | "changed", updatedAt: string }>,
  /** Your working copy: your branch, else the live copy, else (before the first publish) the newest branch. */
  draft: DocumentData | null,
  published: DocumentData | null,
  status: "draft" | "published" | "changed" | null,
  publishedVer: number | null,
  /** The published version your copy started from. Pass it back as `baseVer` with your first save. */
  baseVer: number | null,
  /** Whether you have unpublished changes of your own. */
  mine: boolean,
  /** Everyone with unpublished changes, you included, newest first. */
  pending: PendingBranch[],
  createdAt: string | null,
  /** When you last saved your branch, 0 when you have none. Pass it back as `baseUpdatedAt`. */
  updatedAt: number | null,
  /** The last save to anyone's branch, or the last publish. */
  editedAt: string | null,
  updatedBy: string | null,
  publishedAt: string | null,
  schedules: Array<{ action: "publish" | "unpublish", runAt: string, ver: number | null, createdBy: string, redirect: boolean }>,
  fallback: DocumentData | null,
  issues?: Issue[]
}

/** Someone's unpublished changes to a document. */
export interface PendingBranch {
  owner: string,
  name: string | null,
  /** Where their last save came from: `editor`, `mcp`, `cli`, `rest`… */
  via: string,
  updatedAt: string
}

/** One person's branch with its changes, as the publish screen shows it. */
export interface BranchChanges extends PendingBranch {
  mine: boolean,
  createdAt: string,
  baseVer: number | null,
  /** What the branch started from and what it holds, for working out conflicts as the selection changes. */
  base: DocumentData | null,
  data: DocumentData,
  /** Its changes against live, all selected. Ones live already has are left out. */
  changes: CheckedChange[]
}

/** A document with unpublished changes, for review lists across a site (and the hub's across sites). */
export interface PendingDocument {
  type: string,
  id: string,
  locale: string,
  /** As the newest copy titles it. */
  title: string,
  /** Whether it's on the site at all yet. */
  live: boolean,
  /** When the newest change was saved. */
  updatedAt: string,
  pending: PendingBranch[],
  /** Whether the reader may publish it. */
  canPublish: boolean
}

/** What to publish: whose branches (all when omitted), which of their changes to leave pending, and how to settle conflicts. */
export interface PublishSelection {
  /** Also redirect the document's old URL to its new one, when publishing changes it. */
  redirect?: boolean,
  branches?: string[],
  skip?: Array<{ owner: string, path: string }>,
  resolve?: Array<{ group: string, use?: string, value?: unknown }>
}

/** A document row with the copy this reader edits (`draft`) and whether anyone has unpublished changes. */
type WorkingRow = DocumentRow & { draft: string | null, pending: number, pending_by: string };

/** A path with its escapes decoded, for comparing addresses written either way. */
function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** The sections of a working copy as the link picker lists them, each marked with whether the live copy has it. */
function linkSections(schema: ObjectSchema, working: DocumentData | null, live: DocumentData | null): LinkSection[] {
  const published = live ? sectionIds(schema, live) : new Set<string>();
  return findSections(schema, working).map(section => ({
    id: section.id,
    block: section.block,
    label: section.label,
    ...(section.title ? { title: section.title } : {}),
    default: !section.typed,
    live: published.has(section.id)
  }));
}

/** The document a link field or a rich text link node points at, whose sections its `anchor` names; null for other references. */
function sectionTarget(found: FoundReference): LinkTarget | null {
  if(found.kind === "link") return found.value as LinkTarget;
  if(found.kind !== "ref" || !found.node) return null;
  const to = (found.schema as RefSchema).to;
  return to ? { type: to, id: found.value as string } : found.value as LinkTarget;
}

/** A link target as a map key. */
function targetKey(target: LinkTarget): string {
  return `${target.type}/${target.id}`;
}

/**
 * The placeholders a `url` template fills to make `path`, or null when it can't make it: `/posts/{slug}` and
 * `/posts/hello` → `slug` is `hello`.
 */
export function matchTemplate(template: string, path: string): Array<[string, string]> | null {
  const keys: string[] = [];
  const source = template.split(/(\{\w+\})/).map(part => {
    const key = /^\{(\w+)\}$/.exec(part)?.[1];
    if(!key) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    keys.push(key);
    return "(.+?)";
  }).join("");
  const match = new RegExp(`^${source}$`).exec(path) ?? new RegExp(`^${source}$`).exec(`${path}/`);
  if(!match) return null;
  try {
    return keys.map((key, i) => [key, decodeURIComponent(match[i + 1]!)]);
  } catch {
    return null;
  }
}

/** A document as the link picker shows it: its title, where it lives, and whether it's live. */
export interface LinkDocument {
  type: string,
  id: string,
  title: string,
  /** Where it lives on the site: its live address, or before it's published, the one it will have. */
  url: string | null,
  status: DocumentMeta["status"],
  /** With `sections: true`: the blocks with IDs a link can jump to, in page order. */
  sections?: LinkSection[]
}

/** A section a link can jump to: a block with an ID, as the link picker lists it. */
export interface LinkSection {
  /** The ID links store as `anchor`. */
  id: string,
  /** The block's type and label: `faq`, `FAQ`. */
  block: string,
  label: string,
  /** The block's heading or first text, to tell sections of one kind apart. */
  title?: string,
  /** Whether the ID is the block's default rather than typed. */
  default: boolean,
  /** Whether the live page has it; false for a section only in unpublished changes. */
  live: boolean
}

/** A link from another document to this one, as `links.incoming` lists them. */
/** A link to a document as the index (or a read of the documents) finds it: `path` is JSON, `copy` is the one that has it. */
interface IncomingHit {
  id: string,
  type: string,
  locale: string,
  copy: string,
  path: string,
  anchor: string | null
}

export interface IncomingLink {
  /** The document holding the link. */
  from: LinkDocument,
  /** Where in it: keys and indexes to the link field (or rich text link), and the field's label. */
  path: Array<string | number>,
  field: string,
  /** The section it jumps to, if any. */
  anchor?: string,
  /** Whether the live copy has the link; false when it's only in someone's unpublished changes. */
  live: boolean
}

/** A trashed document row: its branches travel with it. Older entries carry a `draft` instead. */
type TrashedDocument = DocumentRow & { branches?: BranchRow[], draft?: string };

/** A file in the media library, as the API returns it. */
export interface Asset {
  id: string,
  url: string,
  filename: string,
  folder: string | null,
  mime: string,
  size: number,
  meta: AssetMeta,
  createdAt: string,
  createdBy: string
}

/** What the Trash page previews: the file, or each deleted language's draft. */
export type TrashDetail = TrashItem & {
  asset?: Asset,
  documents?: Array<{ locale: string, status: DocumentMeta["status"], data: DocumentData, updatedAt: string }>
};

export interface MediaFolder {
  /** `"posts/covers"`; segments are separated by `/`. */
  path: string,
  /** Files directly in this folder, not in subfolders. */
  files: number
}

/** A focal point coordinate: 0–1, to three decimals. */
function clampUnit(n: number): number {
  return Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
}

/** `" /posts//covers/ "` → `"posts/covers"`; empty → null (the root). Rejects names a directory couldn't have. */
export function normalizeFolder(input: string | null | undefined): string | null {
  if(input === null || input === undefined) return null;
  const segments = input.split("/").map(s => s.trim()).filter(Boolean);
  if(segments.length === 0) return null;
  for(const segment of segments) {
    if(segment === "." || segment === ".." || segment.length > 64 || segment.includes("\\") || [...segment].some(char => char.charCodeAt(0) < 32)) {
      throw new HttpError(400, `"${segment}" isn't a valid folder name`);
    }
  }
  if(segments.length > 12) throw new HttpError(400, "Folders nest at most 12 deep");
  return segments.join("/");
}

/** `mime LIKE` for a list of accepted types (`image/*`, `application/pdf`); undefined when any type will do. */
function mimeCondition(accept: string[] | undefined): SQL | undefined {
  const types = (accept ?? []).filter(a => a && a !== "*/*" && a !== "*");
  return types.length ? or(...types.map(a => like(assets.mime, a.replace("*", "%")))) : undefined;
}

/** `"a/b/c"` → `["a", "a/b", "a/b/c"]`. */
function withAncestors(path: string): string[] {
  const parts = path.split("/");
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}
const HEX = /^#[0-9a-f]{6}$/i;

/** D1 caps bound parameters per statement at 100. */
const MAX_PARAMS = 90;

function chunks<T>(items: T[], size = MAX_PARAMS): T[][] {
  const out: T[][] = [];
  for(let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Whether a document's JSON could hold a variable: a token, a binding or a rich text node. A cheap check before walking it. */
function mightUseVariables(json: string): boolean {
  return json.includes("{{") || json.includes("\"$var\"") || json.includes("\"kind\":\"var\"");
}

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

/**
 * Notes for a write that set fields whose `when` doesn't hold (changed them from the copy it started from): they're
 * kept in the draft, but not checked or published. The editor hides them, so only agents and API writes get these.
 */
function ignoredWrites(schema: ObjectSchema, previous: DocumentData, doc: DocumentData): Issue[] {
  return inactiveFields(schema, doc)
    .filter(field => !deepEqual(valueAtPath(previous, field.path), valueAtPath(doc, field.path)))
    .map(field => ({
      path: field.path,
      message: `Ignored: this field only applies when ${describeCondition(field.condition, field.shape)}. The value is kept in the draft but not checked or published.`
    }));
}

function valueAtPath(value: unknown, path: Array<string | number>): unknown {
  let current = value;
  for(const key of path) {
    if(typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string | number, unknown>)[key];
  }
  return current;
}

function unwrap(schema: AnySchema): AnySchema {
  return schema.type === "optional" ? (schema as OptionalSchema).inner : schema;
}

function iso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

export function documentStatus(row: { published: string | null, pending?: number | boolean }): DocumentMeta["status"] {
  if(row.published === null) return "draft";
  return row.pending ? "changed" : "published";
}

/** A stored copy of a document, its blocks keyed. */
function parseCopy(schema: ObjectSchema, json: string): DocumentData;
function parseCopy(schema: ObjectSchema, json: string | null): DocumentData | null;
function parseCopy(schema: ObjectSchema, json: string | null): DocumentData | null {
  return json === null ? null : withPositionalKeys(schema, readTextLinks(schema, JSON.parse(json)) as DocumentData);
}

/** A branch row as the merge sees it. */
function toBranch(schema: ObjectSchema, row: BranchRow): Branch {
  return { owner: row.owner, base: parseCopy(schema, row.base), data: parseCopy(schema, row.data) };
}

/** SQL for a document row's columns plus `draft`, the copy the bound reader edits, and `pending`. Binds the reader. */
function workingColumns(alias = "d"): string {
  const branch = `FROM vibe_branches b WHERE b.id = ${alias}.id AND b.locale = ${alias}.locale`;
  return `${alias}.*, COALESCE((SELECT b.data ${branch} AND b.owner = ?), ${alias}.published, (SELECT b.data ${branch} ORDER BY b.updated_at DESC LIMIT 1)) AS draft,
    EXISTS (SELECT 1 ${branch}) AS pending,
    (SELECT json_group_array(json_object('owner', owner, 'name', owner_name)) FROM (SELECT b.owner, b.owner_name ${branch} ORDER BY b.updated_at DESC)) AS pending_by`;
}

/**
 * Matches a document whose live copy or any branch references `id`. Uses `instr` rather than `LIKE`: D1 caps
 * LIKE patterns at 50 bytes (so IDs of 47+ characters failed), and `instr` also keeps `%` and `_` literal.
 */
function mentions(id: string): SQL {
  const needle = `"${id}"`;
  return or(
    sql`instr(${documents.published}, ${needle}) > 0`,
    sql`EXISTS (SELECT 1 FROM vibe_branches b WHERE b.id = ${documents.id} AND b.locale = ${documents.locale} AND instr(b.data, ${needle}) > 0)`
  )!;
}

/**
 * A `where` (field values, as `when` has them) as a query condition. A field without a value matches `false`
 * too, as `matches` has it.
 */
function whereQuery(condition: FieldCondition): Condition {
  return {
    op: "and",
    conditions: Object.entries(condition).map(([key, expected]): Condition => {
      const values: readonly unknown[] = Array.isArray(expected) ? expected : [expected ?? null];
      const options: Condition[] = [];
      const plain = values.filter((value): value is string | number | true => value !== null && value !== false);
      if(plain.length) options.push({ op: "in", path: [key], values: plain });
      if(values.includes(false)) options.push({ op: "eq", path: [key], value: false });
      if(values.includes(false) || values.includes(null)) options.push({ op: "null", path: [key] });
      return { op: "or", conditions: options };
    })
  };
}

export class Engine {
  constructor(
    readonly state: EngineState,
    readonly scope: RequestScope
  ) {}

  get config() {
    return this.state.config;
  }

  /** What the running action reports for its activity entry, besides what the dispatcher sees. */
  private notes: Record<string, unknown> = {};

  /** Adds to the running action's activity summary: changed fields, a version number. Never content. */
  note(values: Record<string, unknown>) {
    Object.assign(this.notes, values);
  }

  /** Notes what the running action's activity entry calls its target, and passes it through. */
  private noteLabel(label: string): string {
    this.note({ label });
    return label;
  }

  /** The summary so far, cleared for the next action. */
  takeNotes(): Record<string, unknown> {
    const notes = this.notes;
    this.notes = {};
    return notes;
  }

  get activityScope(): ActivityScope {
    return this.scope.activity ?? { via: this.scope.trusted ? "plugin" : "rest" };
  }

  /** Records an activity entry for this request's actor and channel. */
  recordActivity(input: ActivityInput, scope: ActivityScope = this.activityScope) {
    return recordActivity(this.db, [activityRow(scope, this.scope.session, input)], this.scope.ctx);
  }

  get db() {
    return this.state.db;
  }

  /** Whose branch this request reads and saves to: the person, or `system` for in-process callers. */
  private get owner(): string {
    return this.scope.session?.sub ?? "system";
  }

  /** Whose changes draft reads show: theirs, else live, else (never published) the newest branch. */
  private get reader(): string {
    return this.scope.reader ?? this.owner;
  }

  /** The typed query builder over the site's D1. */
  private get orm() {
    return createDb(this.db);
  }

  /** `db.batch` wants a non-empty tuple; every caller passes at least one statement. */
  private batch(items: Array<BatchItem<"sqlite">>) {
    return this.orm.batch(items as [BatchItem<"sqlite">, ...Array<BatchItem<"sqlite">>]);
  }

  /** The link index's upkeep and readiness for this site. */
  get linkIndex(): LinkIndex {
    return new LinkIndex(this.state, this.db, this.config, this.state.schemaHash);
  }

  /** `copyStatements` for this engine's batches: one copy's `vibe_links` rows, after the write that changes it. */
  private linkCopy(type: string, key: CopyKey, json: string | null, options: { guarded?: boolean } = {}): Array<BatchItem<"sqlite">> {
    return copyStatements(this.config, linkIndexVersion(this.state.schemaHash), type, key, json, options).map(statement => this.orm.run(statement) as unknown as BatchItem<"sqlite">);
  }

  /** `dropStatements` for this engine's batches, after deleting a document or a translation with its branches. */
  private linkDrop(id: string, locale?: string): Array<BatchItem<"sqlite">> {
    return dropStatements(id, locale).map(statement => this.orm.run(statement) as unknown as BatchItem<"sqlite">);
  }

  private async putMeta(key: string, value: string) {
    await this.orm.insert(meta).values({ key, value }).onConflictDoUpdate({ target: meta.key, set: { value } });
  }

  private async assetsByIds(ids: string[]): Promise<AssetRow[]> {
    return this.orm.select().from(assets).where(inArray(assets.id, ids));
  }

  private async assetRow(id: string): Promise<AssetRow | null> {
    return (await this.orm.select().from(assets).where(eq(assets.id, id)).limit(1))[0] ?? null;
  }

  private get locales(): string[] {
    return [...(this.config.locales ?? ["en"])];
  }

  private get defaultLocale(): string {
    return this.config.defaultLocale ?? this.locales[0]!;
  }

  private locale(locale: string | undefined): string {
    if(!locale) return this.defaultLocale;
    if(!this.locales.includes(locale)) throw new HttpError(400, `Unknown locale "${locale}"`);
    return locale;
  }

  /** `valid` says whether `doc` passed validation; the engine itself is type-erased. */
  private afterWrite(input: { type: string, id: string, locale: string, action: WriteAction | "delete", valid: boolean, doc: DocumentData | null }) {
    const observed = this.state.plugins.observe(input as Parameters<PluginHost["observe"]>[0]);
    const promise = input.type === VARIABLES_TYPE && this.state.plugins.has.variables
      ? Promise.all([observed, this.variablesPublished().catch(error => console.error("vibe-cms: variables.afterPublish failed", error))])
      : observed;
    if(this.scope.ctx) this.scope.ctx.waitUntil(promise);
    else return promise;
  }

  // --- Queries ---------------------------------------------------------------

  async execute(queries: SerializedQuery[]): Promise<unknown[]> {
    return Promise.all(queries.map(query => this.run(query)));
  }

  private async run(query: SerializedQuery): Promise<unknown> {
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
  }

  /** Rows for a type in one locale, falling back to the default locale per document. */
  private source(type: string, locale: string, drafts: boolean): { sql: string, params: unknown[] } {
    const published = drafts ? "" : " AND d.published IS NOT NULL";
    if(locale === this.defaultLocale) {
      return { sql: `(SELECT ${workingColumns()} FROM vibe_documents d WHERE d.type = ? AND d.locale = ?${published})`, params: [this.reader, type, locale] };
    }
    return {
      sql: `(SELECT * FROM (SELECT ${workingColumns()}, ROW_NUMBER() OVER (PARTITION BY d.id ORDER BY CASE d.locale WHEN ? THEN 0 ELSE 1 END) AS rn
        FROM vibe_documents d WHERE d.type = ? AND d.locale IN (?, ?)${published}) WHERE rn = 1)`,
      params: [this.reader, locale, type, locale, this.defaultLocale]
    };
  }

  async count(type: string, args: QueryArgs, drafts: boolean): Promise<number> {
    const locale = this.locale(args.locale);
    const source = this.source(type, locale, drafts);
    const sql = new SqlBuilder(drafts ? "c.draft" : "c.published");
    const where = sql.where(args.where);
    const row = await first<{ n: number }>(this.db, `SELECT COUNT(*) AS n FROM ${source.sql} c WHERE ${where}`, [
      ...source.params,
      ...sql.params
    ]);
    return row?.n ?? 0;
  }

  async find(type: string, args: QueryArgs, drafts: boolean): Promise<Doc[]> {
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
  }

  // --- Variables ---------------------------------------------------------------

  private resolvers = new Map<string, Promise<VariableResolver>>();

  /**
   * The site's variable values in a locale, the default locale's filling what it leaves unset: live, or
   * with `drafts` this reader's working copy.
   */
  async variableValues(localeInput: string | undefined, drafts: boolean): Promise<DocumentData> {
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
  }

  /** Fills in variables for one locale, live or as this reader's drafts. One per request and locale. */
  variableResolver(localeInput: string | undefined, drafts: boolean): Promise<VariableResolver> {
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
  }

  /** Query results with their variables filled in. Only documents whose JSON could hold a use are walked. */
  private async fillVariables(schema: ObjectSchema, docs: Doc[], json: string[], locale: string, drafts: boolean): Promise<Doc[]> {
    if(!json.some(mightUseVariables)) return docs;
    const resolver = await this.variableResolver(locale, drafts);
    return docs.map((doc, i) => (mightUseVariables(json[i]!) ? resolver.resolve(schema, doc) as Doc : doc));
  }

  /** A document of `type` with its variables filled in, as a query would return it (before files and `with:`). */
  async resolveDocument(type: string, doc: DocumentData, options: { locale?: string, drafts?: boolean } = {}): Promise<DocumentData> {
    if(!this.config.schemas[type]) throw new HttpError(400, `Unknown content type "${type}"`);
    const drafts = Boolean(options.drafts);
    if(drafts && !this.scope.trusted) require(this.state, this.scope.session, { action: "read", type: VARIABLES_TYPE });
    if(type === VARIABLES_TYPE || !mightUseVariables(JSON.stringify(doc) ?? "")) return doc;
    return (await this.variableResolver(options.locale, drafts)).resolve(getSchema(this.config, type), doc) as DocumentData;
  }

  /** Text with its variables filled in, as a query would return it in a text field. */
  async resolveText(text: string, options: { locale?: string, drafts?: boolean } = {}): Promise<{ text: string }> {
    const drafts = Boolean(options.drafts);
    if(drafts && !this.scope.trusted) require(this.state, this.scope.session, { action: "read", type: VARIABLES_TYPE });
    return { text: (await this.variableResolver(options.locale, drafts)).text(text) };
  }

  private toDoc(row: WorkingRow, drafts: boolean): Doc {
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

  private async fetchByIds(type: string, ids: string[], locale: string, drafts: boolean, nested?: WithOptions["with"]) {
    const out = new Map<string, Doc>();
    for(const chunk of chunks([...new Set(ids)])) {
      const docs = await this.find(type, { where: { op: "in", path: ["id"], values: chunk }, locale, limit: 1000, with: nested }, drafts);
      for(const doc of docs) out.set(doc.id, doc);
    }
    return out;
  }

  private async expand(type: string, docs: Doc[], spec: Record<string, true | WithOptions>, locale: string, drafts: boolean) {
    if(docs.length === 0) return;
    const schema = getSchema(this.config, type);
    for(const [key, options] of Object.entries(spec)) {
      const opts: WithOptions = options === true ? {} : options;
      const field = schema.shape[key];
      if(field) {
        await this.expandForward(docs, key, unwrap(field), opts, locale, drafts);
        continue;
      }
      await this.expandReverse(type, docs, key, opts, locale, drafts);
    }
  }

  private async expandForward(docs: Doc[], key: string, field: AnySchema, opts: WithOptions, locale: string, drafts: boolean) {
    const isArray = field.type === "array";
    const ref = (isArray ? unwrap((field as ArraySchema).item) : field) as RefSchema;
    if(ref.type !== "ref") throw new HttpError(400, `"${key}" is not a reference field`);
    const byType = new Map<string, string[]>();
    function target(value: unknown): { type: string, id: string } | undefined {
      if(typeof value === "string" && ref.to) return { type: ref.to, id: value };
      if(value && typeof value === "object" && "id" in value && "type" in value) return value as { type: string, id: string };
      return undefined;
    }
    for(const doc of docs) {
      const values = isArray ? (doc[key] as unknown[] | undefined) ?? [] : [doc[key]];
      for(const value of values) {
        const t = target(value);
        if(t) byType.set(t.type, [...byType.get(t.type) ?? [], t.id]);
      }
    }
    const found = new Map<string, Doc>();
    for(const [type, ids] of byType) {
      if(!(type in this.config.schemas)) continue;
      for(const [id, doc] of await this.fetchByIds(type, ids, locale, drafts, opts.with)) found.set(id, doc);
    }
    for(const doc of docs) {
      if(isArray) {
        const values = (doc[key] as unknown[] | undefined) ?? [];
        doc[key] = values.map(v => found.get(target(v)?.id ?? "")).filter((d): d is Doc => d !== undefined);
      } else if(doc[key] !== undefined) {
        doc[key] = found.get(target(doc[key])?.id ?? "") ?? null;
      }
    }
  }

  private async expandReverse(type: string, docs: Doc[], key: string, opts: WithOptions, locale: string, drafts: boolean) {
    const source = key in this.config.schemas ? key : key.replace(/s$/, "");
    if(!(source in this.config.schemas)) throw new HttpError(400, `Can't expand "${key}": no field or content type by that name`);
    const sourceSchema = getSchema(this.config, source);
    const fields: Array<{ key: string, array: boolean, exclusive: boolean }> = [];
    for(const [fieldKey, field] of Object.entries(sourceSchema.shape)) {
      const inner = unwrap(field);
      if(inner.type === "ref" && (inner as RefSchema).to === type) fields.push({ key: fieldKey, array: false, exclusive: false });
      if(inner.type === "array") {
        const item = unwrap((inner as ArraySchema).item);
        if(item.type === "ref" && (item as RefSchema).to === type) fields.push({ key: fieldKey, array: true, exclusive: Boolean((inner as ArraySchema).exclusive) });
      }
    }
    // Named by its type (`serviceCategory`, not `serviceCategories`) and pointing here only through `exclusive`
    // lists, it's the one document whose list has this one: a document, or null.
    const single = key === source && fields.every(f => f.exclusive);
    if(fields.length === 0) throw new HttpError(400, `"${source}" has no reference to "${type}"`);
    const grouped = new Map<string, Doc[]>(docs.map(doc => [doc.id, []]));
    for(const chunk of chunks(docs.map(d => d.id), Math.floor(MAX_PARAMS / fields.length))) {
      const match: Condition = {
        op: "or",
        conditions: fields.flatMap((f): Condition[] => f.array
          ? chunk.map(id => ({ op: "has", path: [f.key], value: id }))
          : [{ op: "in", path: [f.key], values: chunk }])
      };
      const where: Condition = opts.where ? { op: "and", conditions: [match, opts.where] } : match;
      const related = await this.find(source, { where, orderBy: opts.orderBy, locale, limit: 1000, with: opts.with }, drafts);
      for(const doc of related) {
        for(const f of fields) {
          const value = doc[f.key];
          const ids = f.array ? (value as string[] | undefined) ?? [] : [value as string];
          for(const id of ids) {
            const list = grouped.get(id);
            if(list && !list.includes(doc)) list.push(doc);
          }
        }
      }
    }
    for(const doc of docs) {
      const list = grouped.get(doc.id) ?? [];
      doc[key] = single ? list[0] ?? null : opts.limit === undefined ? list : list.slice(0, opts.limit);
    }
  }

  private assetUrl(row: Pick<AssetRow, "id" | "filename" | "mime" | "meta">): string {
    // Media is cached as immutable, so edited content gets a new URL: `?v=` counts edits.
    const version = (JSON.parse(row.meta) as AssetMeta).version;
    const query = typeof version === "number" && version > 0 ? `?v=${version}` : "";
    return `${this.scope.origin}${this.state.prefix}/media/${row.id}.${extensionFor(row.mime, row.filename)}${query}`;
  }

  toAsset(row: AssetRow): Asset {
    const meta = JSON.parse(row.meta) as AssetMeta;
    return {
      id: row.id,
      url: this.assetUrl(row),
      filename: row.filename,
      folder: row.folder,
      mime: row.mime,
      size: row.size,
      meta,
      createdAt: iso(row.created_at)!,
      createdBy: row.created_by
    };
  }

  /** Merges asset records into `{ asset, ...fields }` values and adds a URL. */
  private async resolveAssets(schema: ObjectSchema, docs: Doc[]): Promise<Doc[]> {
    const ids = new Set<string>();
    for(const doc of docs) {
      for(const ref of findReferences(schema, doc)) {
        if(ref.kind === "asset") ids.add((ref.value as { asset: string }).asset);
      }
    }
    if(ids.size === 0) return docs;
    const rows = new Map<string, AssetRow>();
    for(const chunk of chunks([...ids])) {
      const found = await this.assetsByIds(chunk);
      for(const row of found) rows.set(row.id, row);
    }
    const resolve = (value: unknown): unknown => {
      const usage = value as { asset: string };
      const row = rows.get(usage.asset);
      if(!row) return { ...usage, url: null };
      const meta = JSON.parse(row.meta) as AssetMeta;
      // Usage fields come last, so a use's own `focal` overrides the image's default one from `meta`.
      // Unset ones (undefined, from `mapAssets` visiting every declared field) mustn't hide the default.
      const own = Object.fromEntries(Object.entries(usage).filter(([, v]) => v !== undefined));
      return { url: this.assetUrl(row), mime: row.mime, size: row.size, filename: row.filename, ...meta, meta, ...own };
    };
    return docs.map(doc => mapAssets(schema, doc, resolve) as Doc);
  }

  /**
   * Adds `href` to links: link fields become `{ to, anchor, href }` (or `{ href }` for a URL), and rich text link
   * nodes to a document get the document's address as `href`. Links to documents that aren't published (live
   * reads), no longer exist or have no address get `href: null` (nodes: no `href`).
   */
  private async resolveLinks(schema: ObjectSchema, docs: Doc[], locale: string, drafts: boolean): Promise<Doc[]> {
    const targets: LinkTarget[] = [];
    for(const doc of docs) {
      mapLinks(schema, doc, value => {
        const target = linkTarget(value);
        if(target) targets.push(target);
        return value;
      });
    }
    const urls = targets.length ? await this.linkUrls(targets, locale, drafts) : new Map<string, string | null>();
    return docs.map(doc => mapLinks(schema, doc, (value, kind) => {
      const target = linkTarget(value);
      const anchor = normalizeAnchor(value.anchor);
      const url = target ? urls.get(targetKey(target)) ?? null : null;
      if(kind === "node") {
        if(!target) return value;
        const { href: _, ...node } = value;
        return url ? { ...node, href: withAnchor(url, anchor) } : node;
      }
      if(target) return { to: target, ...(anchor ? { anchor } : {}), href: url ? withAnchor(url, anchor) : null };
      // Checked again as it reads now: a draft needn't be valid, and a variable it uses may have changed since.
      const href = typeof value.href === "string" ? outputHref(value.href) : null;
      return { href: href !== null && isExternalHref(href) ? href : null };
    }) as Doc);
  }

  /**
   * In link fields that read text (`fromText`), a URL that's a path a document lives at becomes a link to that
   * document, as the link picker would have stored it: text saved before the field was a link then follows the page
   * when it moves once it's saved again. Other URLs stay as they are.
   */
  async matchTextLinks<T>(schema: ObjectSchema, values: T[], locale: string, drafts: boolean): Promise<T[]> {
    const paths = new Set<string>();
    function candidate(value: { readonly [key: string]: unknown }, field: AnySchema): string | undefined {
      if(field.type !== "link" || !(field as LinkSchema).fromText || linkTarget(value)) return undefined;
      return typeof value.href === "string" && /^(\/|https?:\/\/)/i.test(value.href.trim()) ? value.href.trim() : undefined;
    }
    for(const value of values) {
      mapLinks(schema, value, (link, kind, field) => {
        const href = kind === "field" ? candidate(link, field) : undefined;
        if(href) paths.add(href);
        return link;
      });
    }
    if(paths.size === 0) return values;
    const found = new Map<string, { to: LinkTarget, anchor?: string } | null>();
    for(const href of paths) found.set(href, await this.linkFor(href, { locale, drafts }));
    return values.map(value => mapLinks(schema, value, (link, kind, field) => {
      const href = kind === "field" ? candidate(link, field) : undefined;
      return (href && found.get(href)) || link;
    }) as T);
  }

  /** Addresses already worked out in this request, by locale, drafts and document. */
  private linkCache = new Map<string, string | null>();

  /**
   * Where each document lives on the site, keyed `type/id`: from its live copy, or with `drafts` the reader's
   * working copy (for types the reader can read), in `locale` or else the default locale. Null for a document
   * that isn't there (unpublished, deleted, another type) or whose collection gives no address.
   */
  async linkUrls(targets: readonly LinkTarget[], locale: string, drafts: boolean): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>();
    function cacheKey(target: LinkTarget) {
      return `${locale}\u0000${drafts}\u0000${targetKey(target)}`;
    }
    const missing = targets.filter(target => {
      const key = cacheKey(target);
      if(!this.linkCache.has(key)) return true;
      out.set(targetKey(target), this.linkCache.get(key)!);
      return false;
    });
    const ids = [...new Set(missing.filter(t => t.type in this.config.schemas && this.hasUrl(t.type)).map(t => t.id))];
    const rows: WorkingRow[] = [];
    for(const chunk of chunks(ids, MAX_PARAMS - 3)) {
      rows.push(...await all<WorkingRow>(this.db,
        `SELECT ${workingColumns()} FROM vibe_documents d WHERE d.id IN (${chunk.map(() => "?").join(", ")}) AND d.locale IN (?, ?)`,
        [this.reader, ...chunk, locale, this.defaultLocale]));
    }
    for(const target of missing) {
      let url: string | null = null;
      if(target.type in this.config.schemas && this.hasUrl(target.type)) {
        const ownDrafts = drafts && (this.scope.trusted || can(this.state, this.scope.session, { action: "read", type: target.type }));
        const copies = rows.filter(row => row.id === target.id && row.type === target.type && (ownDrafts ? row.draft : row.published));
        const row = copies.find(r => r.locale === locale) ?? copies.find(r => r.locale === this.defaultLocale);
        const json = row ? (ownDrafts ? row.draft : row.published) : null;
        if(json) url = this.documentUrl(target.type, parseCopy(getSchema(this.config, target.type), json), target.id, locale);
      }
      this.linkCache.set(cacheKey(target), url);
      out.set(targetKey(target), url);
    }
    return out;
  }

  // --- Documents (editor API) ------------------------------------------------

  async getRow(id: string, locale: string): Promise<DocumentRow | null> {
    return (await this.orm.select().from(documents).where(and(eq(documents.id, id), eq(documents.locale, locale))).limit(1))[0] ?? null;
  }

  /** Every locale of a document, with this reader's working copy. */
  private async workingRows(id: string): Promise<WorkingRow[]> {
    return all<WorkingRow>(this.db, `SELECT ${workingColumns()} FROM vibe_documents d WHERE d.id = ?`, [this.owner, id]);
  }

  /** A document's branches in one locale, most recently saved first. */
  private async branchRows(id: string, locale: string): Promise<BranchRow[]> {
    return this.orm.select().from(branches).where(and(eq(branches.id, id), eq(branches.locale, locale))).orderBy(desc(branches.updated_at));
  }

  /** The full editing state of one document in one locale. */
  async getDocument(type: string, id: string, localeInput?: string): Promise<DocumentState> {
    const locale = this.locale(localeInput);
    require(this.state, this.scope.session, { action: "read", type });
    const rows = (await this.workingRows(id)).filter(r => r.type === type);
    if(rows.length === 0) throw new HttpError(404, "Document not found");
    const schema = getSchema(this.config, type);
    const row = rows.find(r => r.locale === locale);
    // The editor shows text a link field read (`fromText`) as the link saving it will store.
    const copies = await this.matchTextLinks(schema, [row?.draft ? parseCopy(schema, row.draft) : null, row?.published ? parseCopy(schema, row.published) : null], locale, true);
    const scheduled = await this.orm.select().from(schedules).where(and(eq(schedules.id, id), eq(schedules.locale, locale)));
    const open = row ? await this.branchRows(id, locale) : [];
    const own = open.find(b => b.owner === this.owner);
    const fallback = rows.find(r => r.locale === this.defaultLocale) ?? rows[0]!;
    return {
      id,
      type,
      locale,
      exists: Boolean(row),
      locales: rows.map(r => ({ locale: r.locale, status: documentStatus(r), updatedAt: iso(r.updated_at)! })),
      draft: copies[0] ?? null,
      published: copies[1] ?? null,
      status: row ? documentStatus(row) : null,
      publishedVer: row?.published_ver ?? null,
      baseVer: own ? own.base_ver : row?.published_ver ?? null,
      mine: Boolean(own),
      pending: open.map(b => ({ owner: b.owner, name: b.owner_name, via: b.via, updatedAt: iso(b.updated_at)! })),
      createdAt: iso(row?.created_at ?? null),
      updatedAt: row ? own?.updated_at ?? 0 : null,
      editedAt: iso(row?.updated_at ?? null),
      updatedBy: row?.updated_by ?? null,
      publishedAt: iso(row?.published_at ?? null),
      schedules: scheduled.map(s => ({ action: s.action, runAt: iso(s.run_at)!, ver: s.ver, createdBy: s.created_by, redirect: s.redirect === 1 })),
      // Lets a translator start from the default locale's copy.
      fallback: row ? null : JSON.parse(fallback.draft ?? "{}"),
      // Problems other documents caused since this one was saved: a `where` target that changed, an `exclusive` item taken.
      ...(row?.draft && (hasWhere(schema) || exclusiveFields(schema).length)
        ? { issues: await this.relationIssues(schema, type, id, locale, parseCopy(schema, row.draft)) }
        : {})
    };
  }

  /**
   * Lists documents for the editor: drafts, with status. With `search`, only full-text matches, plus
   * `all` (the unfiltered count) and an excerpt for each match the title doesn't explain.
   */
  async listDocuments(type: string, args: { locale?: string, search?: string, limit?: number, offset?: number, orderBy?: Order[], status?: string }) {
    require(this.state, this.scope.session, { action: "read", type });
    const searching = searchWords(args.search ?? "").length > 0;
    const where: Condition = { op: "and", conditions: searching ? [{ op: "fulltext", value: args.search! }] : [] };
    const limit = args.limit ?? 50;
    let docs;
    if(searching && !args.orderBy?.length) {
      // Best matches first: rank in the index, then load that page. A document counts in the locale
      // shown or, untranslated, the default one, as `find` falls back.
      const offset = Math.max(args.offset ?? 0, 0);
      const ranked = await all<{ id: string }>(this.db,
        `SELECT id FROM vibe_search WHERE vibe_search MATCH ? AND type = ? AND locale IN (?, ?)
          ORDER BY bm25(vibe_search, 0, 0, 0, 10, 1), id LIMIT ?`,
        // At most two rows per document, so twice the page covers it.
        [ftsQuery(args.search!), type, this.locale(args.locale), this.defaultLocale, (offset + limit) * 2]);
      const ids = [...new Set(ranked.map(row => row.id))].slice(offset, offset + limit);
      const found = ids.length ? await this.find(type, { where: { op: "in", path: ["id"], values: ids }, locale: args.locale, limit }, true) : [];
      docs = ids.flatMap(id => found.filter(doc => doc.id === id));
    } else {
      docs = await this.find(type, { where, locale: args.locale, limit, offset: args.offset, orderBy: args.orderBy }, true);
    }
    const total = await this.count(type, { where, locale: args.locale }, true);
    if(!searching) return { docs, total, all: total, excerpts: {} };
    const unfiltered = await this.count(type, { locale: args.locale }, true);
    const excerpts: Record<string, string> = {};
    if(docs.length) {
      const rows = await all<{ id: string, title: string | null, excerpt: string | null }>(this.db,
        `SELECT id, title, ${SNIPPET} AS excerpt FROM vibe_search
          WHERE vibe_search MATCH ? AND id IN (${docs.map(() => "?").join(", ")}) AND locale IN (?, ?)
          ORDER BY locale = ? DESC`,
        [ftsQuery(args.search!), ...docs.map(doc => doc.id), this.locale(args.locale), this.defaultLocale, this.locale(args.locale)]);
      for(const row of rows) {
        const excerpt = bodyExcerpt(row, args.search!);
        if(excerpt && !(row.id in excerpts)) excerpts[row.id] = excerpt;
      }
    }
    return { docs, total, all: unfiltered, excerpts };
  }

  /**
   * Full-text search over every content type the session can read, in one locale, best matches first.
   * Each word matches as a prefix, so results follow typing. Titles weigh more than body text; the
   * excerpt shows where the body matched, between \u0001 and \u0002, when the title didn't.
   */
  async searchDocuments(args: { query: string, locale?: string, limit?: number }) {
    const locale = this.locale(args.locale);
    if(!this.scope.trusted && !this.scope.session) throw new HttpError(401, "Sign in required");
    const types = Object.keys(this.config.schemas).filter(type => type !== VARIABLES_TYPE && ((this.scope.trusted && !this.scope.session) || can(this.state, this.scope.session, { action: "read", type })));
    if(!types.length || !searchWords(args.query).length) return { results: [] };
    const rows = await all<{ id: string, type: string, title: string | null, excerpt: string | null }>(this.db,
      `SELECT id, type, title, ${SNIPPET} AS excerpt FROM vibe_search
        WHERE vibe_search MATCH ? AND locale = ? AND type IN (${types.map(() => "?").join(", ")})
        ORDER BY bm25(vibe_search, 0, 0, 0, 10, 1) LIMIT ?`,
      [ftsQuery(args.query), locale, ...types, Math.min(Math.max(args.limit ?? 20, 1), 50)]);
    return {
      results: rows.map(row => ({ id: row.id, type: row.type, title: row.title, excerpt: bodyExcerpt(row, args.query) }))
    };
  }

  /**
   * Saves to the caller's branch: their candidate for publishing. A branch that ends up the same as live
   * is removed, since it has nothing to publish. `baseVer` is the published version the data started
   * from, when the caller has no branch yet; the current one when omitted.
   */
  async save(input: {
    type: string,
    id?: string,
    locale?: string,
    data: unknown,
    baseUpdatedAt?: number,
    baseVer?: number | null,
    publish?: boolean
  }) {
    const schema = getSchema(this.config, input.type);
    const locale = this.locale(input.locale);
    const session = this.writer({ action: "write", type: input.type, locale });
    if(input.publish) this.writer({ action: "publish", type: input.type, locale });
    // The variables document is one per site, always under the same ID.
    if(input.type === VARIABLES_TYPE && input.id !== undefined && input.id !== VARIABLES_ID) throw new HttpError(400, `The variables document's ID is always "${VARIABLES_ID}"`);
    const id = input.id ?? (input.type === VARIABLES_TYPE ? VARIABLES_ID : newId("doc"));
    if(input.id && !/^[\w-]{1,64}$/.test(input.id)) throw new HttpError(400, "Invalid document ID");
    const existing = input.id ? await this.getRow(id, locale) : null;
    if(existing && existing.type !== input.type) throw new HttpError(409, "Document ID belongs to another type");
    if(input.id && !existing) {
      const other = (await this.orm.select({ type: documents.type }).from(documents).where(eq(documents.id, id)).limit(1))[0];
      if(other && other.type !== input.type) throw new HttpError(409, "Document ID belongs to another type");
    }
    const open = existing ? await this.branchRows(id, locale) : [];
    const own = open.find(b => b.owner === this.owner);
    // Only you write your branch, so this catches your own other tab, or an agent working as you.
    if(existing && input.baseUpdatedAt !== undefined && (own?.updated_at ?? 0) !== input.baseUpdatedAt) {
      throw new HttpError(409, "You saved this document somewhere else since you opened it. Reload to see that version.", {
        updatedAt: own?.updated_at ?? 0,
        updatedBy: this.owner
      });
    }
    const action: WriteAction = existing ? "update" : "create";
    // A new document goes to the end of an ordered collection; a new translation takes its document's place.
    const position = existing ? undefined : await this.newPosition(input.type, id);
    const { doc, issues } = await this.prepare(schema, input.type, id, locale, action, input.data, session);
    if(input.publish && issues.length) throw new HttpError(422, "Validation failed", { issues });
    assignKeys(schema, doc, () => newId("blk"));
    // Strictly increasing, so `baseUpdatedAt` always detects a concurrent edit.
    const now = Math.max(Date.now(), (existing?.updated_at ?? 0) + 1, (own?.updated_at ?? 0) + 1);
    const data = JSON.stringify(doc);
    const updatedBy = session?.sub ?? null;
    const base = own ? { ver: own.base_ver, data: own.base } : await this.branchBase(existing, open, input.baseVer);
    const previous = own?.data ?? base.data;
    this.note({ id, locale, fields: changedFields(previous ? JSON.parse(previous) as DocumentData : {}, doc) });
    const ownBranch = and(eq(branches.id, id), eq(branches.locale, locale), eq(branches.owner, this.owner));
    const unchanged = Boolean(existing?.published && deepEqual(doc, parseCopy(schema, existing.published)));
    await this.batch([
      existing
        ? this.orm.update(documents).set({ schema_hash: this.state.schemaHash, updated_at: now, updated_by: updatedBy })
          .where(and(eq(documents.id, id), eq(documents.locale, locale)))
        : this.orm.insert(documents).values({ id, type: input.type, locale, schema_hash: this.state.schemaHash, created_at: now, updated_at: now, updated_by: updatedBy, position }),
      unchanged
        ? this.orm.delete(branches).where(ownBranch)
        : this.orm.insert(branches)
          .values({ id, locale, owner: this.owner, owner_name: this.ownerName, base_ver: base.ver, base: base.data, data, via: this.activityScope.via, created_at: now, updated_at: now })
          .onConflictDoUpdate({
            target: [branches.id, branches.locale, branches.owner],
            set: { data, owner_name: this.ownerName, via: this.activityScope.via, updated_at: now }
          }),
      ...existing ? [] : this.linkCopy(input.type, { id, locale, owner: null }, null),
      ...this.linkCopy(input.type, { id, locale, owner: this.owner }, unchanged ? null : data)
    ]);
    this.afterWrite({ type: input.type, id, locale, action, valid: issues.length === 0, doc });
    const ignored = ignoredWrites(schema, previous ? JSON.parse(previous) as DocumentData : {}, doc);
    if(input.publish) {
      const published = await this.publish(input.type, id, locale, { branches: [this.owner] });
      return ignored.length ? { ...published, issues: [...published.issues, ...ignored] } : published;
    }
    return { ...(await this.getDocument(input.type, id, locale)), issues: [...issues, ...ignored] };
  }

  private get ownerName(): string | null {
    return this.scope.session?.name ?? this.scope.session?.email ?? null;
  }

  /**
   * Where a new branch starts: the published version the caller read (`baseVer`), else the live copy.
   * Before the first publish, the newest branch, so people build on what's there.
   */
  private async branchBase(existing: DocumentRow | null, open: BranchRow[], baseVer: number | null | undefined): Promise<{ ver: number | null, data: string | null }> {
    if(!existing) return { ver: null, data: null };
    if(existing.published === null) return { ver: null, data: open[0]?.data ?? null };
    if(typeof baseVer === "number" && baseVer !== existing.published_ver) {
      const read = (await this.orm.select({ data: versions.data }).from(versions)
        .where(and(eq(versions.id, existing.id), eq(versions.locale, existing.locale), eq(versions.ver, baseVer))).limit(1))[0];
      if(read) return { ver: baseVer, data: read.data };
    }
    return { ver: existing.published_ver, data: existing.published };
  }

  /**
   * Gate for plugin actions, whose handlers don't pass through the engine's own checks: needs a session,
   * refuses non-`readOnly` actions to read-only connections, and applies the action's `permit`.
   */
  authorize(action: { readOnly?: boolean }, permit?: Permit | PluginPermit): Session {
    const session = this.scope.session;
    if(!session) throw new HttpError(401, "Sign in required");
    if(session.readOnly && !action.readOnly) throw new HttpError(403, "This connection is read only");
    if(!permit) return session;
    return "plugin" in permit ? requirePlugin(this.state, session, permit) : require(this.state, session, permit);
  }

  private writer(permit: Parameters<typeof require>[2]): Session | null {
    if(this.scope.trusted && !this.scope.session) return null;
    return require(this.state, this.scope.session, permit);
  }

  /** Runs the write pipeline: beforeValidate → validate + integrity → beforeWrite. */
  private async prepare(
    schema: ObjectSchema,
    type: string,
    id: string,
    locale: string,
    action: WriteAction,
    data: unknown,
    session: Session | null,
    dryRun = false
  ) {
    const hookInput = { type, id, locale, action, session: session ?? undefined, ...(dryRun ? { dryRun } : {}) };
    const input = { doc: structuredClone((data ?? {}) as DocumentData) };
    await this.state.plugins.transform("content.beforeValidate", hookInput, input);
    // Text is checked as it will read, with the writer's draft variable values filled in. Only documents
    // that could use a variable load them.
    let resolver: VariableResolver | undefined;
    const variablesFor = async (doc: unknown) => {
      if(!resolver && type !== VARIABLES_TYPE && mightUseVariables(JSON.stringify(doc) ?? "")) resolver = await this.variableResolver(locale, true);
      const current = resolver;
      return {
        options: current ? { text: (value: string, field: TextSchema) => (readsVariables(field) ? current.text(value) : value) } : {},
        check: (value: DocumentData) => (current ? checkUses(this.config, findUses(schema, value, current.registry)) : [])
      };
    };
    const before = await variablesFor(input.doc);
    const first = validate<DocumentData>(schema, input.doc, before.options);
    const valid = first.issues.length === 0
      && before.check(first.value).length === 0
      && (await this.checkReferences(schema, first.value, id)).length === 0
      && sectionIssues(schema, first.value).length === 0;
    const output = { type, valid, doc: first.value } as HookArgs<"content.beforeWrite">[1];
    try {
      await this.state.plugins.transform("content.beforeWrite", { ...hookInput, valid }, output);
    } catch (error) {
      if(error instanceof HttpError) throw error;
      throw new HttpError(422, (error as Error).message || "Rejected by a plugin");
    }
    // Plugins may only set fields the schema declares; validate their output too.
    const after = await variablesFor(output.doc);
    const result = validate<DocumentData>(schema, output.doc, after.options);
    const issues = [
      ...result.issues,
      ...after.check(result.value),
      ...await this.checkReferences(schema, result.value, id),
      ...await this.checkWhere(schema, result.value, locale),
      ...await this.checkExclusive(schema, type, id, locale, result.value),
      ...await this.checkUnique(schema, type, id, locale, result.value),
      ...this.checkPagePath(type, result.value),
      ...sectionIssues(schema, result.value)
    ];
    // Fields whose `when` doesn't hold stay in drafts but never reach the live copy.
    return { doc: action === "publish" ? stripInactive(schema, result.value) : result.value, issues };
  }

  /** `unique: true` text fields: no other document of the type has the value in this locale, live or on anyone's branch. */
  private async checkUnique(schema: ObjectSchema, type: string, id: string, locale: string, doc: DocumentData): Promise<Issue[]> {
    const issues: Issue[] = [];
    for(const [key, field] of Object.entries(schema.shape)) {
      const inner = unwrap(field);
      if(inner.type !== "text" || !(inner as TextSchema).unique) continue;
      const value = doc[key];
      if(typeof value !== "string" || value === "") continue;
      const path = jsonPath([key]);
      // The path is a literal, so it matches the field's expression index.
      const taken = (await this.orm.select({ id: documents.id }).from(documents).where(and(
        eq(documents.type, type),
        eq(documents.locale, locale),
        ne(documents.id, id),
        or(
          sql`json_extract(${documents.published}, ${sql.raw(path)}) = ${value}`,
          sql`EXISTS (SELECT 1 FROM vibe_branches b WHERE b.id = ${documents.id} AND b.locale = ${documents.locale} AND json_extract(b.data, ${sql.raw(path)}) = ${value})`
        )
      )).limit(1))[0];
      if(taken) issues.push({ path: [key], message: `Another document already uses “${value}”` });
    }
    return issues;
  }

  /**
   * Every ref must point at an existing document of the right type; every asset must exist and fit its field;
   * a link's section must be one of its document's sections, when that document's blocks have IDs. `self` is
   * the document being written: section IDs its links already had (in any copy of it) stay accepted, so a
   * section renamed since doesn't stop it saving.
   */
  async checkReferences(schema: AnySchema, value: unknown, self?: string): Promise<Issue[]> {
    const found = findReferences(schema, value);
    if(found.length === 0) return [];
    const issues: Issue[] = [];
    const refIds = found.filter(f => f.kind === "ref" || f.kind === "link").map(f => {
      if(f.kind === "link") return { ...f, ...(f.value as LinkTarget) };
      const s = f.schema as RefSchema;
      return { ...f, id: s.to ? f.value as string : (f.value as { id: string }).id, type: undefined };
    });
    const types = new Map<string, string>();
    for(const chunk of chunks([...new Set(refIds.map(r => r.id))])) {
      const rows = await this.orm.selectDistinct({ id: documents.id, type: documents.type }).from(documents).where(inArray(documents.id, chunk));
      for(const row of rows) types.set(row.id, row.type);
    }
    for(const ref of refIds) {
      const actual = types.get(ref.id);
      if(ref.kind === "link") {
        // A link names the document's type too; it must still be that type.
        if(!actual || actual !== ref.type) issues.push({ path: ref.path, message: "The linked document does not exist" });
        else if(!(ref.schema as LinkSchema).to && !this.hasUrl(actual)) {
          issues.push({ path: ref.path, message: `${this.config.collections?.[actual]?.label ?? actual} documents have no address on the site, so they can't be linked to` });
        }
        continue;
      }
      const expected = (ref.schema as RefSchema).to;
      if(!actual) issues.push({ path: ref.path, message: "Referenced document does not exist" });
      else if(expected && actual !== expected) issues.push({ path: ref.path, message: `Must reference a ${expected}` });
    }
    const sectionLinks = found.filter(f => f.anchor && sectionTarget(f) && types.get(sectionTarget(f)!.id) === sectionTarget(f)!.type);
    issues.push(...await this.checkLinkSections(sectionLinks, self, self ? sectionIds(schema, value) : undefined));
    const assets = found.filter(f => f.kind === "asset");
    const rows = new Map<string, AssetRow>();
    for(const chunk of chunks([...new Set(assets.map(a => (a.value as { asset: string }).asset))])) {
      const found = await this.assetsByIds(chunk);
      for(const row of found) rows.set(row.id, row);
    }
    for(const asset of assets) {
      const row = rows.get((asset.value as { asset: string }).asset);
      if(!row) {
        issues.push({ path: asset.path, message: "Asset does not exist" });
        continue;
      }
      const message = checkAsset(asset.schema as AssetSchema, row.mime, row.size, JSON.parse(row.meta));
      if(message) issues.push({ path: asset.path, message });
    }
    return issues;
  }

  /**
   * References with `where` must point at a document that matches it, as that document is now: worked out on
   * every check rather than stored, so a reference is flagged as soon as its target stops matching (a town's
   * state changes) and stops being flagged when it matches again. Missing targets are `checkReferences`' issue.
   */
  async checkWhere(schema: AnySchema, value: unknown, locale: string): Promise<Issue[]> {
    if(!hasWhere(schema)) return [];
    // Fields whose `when` doesn't hold aren't checked or published, so neither are their references.
    const refs = findReferences(schema, stripInactive(schema, value)).filter(f => f.kind === "ref" && (f.schema as RefSchema).where && (f.schema as RefSchema).to);
    if(refs.length === 0) return [];
    const copies = await this.whereCopies(refs.map(ref => ref.value as string), locale);
    const issues: Issue[] = [];
    for(const ref of refs) {
      const s = ref.schema as RefSchema;
      const copy = copies.get(ref.value as string);
      if(!copy || copy.type !== s.to || matches(s.where!, copy.data)) continue;
      const shape = this.config.schemas[s.to!] ? getSchema(this.config, s.to!).shape : undefined;
      issues.push({ path: ref.path, message: `“${this.titleOf(s.to!, copy.data)}” can't go here: only ${s.to} documents where ${describeCondition(s.where!, shape)}` });
    }
    return issues;
  }

  /**
   * Links to a section of a document whose blocks have IDs must name one of its sections: in its live copy or
   * anyone's unpublished changes, in any language. Documents of a type that can't have sections (pages from
   * templates) take any section ID; one whose type can have sections but has none yet refuses every ID. A section ID the writing document's links already had is kept, so a section renamed since
   * doesn't stop unrelated edits saving; the editor warns about those links instead.
   */
  private async checkLinkSections(links: FoundReference[], self?: string, own?: Set<string>): Promise<Issue[]> {
    const checked = links.filter(link => hasSections(getSchema(this.config, sectionTarget(link)!.type)));
    if(!checked.length) return [];
    const sections = await this.sectionsAnywhere(checked.map(link => sectionTarget(link)!));
    let kept: Set<string> | undefined;
    const issues: Issue[] = [];
    for(const link of checked) {
      const target = sectionTarget(link)!;
      const ids = sections.get(targetKey(target)) ?? new Set<string>();
      // A link to a section of the page it's on can name a section added in this same edit.
      if(target.id === self) for(const id of own ?? []) ids.add(id);
      if(ids.has(link.anchor!)) continue;
      kept ??= self ? await this.storedAnchors(self) : new Set();
      if(kept.has(`${targetKey(target)}#${link.anchor}`)) continue;
      const known = [...ids].slice(0, 8).map(id => `#${id}`).join(", ");
      issues.push({
        path: [...link.path.slice(0, -1), "anchor"],
        message: ids.size ? `That page has no section #${link.anchor}. Its sections: ${known}${ids.size > 8 ? ", …" : ""}` : `That page has no section #${link.anchor}: none of its blocks has a Section ID yet`
      });
    }
    return issues;
  }

  /**
   * The copy of each document `where` is checked against: its live copy in `locale`, else in the default
   * locale; for a document never published, its unpublished changes (yours first, else the newest).
   */
  private async whereCopies(ids: string[], locale: string): Promise<Map<string, { type: string, data: DocumentData }>> {
    const out = new Map<string, { type: string, data: DocumentData }>();
    for(const chunk of chunks([...new Set(ids)], MAX_PARAMS - 3)) {
      const rows = await all<{ id: string, type: string, locale: string, data: string | null }>(this.db,
        `SELECT d.id, d.type, d.locale, COALESCE(d.published,
            (SELECT b.data FROM vibe_branches b WHERE b.id = d.id AND b.locale = d.locale ORDER BY b.owner = ? DESC, b.updated_at DESC LIMIT 1)) AS data
          FROM vibe_documents d WHERE d.id IN (${chunk.map(() => "?").join(", ")}) AND d.locale IN (?, ?)`,
        [this.owner, ...chunk, locale, this.defaultLocale]);
      for(const row of rows) {
        if(!row.data || (out.has(row.id) && row.locale !== locale)) continue;
        out.set(row.id, { type: row.type, data: JSON.parse(row.data) as DocumentData });
      }
    }
    return out;
  }

  /** The section IDs of documents in every copy of them: live and anyone's unpublished changes, in any language. */
  private async sectionsAnywhere(targets: readonly LinkTarget[]): Promise<Map<string, Set<string>>> {
    const out = new Map<string, Set<string>>();
    const ids = [...new Set(targets.map(t => t.id))];
    for(const chunk of chunks(ids, Math.floor(MAX_PARAMS / 2))) {
      const marks = chunk.map(() => "?").join(", ");
      const rows = await all<{ id: string, type: string, data: string | null }>(this.db,
        `SELECT id, type, published AS data FROM vibe_documents WHERE id IN (${marks})
          UNION ALL SELECT b.id, d.type, b.data FROM vibe_branches b JOIN vibe_documents d ON d.id = b.id AND d.locale = b.locale WHERE b.id IN (${marks})`,
        [...chunk, ...chunk]);
      for(const row of rows) {
        if(!row.data || !(row.type in this.config.schemas)) continue;
        const key = targetKey(row);
        const set = out.get(key) ?? new Set<string>();
        for(const id of sectionIds(getSchema(this.config, row.type), parseCopy(getSchema(this.config, row.type), row.data))) set.add(id);
        out.set(key, set);
      }
    }
    return out;
  }

  /** `type/id#anchor` for every link with a section in any stored copy of a document. */
  private async storedAnchors(id: string): Promise<Set<string>> {
    const rows = await all<{ type: string, data: string | null }>(this.db,
      `SELECT type, published AS data FROM vibe_documents WHERE id = ?
        UNION ALL SELECT d.type, b.data FROM vibe_branches b JOIN vibe_documents d ON d.id = b.id AND d.locale = b.locale WHERE b.id = ?`,
      [id, id]);
    const out = new Set<string>();
    for(const row of rows) {
      if(!row.data || !(row.type in this.config.schemas)) continue;
      const schema = getSchema(this.config, row.type);
      for(const found of findReferences(schema, parseCopy(schema, row.data))) {
        const target = sectionTarget(found);
        if(target && found.anchor) out.add(`${targetKey(target)}#${found.anchor}`);
      }
    }
    return out;
  }

  /**
   * Who already has items of an `exclusive` field: for each item, the other document of `type` whose live copy
   * lists it in `key`, in this locale. Unpublished changes don't count: an item is taken once it's published.
   */
  private async exclusiveOwners(type: string, key: string, locale: string, except: string | null, items: string[]): Promise<Map<string, { id: string, title: string }>> {
    const owners = new Map<string, { id: string, title: string }>();
    const indexed = await this.linkIndex.ready(this.scope.ctx);
    // The list's items are refs at `[key, index]`.
    const prefix = `${JSON.stringify([key]).slice(0, -1)},`;
    for(const chunk of chunks([...new Set(items)], MAX_PARAMS - 6)) {
      const marks = chunk.map(() => "?").join(", ");
      const rows = indexed
        ? await all<{ item: string, id: string, published: string }>(this.db,
          `SELECT l.to_id AS item, o.id, o.published FROM vibe_links l JOIN vibe_documents o ON o.id = l.from_id AND o.locale = l.from_locale
            WHERE l.to_id IN (${marks}) AND l.kind = 'ref' AND l.copy = '${LIVE_COPY}' AND l.from_type = ? AND l.from_locale = ? AND l.from_id != ?
              AND substr(l.path, 1, ?) = ? AND o.published IS NOT NULL
            ORDER BY o.published_at`,
          [...chunk, type, locale, except ?? "", prefix.length, prefix])
        : await all<{ item: string, id: string, published: string }>(this.db,
          `SELECT j.value AS item, o.id, o.published FROM vibe_documents o, json_each(o.published, ${jsonPath([key])}) j
            WHERE o.type = ? AND o.locale = ? AND o.id != ? AND o.published IS NOT NULL AND j.value IN (${marks})
            ORDER BY o.published_at`,
          [type, locale, except ?? "", ...chunk]);
      for(const row of rows) {
        if(!owners.has(row.item)) owners.set(row.item, { id: row.id, title: this.titleOf(type, JSON.parse(row.published) as DocumentData) });
      }
    }
    return owners;
  }

  /** `exclusive` lists: an item can't be in this document's list while it's in another document's live one. */
  private async checkExclusive(schema: ObjectSchema, type: string, id: string, locale: string, doc: DocumentData): Promise<Issue[]> {
    const issues: Issue[] = [];
    for(const { key } of exclusiveFields(schema)) {
      const items = doc[key];
      if(!Array.isArray(items) || !applies(schema.shape[key]!, doc)) continue;
      const ids = items.filter((item): item is string => typeof item === "string" && item !== "");
      if(ids.length === 0) continue;
      const owners = await this.exclusiveOwners(type, key, locale, id, ids);
      items.forEach((item, i) => {
        const owner = typeof item === "string" ? owners.get(item) : undefined;
        if(owner) issues.push({ path: [key, i], message: `Already in “${owner.title}”: it can only be in one. Remove it there first` });
      });
    }
    return issues;
  }

  /**
   * Fails the batch it's in if, by then, another document's live copy has an item of this document's live
   * `exclusive` lists. It runs after the live copy is written, in the same batch, which D1 runs as one
   * transaction: of two documents published at once with the same item, the second batch sees the first's copy
   * and rolls back. SQLite only raises errors in triggers, so it fails by inserting NULL into a NOT NULL column.
   */
  private exclusiveGuards(schema: ObjectSchema, id: string, locale: string): Array<BatchItem<"sqlite">> {
    return exclusiveFields(schema).map(({ key }) => {
      const path = sql.raw(jsonPath([key]));
      return this.orm.run(sql`INSERT INTO vibe_meta (key, value) SELECT 'exclusive_conflict', NULL WHERE EXISTS (
        SELECT 1 FROM vibe_documents me, json_each(me.published, ${path}) mine, vibe_documents o, json_each(o.published, ${path}) theirs
        WHERE me.id = ${id} AND me.locale = ${locale} AND o.type = me.type AND o.locale = me.locale AND o.id != me.id
          AND o.published IS NOT NULL AND theirs.value = mine.value)`) as unknown as BatchItem<"sqlite">;
    });
  }

  /**
   * Issues that come from other documents and can appear without this one changing: references whose target
   * no longer matches their `where`, and `exclusive` items another document has since published. Returned with
   * the document, so editors and agents see them when they open it.
   */
  private async relationIssues(schema: ObjectSchema, type: string, id: string, locale: string, doc: DocumentData): Promise<Issue[]> {
    if(!hasWhere(schema) && exclusiveFields(schema).length === 0) return [];
    return [...await this.checkWhere(schema, doc, locale), ...await this.checkExclusive(schema, type, id, locale, doc)];
  }

  /**
   * What a reference field's picker offers: documents of its target type matching its `where` (as `where` is
   * checked), newest first or best matches for `search`, each with its title and status, and for an `exclusive`
   * list the document that already has it (`owner`). `field` is the field's path, like `services` or
   * `regions.fl.towns`; `id` the document being edited, which never owns its own items.
   */
  async referenceChoices(input: { type: string, field: string, id?: string, target?: string, locale?: string, search?: string, limit?: number }) {
    const schema = getSchema(this.config, input.type);
    const locale = this.locale(input.locale);
    const path = input.field.split(".").filter(Boolean);
    let field = path.length ? schemaAt(schema, path) : undefined;
    if(field) field = unwrap(field);
    if(field?.type === "array") field = unwrap((field as ArraySchema).item);
    if(!field || field.type !== "ref") throw new HttpError(400, `"${input.field}" is not a reference field of "${input.type}"`);
    const ref = field as RefSchema;
    const target = ref.to ?? input.target;
    if(!target) throw new HttpError(400, "Name the content type to choose from: `target`");
    if(ref.to && input.target && input.target !== ref.to) throw new HttpError(400, `"${input.field}" references ${ref.to} documents`);
    // Owners are documents of `type`, named by title, so reading them needs that type too.
    require(this.state, this.scope.session, { action: "read", type: input.type });
    require(this.state, this.scope.session, { action: "read", type: target });
    getSchema(this.config, target);
    const source = this.source(target, locale, true);
    // `where` reads each document as `checkWhere` does: live, else unpublished changes.
    const filter = new SqlBuilder("COALESCE(c.published, c.draft)");
    const where = filter.where(ref.where ? whereQuery(ref.where) : undefined);
    const search = new SqlBuilder("c.draft");
    const matching = searchWords(input.search ?? "").length ? search.where({ op: "fulltext", value: input.search! }) : "1";
    const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
    const rows = await all<{ id: string }>(this.db,
      `SELECT c.id FROM ${source.sql} c WHERE ${where} AND ${matching} ORDER BY c.updated_at DESC, c.id LIMIT ?`,
      [...source.params, ...filter.params, ...search.params, limit]);
    const ids = rows.map(row => row.id);
    const docs = ids.length ? await this.find(target, { where: { op: "in", path: ["id"], values: ids }, locale, limit }, true) : [];
    const key = path[0]!;
    const exclusive = ref.to !== undefined && path.length <= 2 && exclusiveFields(schema).some(f => f.key === key);
    const owners = exclusive && ids.length ? await this.exclusiveOwners(input.type, key, locale, input.id ?? null, ids) : new Map<string, { id: string, title: string }>();
    return {
      results: ids.flatMap(id => docs.filter(doc => doc.id === id)).map(doc => ({
        id: doc.id,
        type: target,
        title: this.titleOf(target, doc),
        status: doc.$meta.status,
        owner: owners.get(doc.id) ?? null
      }))
    };
  }

  /**
   * Merges branches into a new live version: every branch's changes unless `selection` narrows it. Fails
   * with 409 and the `conflicts` while two of them change the same thing, or one changes something
   * live has moved on from, until `resolve` settles it. Published branches keep only what was left out.
   */
  async publish(type: string, id: string, localeInput?: string, selection: PublishSelection = {}) {
    const locale = this.locale(localeInput);
    const checked = await this.checkPublish(type, id, locale, selection, false);
    if(checked.nothing) return { ...(await this.getDocument(type, id, locale)), issues: [] };
    const { session, schema, row, chosen, live, result, doc } = checked;
    assignKeys(schema, doc, () => newId("blk"));
    const data = JSON.stringify(doc);
    const ver = await this.appendVersion(id, locale, data, session);
    this.note({ ver, locale, branches: chosen.map(b => b.owner) });
    const now = Math.max(Date.now(), row.updated_at + 1);
    const guards = this.exclusiveGuards(schema, id, locale);
    await this.batch([
      this.orm.update(documents)
        .set({ published: data, published_ver: ver, published_at: now, updated_at: now, updated_by: session?.sub ?? null })
        .where(and(eq(documents.id, id), eq(documents.locale, locale))),
      ...guards,
      // Guarded: a document deleted since it was read gets no rows back.
      ...this.linkCopy(type, { id, locale, owner: null }, data, { guarded: true }),
      // Each published branch keeps what was left out, now on top of the new version. One saved since
      // it was read is left as it is; its changes show against the new version, and its links stay as they are.
      ...chosen.flatMap(b => {
        const next = rebase(doc, result.pending.get(b.owner)!, parseCopy(schema, b.data));
        const json = next === null ? null : JSON.stringify(next);
        const where = and(eq(branches.id, id), eq(branches.locale, locale), eq(branches.owner, b.owner), eq(branches.updated_at, b.updated_at));
        return [
          json === null
            ? this.orm.delete(branches).where(where)
            : this.orm.update(branches).set({ data: json, base: data, base_ver: ver }).where(where),
          ...this.linkCopy(type, { id, locale, owner: b.owner }, json, { guarded: true })
        ];
      }),
      this.orm.delete(schedules).where(and(eq(schedules.id, id), eq(schedules.locale, locale), eq(schedules.action, "publish")))
    ]).catch(async (error: unknown) => {
      if(!guards.length) throw error;
      // Another document took an `exclusive` item since the checks ran: nothing was published, so drop the version.
      await run(this.db, "DELETE FROM vibe_versions WHERE id = ? AND locale = ? AND ver = ?", [id, locale, ver]);
      const taken = await this.checkExclusive(schema, type, id, locale, doc);
      if(taken.length) throw new HttpError(422, "Fix the highlighted fields before publishing", { issues: taken });
      throw error;
    });
    this.afterWrite({ type, id, locale, action: "publish", valid: true, doc });
    const redirect = await this.redirectAfterPublish(type, id, locale, live, doc, selection.redirect === true);
    // Publishing goes ahead when it breaks links to a section; whoever published hears which.
    const warnings = await this.brokenSectionLinks(type, id, locale, schema, live, doc);
    return { ...(await this.getDocument(type, id, locale)), issues: [], ...(redirect ? { redirect } : {}), ...(warnings.length ? { warnings } : {}) };
  }

  /**
   * Publishing without storing anything: the merge, `content.beforeValidate` and `content.beforeWrite` (with
   * `dryRun: true`), validation, `unique` and references, refusing exactly as `publish` would. Writes nothing:
   * no version, no `content.afterWrite`, no redirect. Answers with publishing's `warnings` too.
   */
  async publishDryRun(type: string, id: string, localeInput?: string, selection: PublishSelection = {}): Promise<{ ok: true, warnings?: string[] }> {
    const locale = this.locale(localeInput);
    const checked = await this.checkPublish(type, id, locale, selection, true);
    const warnings = checked.nothing ? [] : await this.brokenSectionLinks(type, id, locale, checked.schema, checked.live, checked.doc);
    return { ok: true, ...(warnings.length ? { warnings } : {}) };
  }

  /** Everything `publish` does before storing: permission, the merge, the write pipeline. Only reads. */
  private async checkPublish(type: string, id: string, locale: string, selection: PublishSelection, dryRun: boolean) {
    const session = this.writer({ action: "publish", type, locale });
    const row = await this.getRow(id, locale);
    if(!row || row.type !== type) throw new HttpError(404, "Document not found");
    const schema = getSchema(this.config, type);
    const open = await this.branchRows(id, locale);
    const chosen = selection.branches ? open.filter(b => selection.branches!.includes(b.owner)) : open;
    const live = parseCopy(schema, row.published);
    if(!chosen.length) {
      if(!live) throw new HttpError(409, "There's nothing to publish");
      return { nothing: true as const };
    }
    const result = merge(schema, live, { branches: chosen.map(b => toBranch(schema, b)), ...this.selectionMaps(selection) });
    if(result.unresolved.length) {
      throw new HttpError(409, `${this.describeUnresolved(result.unresolved, chosen)} Choose which to publish.`, {
        conflicts: result.unresolved.map(u => ({ group: u.group, status: u.status, owners: u.changes.map(c => c.owner), paths: u.changes.map(c => c.change.path) }))
      });
    }
    // Hidden and read-only fields aren't anyone's changes; they come from the newest copy, and plugins derive them again.
    const merged = result.data as DocumentData;
    const newest = parseCopy(schema, chosen[0]!.data);
    for(const [key, field] of Object.entries(schema.shape)) {
      if((field.hidden || field.readOnly || unwrap(field).hidden || unwrap(field).readOnly) && key in newest) merged[key] = newest[key];
    }
    const { doc, issues } = await this.prepare(schema, type, id, locale, "publish", merged, session, dryRun);
    if(issues.length) throw new HttpError(422, "Fix the highlighted fields before publishing", { issues });
    return { nothing: false as const, session, schema, row, chosen, live, result, doc };
  }

  /**
   * The changes that need a choice, in words: which field, and who changed it differently (or that live
   * moved on since). "Title was changed differently by Sam and you."
   */
  private describeUnresolved(unresolved: Array<{ group: string, status: "stale" | "conflict", changes: Array<{ owner: string, change: { label: string[] } }> }>, rows: BranchRow[]): string {
    const names = new Map(rows.map(row => [row.owner, row.owner === this.scope.session?.sub ? "you" : row.owner_name ?? "someone else"]));
    function list(items: string[]) {
      return items.length <= 1 ? items[0] ?? "" : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
    }
    const sentences = unresolved.slice(0, 3).map(u => {
      const label = u.changes[0]?.change.label.at(-1) ?? "A field";
      if(u.status === "stale") return `${label} was changed on the live page since these edits started.`;
      const people = [...new Set(u.changes.map(c => names.get(c.owner) ?? "someone else"))].sort((a, b) => Number(a === "you") - Number(b === "you"));
      return `${label} was changed differently by ${list(people)}.`;
    });
    const more = unresolved.length > 3 ? ` And ${unresolved.length - 3} more.` : "";
    return `${sentences.join(" ")}${more}`;
  }

  /** Documents with unpublished changes, of the types the reader can read, most recently changed first. */
  async pendingDocuments(args: { limit?: number } = {}): Promise<{ documents: PendingDocument[] }> {
    if(!this.scope.trusted && !this.scope.session) throw new HttpError(401, "Sign in required");
    const types = Object.keys(this.config.schemas).filter(type => (this.scope.trusted && !this.scope.session) || can(this.state, this.scope.session, { action: "read", type }));
    if(!types.length) return { documents: [] };
    const rows = await all<{ id: string, type: string, locale: string, live: number, branches: string }>(this.db,
      `SELECT d.id, d.type, d.locale, d.published IS NOT NULL AS live,
        (SELECT json_group_array(json_object('owner', owner, 'name', owner_name, 'via', via, 'updatedAt', updated_at, 'data', json(data)))
          FROM (SELECT * FROM vibe_branches b WHERE b.id = d.id AND b.locale = d.locale ORDER BY b.updated_at DESC)) AS branches,
        (SELECT MAX(b.updated_at) FROM vibe_branches b WHERE b.id = d.id AND b.locale = d.locale) AS newest
      FROM vibe_documents d
      WHERE d.type IN (${types.map(() => "?").join(", ")}) AND EXISTS (SELECT 1 FROM vibe_branches b WHERE b.id = d.id AND b.locale = d.locale)
      ORDER BY newest DESC, d.id DESC LIMIT ?`,
      [...types, Math.min(Math.max(args.limit ?? 100, 1), 200)]);
    return {
      documents: rows.map(row => {
        const open = JSON.parse(row.branches) as Array<{ owner: string, name: string | null, via: string, updatedAt: number, data: DocumentData }>;
        return {
          type: row.type,
          id: row.id,
          locale: row.locale,
          title: this.titleOf(row.type, open[0]?.data ?? null),
          live: Boolean(row.live),
          updatedAt: iso(open[0]?.updatedAt ?? null)!,
          pending: open.map(b => ({ owner: b.owner, name: b.name, via: b.via, updatedAt: iso(b.updatedAt)! })),
          canPublish: (this.scope.trusted && !this.scope.session) || can(this.state, this.scope.session, { action: "publish", type: row.type, locale: row.locale })
        };
      })
    };
  }

  /** A selection's `skip` and `resolve`, as the merge takes them. */
  private selectionMaps(selection: PublishSelection): { skip: Map<string, Set<string>>, resolve: Map<string, Resolution> } {
    const skip = new Map<string, Set<string>>();
    for(const item of selection.skip ?? []) skip.set(item.owner, (skip.get(item.owner) ?? new Set()).add(item.path));
    const resolve = new Map<string, Resolution>((selection.resolve ?? []).map(r => [r.group, "value" in r ? { value: r.value } : { use: r.use ?? "live" }]));
    return { skip, resolve };
  }

  /** Every branch with pending changes, each change checked against live and the other branches. */
  async changes(type: string, id: string, localeInput?: string): Promise<{ live: DocumentData | null, publishedVer: number | null, branches: BranchChanges[] }> {
    const locale = this.locale(localeInput);
    require(this.state, this.scope.session, { action: "read", type });
    const row = await this.getRow(id, locale);
    if(!row || row.type !== type) throw new HttpError(404, "Document not found");
    const schema = getSchema(this.config, type);
    const open = await this.branchRows(id, locale);
    const live = parseCopy(schema, row.published);
    const checked = check(schema, live, open.map(b => toBranch(schema, b)));
    return {
      live,
      publishedVer: row.published_ver,
      branches: open.map(b => ({
        owner: b.owner,
        name: b.owner_name,
        via: b.via,
        mine: b.owner === this.owner,
        createdAt: iso(b.created_at)!,
        updatedAt: iso(b.updated_at)!,
        baseVer: b.base_ver,
        base: parseCopy(schema, b.base),
        data: parseCopy(schema, b.data),
        changes: checked.get(b.owner)!.filter(c => c.status !== "live")
      })).filter(b => b.changes.length)
    };
  }

  /**
   * Throws away someone's unpublished changes: yours by default, or another person's with the publish
   * permission. Saved versions stay in the history.
   */
  async discardBranch(type: string, id: string, localeInput?: string, ownerInput?: string) {
    const locale = this.locale(localeInput);
    const owner = ownerInput ?? this.owner;
    this.writer({ action: owner === this.owner ? "write" : "publish", type, locale });
    const row = await this.getRow(id, locale);
    if(!row || row.type !== type) throw new HttpError(404, "Document not found");
    const open = await this.branchRows(id, locale);
    if(!open.some(b => b.owner === owner)) return this.getDocument(type, id, locale);
    if(row.published === null && open.length === 1) {
      throw new HttpError(409, "This document has never been published, so discarding these changes would leave nothing. Delete the document instead.");
    }
    await this.batch([
      this.orm.delete(branches).where(and(eq(branches.id, id), eq(branches.locale, locale), eq(branches.owner, owner))),
      ...this.linkCopy(type, { id, locale, owner }, null)
    ]);
    this.note({ locale, owner });
    return this.getDocument(type, id, locale);
  }

  /** Branches whose every change live already has: nothing left to publish. */
  private async pruneBranches(type: string, id: string, locale: string) {
    const row = await this.getRow(id, locale);
    if(!row?.published) return;
    const open = await this.branchRows(id, locale);
    const schema = getSchema(this.config, type);
    const checked = check(schema, parseCopy(schema, row.published), open.map(b => toBranch(schema, b)));
    const done = open.filter(b => checked.get(b.owner)!.every(c => c.status === "live"));
    if(done.length) {
      await this.batch([
        this.orm.delete(branches).where(and(eq(branches.id, id), eq(branches.locale, locale), inArray(branches.owner, done.map(b => b.owner)))),
        ...done.flatMap(b => this.linkCopy(type, { id, locale, owner: b.owner }, null))
      ]);
    }
  }

  /**
   * Unpublishing leaves nothing to edit when no one has a branch, so the live copy becomes `owner`'s,
   * started from nothing: publishing it again brings it all back. Branches already open are started from
   * nothing too, keeping their data: with no live copy for them to differ from, their whole contents are
   * their changes, so publishing brings back the fields they didn't touch as well.
   */
  private keepCopyStatements(id: string, locale: string, row: DocumentRow, open: BranchRow[], owner: string, name: string | null): Array<BatchItem<"sqlite">> {
    if(row.published === null) return [];
    if(open.length) {
      return [this.orm.update(branches).set({ base_ver: null, base: null }).where(and(eq(branches.id, id), eq(branches.locale, locale)))];
    }
    const now = Date.now();
    return [
      this.orm.insert(branches).values({ id, locale, owner, owner_name: name, base_ver: null, base: null, data: row.published, via: this.activityScope.via, created_at: now, updated_at: now })
        .onConflictDoNothing(),
      // Someone may have started a branch since: its links are its own.
      ...this.linkCopy(row.type, { id, locale, owner }, row.published, { guarded: true })
    ];
  }

  private async appendVersion(id: string, locale: string, data: string, session: Session | null): Promise<number> {
    const row = await first<{ ver: number }>(
      this.db,
      `INSERT INTO vibe_versions (id, locale, ver, data, author, created_at)
       SELECT ?, ?, COALESCE(MAX(ver), 0) + 1, ?, ?, ? FROM vibe_versions WHERE id = ? AND locale = ?
       RETURNING ver`,
      [id, locale, data, session?.sub ?? "system", Date.now(), id, locale]
    );
    return row!.ver;
  }

  async unpublish(type: string, id: string, localeInput?: string) {
    const locale = this.locale(localeInput);
    this.writer({ action: "publish", type, locale });
    const row = await this.getRow(id, locale);
    if(!row || row.type !== type) throw new HttpError(404, "Document not found");
    const keep = this.keepCopyStatements(id, locale, row, await this.branchRows(id, locale), this.owner, this.ownerName);
    await this.batch([
      ...keep,
      this.orm.update(documents).set({ published: null, published_ver: null, published_at: null })
        .where(and(eq(documents.id, id), eq(documents.locale, locale))),
      ...this.linkCopy(type, { id, locale, owner: null }, null),
      this.orm.delete(schedules).where(and(eq(schedules.id, id), eq(schedules.locale, locale), eq(schedules.action, "unpublish")))
    ]);
    this.afterWrite({ type, id, locale, action: "unpublish", valid: false, doc: null });
    if(this.isPages(type)) await this.resumePausedRedirects(id);
    return this.getDocument(type, id, locale);
  }

  /** Documents whose live copy or any branch references or links to this one (up to `limit`, 100 by default), in any language. */
  async incomingReferences(id: string, limit = 100): Promise<Array<{ id: string, type: string, locale: string }>> {
    return this.pointingAt(id, "document", limit);
  }

  /**
   * Documents (each language apart) whose live copy or any branch points at a document or a file: from the link
   * index, or while it's being built, from reading every document that mentions the ID.
   */
  private async pointingAt(id: string, target: "document" | "asset", limit: number): Promise<Array<{ id: string, type: string, locale: string }>> {
    if(await this.linkIndex.ready(this.scope.ctx)) {
      return all(this.db,
        `SELECT DISTINCT from_id AS id, from_type AS type, from_locale AS locale FROM vibe_links
          WHERE to_id = ? AND kind ${target === "asset" ? "=" : "!="} 'asset' AND from_id != ? ORDER BY from_type, from_id, from_locale LIMIT ?`,
        [id, id, limit]);
    }
    return this.orm.select({ id: documents.id, type: documents.type, locale: documents.locale }).from(documents)
      .where(and(ne(documents.id, id), mentions(id)))
      .limit(limit);
  }

  /** Moves the document (or one translation) to the trash. Its history stays until the trash is purged. */
  async delete(type: string, id: string, options: { force?: boolean, locale?: string, redirectTo?: string } = {}) {
    const session = this.writer({ action: "delete", type });
    if(options.redirectTo && !(options.locale && options.locale !== this.defaultLocale)) this.requireRedirects("write");
    const exists = (await this.orm.select({ id: documents.id }).from(documents).where(and(eq(documents.id, id), eq(documents.type, type))).limit(1))[0];
    if(!exists) throw new HttpError(404, "Document not found");
    if(options.locale && options.locale !== this.defaultLocale) {
      // Removing one translation only.
      const locale = this.locale(options.locale);
      const rows = await this.trashedRows(and(eq(documents.id, id), eq(documents.locale, locale))!);
      if(!rows.length) throw new HttpError(404, "Translation not found");
      const trash = this.trashStatement({ kind: "document", type, itemId: id, locale, label: this.noteLabel(this.documentLabel(type, rows)), payload: rows, session });
      await this.batch([
        trash.statement,
        this.orm.delete(documents).where(and(eq(documents.id, id), eq(documents.locale, locale))),
        this.orm.delete(branches).where(and(eq(branches.id, id), eq(branches.locale, locale))),
        this.orm.delete(schedules).where(and(eq(schedules.id, id), eq(schedules.locale, locale))),
        ...this.linkDrop(id, locale)
      ]);
      this.afterWrite({ type, id, locale, action: "delete", valid: false, doc: null });
      if(this.isPages(type)) await this.resumePausedRedirects(id);
      return { deleted: true, trash: trash.id };
    }
    if(!options.force) {
      const refs = await this.incomingReferences(id);
      if(refs.length) throw new HttpError(409, "Other documents reference this one", { references: refs });
    }
    const output: { cancel?: string } = {};
    await this.state.plugins.transform("content.beforeDelete", { type, id, session: session ?? undefined }, output);
    if(output.cancel) throw new HttpError(409, output.cancel);
    const rows = await this.trashedRows(eq(documents.id, id));
    const trash = this.trashStatement({ kind: "document", type, itemId: id, locale: null, label: this.noteLabel(this.documentLabel(type, rows)), payload: rows, session });
    // Pending schedules are dropped: a restored document shouldn't publish itself on an old timetable.
    await this.batch([
      trash.statement,
      this.orm.delete(documents).where(eq(documents.id, id)),
      this.orm.delete(branches).where(eq(branches.id, id)),
      this.orm.delete(schedules).where(eq(schedules.id, id)),
      ...this.linkDrop(id)
    ]);
    this.afterWrite({ type, id, locale: "*", action: "delete", valid: false, doc: null });
    if(this.isPages(type)) await this.resumePausedRedirects(id);
    const redirected = options.redirectTo ? await this.redirectAfterTrash(type, id, rows, options.redirectTo) : undefined;
    return { deleted: true, trash: trash.id, ...(redirected ? { redirects: redirected } : {}) };
  }

  // --- Order ---------------------------------------------------------------------

  /** Whether the collection is `ordered: true`: dragged into order, which is its default sort. */
  isOrdered(type: string): boolean {
    return Boolean(this.config.collections[type]?.ordered);
  }

  /** The position a new document (or translation) of `type` takes: its other rows', else after the last. Null when not ordered. */
  private async newPosition(type: string, id: string): Promise<string | null> {
    if(!this.isOrdered(type)) return null;
    const own = await first<{ position: string | null }>(this.db, "SELECT position FROM vibe_documents WHERE id = ? AND position IS NOT NULL LIMIT 1", [id]);
    if(own?.position) return own.position;
    return positionBetween(await this.lastPosition(type), null);
  }

  private async lastPosition(type: string): Promise<string | null> {
    const row = await first<{ position: string | null }>(this.db, "SELECT MAX(position) AS position FROM vibe_documents WHERE type = ?", [type]);
    return row?.position ?? null;
  }

  /** Where a document coming back from the trash goes: where it was if no other document holds that place now, else last. */
  private async restoredPosition(type: string, id: string, was: string | null): Promise<string | null> {
    if(!this.isOrdered(type)) return was;
    const own = await first<{ position: string | null }>(this.db, "SELECT position FROM vibe_documents WHERE id = ? AND position IS NOT NULL LIMIT 1", [id]);
    if(own?.position) return own.position;
    if(isPositionKey(was) && !(await first(this.db, "SELECT 1 FROM vibe_documents WHERE type = ? AND position = ? LIMIT 1", [type, was]))) return was;
    return positionBetween(await this.lastPosition(type), null);
  }

  /**
   * Moves a document of an ordered collection to just before or after another. Writes only the moved
   * document's position, on all its locale rows, unless the collection has documents without a valid,
   * distinct position (made before it was ordered), which are numbered once in their current order first.
   * The order is live at once: it isn't content, so it leaves nothing to publish and clashes with no edit.
   */
  async reorder(type: string, id: string, target: { before?: string, after?: string }) {
    getSchema(this.config, type);
    this.writer({ action: "publish", type });
    if(!this.isOrdered(type)) throw new HttpError(400, `"${type}" isn't ordered. Set \`ordered: true\` on the collection to order its documents.`);
    const otherId = target.before ?? target.after;
    if(!otherId || (target.before && target.after)) throw new HttpError(400, "Give exactly one of `before` and `after`: the document this one goes next to");
    if(otherId === id) throw new HttpError(400, "A document can't move next to itself");
    // One row per document: they share a position across locales. The unpositioned order matches the list's (sql.ts).
    let rows = await all<{ id: string, position: string | null }>(this.db,
      `SELECT id, MAX(position) AS position, MIN(created_at) AS created_at, MIN(rowid) AS seq FROM vibe_documents WHERE type = ? GROUP BY id
        ORDER BY position IS NULL, position, created_at, seq`, [type]);
    if(!rows.some(row => row.id === id)) throw new HttpError(404, "Document not found");
    if(!rows.some(row => row.id === otherId)) throw new HttpError(404, `No ${type} document "${otherId}" to move next to`);
    const statements = [];
    const valid = rows.every((row, i) => isPositionKey(row.position) && (i === 0 || rows[i - 1]!.position! < row.position));
    if(!valid) {
      // Number every document in its current order, once.
      const keys = positionsAfter(null, rows.length);
      rows = rows.map((row, i) => ({ ...row, position: keys[i]! }));
      statements.push(...rows.filter(row => row.id !== id).map(row => this.orm.update(documents).set({ position: row.position }).where(eq(documents.id, row.id))));
    }
    const rest = rows.filter(row => row.id !== id);
    const at = rest.findIndex(row => row.id === otherId) + (target.after ? 1 : 0);
    const position = positionBetween(rest[at - 1]?.position ?? null, rest[at]?.position ?? null);
    statements.push(this.orm.update(documents).set({ position }).where(eq(documents.id, id)));
    await this.batch(statements);
    this.note({ id, ...(target.before ? { before: target.before } : { after: target.after }) });
    return { id, position, before: rest[at]?.id ?? null, after: rest[at - 1]?.id ?? null };
  }

  /** Document rows with their branches, as the trash keeps them. */
  private async trashedRows(where: SQL): Promise<TrashedDocument[]> {
    const rows = await this.orm.select().from(documents).where(where);
    if(!rows.length) return [];
    const open = await this.orm.select().from(branches).where(eq(branches.id, rows[0]!.id)).orderBy(desc(branches.updated_at));
    return rows.map(row => ({ ...row, branches: open.filter(b => b.locale === row.locale) }));
  }

  /** The title the editor would show, from the default locale's newest copy. */
  private documentLabel(type: string, rows: TrashedDocument[]): string {
    const row = rows.find(r => r.locale === this.defaultLocale) ?? rows[0];
    if(!row) return "Untitled";
    return this.titleOf(type, JSON.parse(trashedCopy(row) ?? "{}") as DocumentData);
  }

  /** A document's title, as the editor shows it: the configured title field, else the first likely text field. */
  titleOf(type: string, doc: DocumentData | null): string {
    if(type === VARIABLES_TYPE) return "Variables";
    if(!doc || !this.config.schemas[type]) return "Untitled";
    const shape = getSchema(this.config, type).shape;
    const configured = this.config.collections?.[type]?.title;
    const field = configured ?? ["title", "name", "label", "heading"].find(key => shape[key] && unwrap(shape[key]).type === "text")
      ?? Object.entries(shape).find(([, schema]) => unwrap(schema).type === "text")?.[0];
    const value = field ? doc[field] : undefined;
    if(typeof value === "string" && value.trim()) return value.slice(0, 200);
    // A singleton without a title is known by its collection: "Settings".
    const settings = this.config.collections?.[type];
    if(settings?.singleton) return settings.label ?? type.charAt(0).toUpperCase() + type.slice(1);
    return "Untitled";
  }

  async versions(type: string, id: string, localeInput?: string) {
    const locale = this.locale(localeInput);
    require(this.state, this.scope.session, { action: "read", type });
    const rows = await this.orm
      .select({ ver: versions.ver, author: versions.author, created_at: versions.created_at })
      .from(versions)
      .where(and(eq(versions.id, id), eq(versions.locale, locale)))
      .orderBy(desc(versions.ver))
      .limit(200);
    return rows.map(r => ({ ver: r.ver, author: r.author, createdAt: iso(r.created_at) }));
  }

  async version(type: string, id: string, localeInput: string | undefined, ver: number) {
    const locale = this.locale(localeInput);
    require(this.state, this.scope.session, { action: "read", type });
    const row: VersionRow | undefined = (await this.orm.select().from(versions).where(and(eq(versions.id, id), eq(versions.locale, locale), eq(versions.ver, ver))).limit(1))[0];
    if(!row) throw new HttpError(404, "Version not found");
    return { ver: row.ver, author: row.author, createdAt: iso(row.created_at), data: JSON.parse(row.data) };
  }

  /** Restoring copies a snapshot into the working copy; it is not published until you publish. */
  async restore(type: string, id: string, localeInput: string | undefined, ver: number) {
    const { data } = await this.version(type, id, localeInput, ver);
    return this.save({ type, id, locale: localeInput, data });
  }

  async schedule(type: string, id: string, localeInput: string | undefined, action: "publish" | "unpublish", runAt: string, selection: PublishSelection = {}) {
    const locale = this.locale(localeInput);
    const session = this.writer({ action: "publish", type, locale });
    const at = Date.parse(runAt);
    if(Number.isNaN(at)) throw new HttpError(400, "Invalid date");
    if(at < Date.now() - 60_000) throw new HttpError(400, "That time is in the past");
    const row = await this.getRow(id, locale);
    if(!row || row.type !== type) throw new HttpError(404, "Document not found");
    let ver: number | null = null;
    let redirect: { from: string, to: string } | undefined;
    const wantRedirect = action === "publish" && selection.redirect === true;
    if(wantRedirect) this.requireRedirects("write");
    if(action === "publish") {
      // Snapshot the merge of everyone's changes now, so later edits aren't published by surprise.
      const schema = getSchema(this.config, type);
      const open = await this.branchRows(id, locale);
      const chosen = selection.branches ? open.filter(b => selection.branches!.includes(b.owner)) : open;
      const live = parseCopy(schema, row.published);
      if(!chosen.length && !live) throw new HttpError(409, "There's nothing to publish");
      const result = merge(schema, live, { branches: chosen.map(b => toBranch(schema, b)), ...this.selectionMaps(selection) });
      if(result.unresolved.length) {
        throw new HttpError(409, `${this.describeUnresolved(result.unresolved, chosen)} Settle them on the review screen, then schedule.`, {
          conflicts: result.unresolved.map(u => ({ group: u.group, status: u.status, owners: u.changes.map(c => c.owner), paths: u.changes.map(c => c.change.path) }))
        });
      }
      const { doc, issues } = await this.prepare(schema, type, id, locale, "publish", result.data, session);
      if(issues.length) throw new HttpError(422, "Fix the highlighted fields before scheduling", { issues });
      ver = await this.appendVersion(id, locale, JSON.stringify(doc), session);
      // The addresses are worked out again when it runs; this is what it will do now, for the answer.
      if(wantRedirect && this.hasUrl(type)) {
        const from = this.documentUrl(type, live, id, locale);
        const to = this.documentUrl(type, doc, id, locale);
        if(from && to && from !== to) redirect = { from, to };
      }
    }
    const createdBy = session?.sub ?? "system";
    const flag = wantRedirect ? 1 : 0;
    await this.orm.insert(schedules)
      .values({ id, locale, ver, action, run_at: at, created_by: createdBy, redirect: flag })
      .onConflictDoUpdate({ target: [schedules.id, schedules.locale, schedules.action], set: { ver, run_at: at, created_by: createdBy, redirect: flag } });
    if(redirect) this.note({ redirect: `${redirect.from} → ${redirect.to}` });
    return { ...(await this.getDocument(type, id, locale)), ...(redirect ? { redirect } : {}) };
  }

  async cancelSchedule(type: string, id: string, localeInput: string | undefined, action: "publish" | "unpublish") {
    const locale = this.locale(localeInput);
    this.writer({ action: "publish", type, locale });
    await this.orm.delete(schedules).where(and(eq(schedules.id, id), eq(schedules.locale, locale), eq(schedules.action, action)));
    return this.getDocument(type, id, locale);
  }

  /**
   * Documents whose content type the config no longer defines: nothing else in the CMS can reach them,
   * yet they're exported, and an import into a site without the type refuses them. Lists them per
   * type, live documents and trashed ones; unless `dryRun`, deletes them for good with their versions,
   * branches and schedules (search rows follow by trigger). `type` limits it to one removed type.
   * Needs `manageTrash`, since no role can have rules for a type that doesn't exist.
   */
  async purgeUnknownTypes(options: { type?: string, dryRun?: boolean } = {}): Promise<{ types: UnknownTypeCount[], purged: boolean }> {
    if(!this.scope.trusted || this.scope.session) require(this.state, this.scope.session, { action: "write", scope: "trash" });
    const known = Object.keys(this.config.schemas);
    if(options.type !== undefined && known.includes(options.type)) throw new HttpError(400, `"${options.type}" is still a content type in this site's config; delete its documents in the editor instead`);
    const unknownDocs = known.length ? notInArray(documents.type, known) : sql`1`;
    const unknownTrash = and(eq(trash.kind, "document"), isNotNull(trash.type), known.length ? notInArray(trash.type, known) : sql`1`);
    const [live, trashed] = await Promise.all([
      this.orm.select({ type: documents.type, documents: count(), ids: sql<number>`count(distinct ${documents.id})` }).from(documents)
        .where(and(unknownDocs, options.type === undefined ? undefined : eq(documents.type, options.type))).groupBy(documents.type),
      this.orm.select({ type: trash.type, trashed: count() }).from(trash)
        .where(and(unknownTrash, options.type === undefined ? undefined : eq(trash.type, options.type))).groupBy(trash.type)
    ]);
    const byType = new Map<string, UnknownTypeCount>();
    for(const row of live) byType.set(row.type, { type: row.type, documents: Number(row.ids), translations: row.documents, trashed: 0 });
    for(const row of trashed) {
      const entry = byType.get(row.type!) ?? { type: row.type!, documents: 0, translations: 0, trashed: 0 };
      entry.trashed = row.trashed;
      byType.set(row.type!, entry);
    }
    const types = [...byType.values()].sort((a, b) => a.type.localeCompare(b.type));
    if(options.type !== undefined && !types.length) throw new HttpError(404, `There are no documents of type "${options.type}"`);
    if(options.dryRun || !types.length) return { types, purged: false };

    const names = types.map(t => t.type);
    const liveIds = this.orm.select({ id: documents.id }).from(documents).where(inArray(documents.type, names));
    const trashedIds = this.orm.select({ id: trash.item_id }).from(trash).where(and(eq(trash.kind, "document"), inArray(trash.type, names)));
    // Dependents first, while the subqueries can still find their documents; one batch, so it all goes or none does.
    await this.batch([
      ...[liveIds, trashedIds].flatMap(ids => [
        this.orm.delete(versions).where(inArray(versions.id, ids)),
        this.orm.delete(branches).where(inArray(branches.id, ids)),
        this.orm.delete(schedules).where(inArray(schedules.id, ids))
      ]),
      this.orm.delete(trash).where(and(eq(trash.kind, "document"), inArray(trash.type, names))),
      this.orm.run(sql`DELETE FROM vibe_links WHERE from_id IN (SELECT id FROM vibe_documents WHERE ${inArray(documents.type, names)})`) as unknown as BatchItem<"sqlite">,
      this.orm.delete(documents).where(inArray(documents.type, names)),
      // The deletes marked their copies for the link index; with their rows gone, there's nothing left to refresh.
      this.orm.run(sql`DELETE FROM vibe_link_stale WHERE NOT EXISTS (SELECT 1 FROM vibe_documents d WHERE d.id = vibe_link_stale.id AND d.locale = vibe_link_stale.locale)
        AND NOT EXISTS (SELECT 1 FROM vibe_links l WHERE l.from_id = vibe_link_stale.id AND l.from_locale = vibe_link_stale.locale AND l.copy = vibe_link_stale.copy)`) as unknown as BatchItem<"sqlite">
    ]);
    this.note({ types: names });
    return { types, purged: true };
  }

  /** Called from the `scheduled` handler. */
  async runSchedules(now = Date.now()): Promise<number> {
    const due: Array<ScheduleRow & { type: string }> = await this.orm
      .select({
        id: schedules.id,
        locale: schedules.locale,
        ver: schedules.ver,
        action: schedules.action,
        run_at: schedules.run_at,
        created_by: schedules.created_by,
        redirect: schedules.redirect,
        type: documents.type
      })
      .from(schedules)
      .innerJoin(documents, and(eq(documents.id, schedules.id), eq(documents.locale, schedules.locale)))
      .where(lte(schedules.run_at, now))
      .orderBy(schedules.run_at)
      .limit(50);
    for(const item of due) {
      if(item.action === "publish" && item.ver !== null) {
        // What was live, for working out whether the page's address changes.
        const wasLive = (await this.getRow(item.id, item.locale))?.published ?? null;
        const schema = this.config.schemas[item.type] ? getSchema(this.config, item.type) : null;
        const guards = schema ? this.exclusiveGuards(schema, item.id, item.locale) : [];
        const version = (await this.orm.select({ data: versions.data }).from(versions)
          .where(and(eq(versions.id, item.id), eq(versions.locale, item.locale), eq(versions.ver, item.ver))).limit(1))[0];
        const published = await this.batch([
          this.orm.update(documents).set({
            published: sql`(SELECT ${versions.data} FROM ${versions} WHERE ${versions.id} = ${item.id} AND ${versions.locale} = ${item.locale} AND ${versions.ver} = ${item.ver})`,
            published_ver: item.ver,
            published_at: now
          }).where(and(eq(documents.id, item.id), eq(documents.locale, item.locale))),
          ...guards,
          ...this.linkCopy(item.type, { id: item.id, locale: item.locale, owner: null }, version?.data ?? null, { guarded: true }),
          this.orm.delete(schedules).where(and(eq(schedules.id, item.id), eq(schedules.locale, item.locale), eq(schedules.action, "publish")))
        ]).then(() => true, async (error: unknown) => {
          if(!guards.length || !schema) throw error;
          // Only a taken item drops the schedule; anything else fails this run and is retried on the next.
          const version = await first<{ data: string }>(this.db, "SELECT data FROM vibe_versions WHERE id = ? AND locale = ? AND ver = ?", [item.id, item.locale, item.ver]);
          const taken = version ? await this.checkExclusive(schema, item.type, item.id, item.locale, parseCopy(schema, version.data)) : [];
          if(!taken.length) throw error;
          return false;
        });
        if(!published) {
          // Another document published an `exclusive` item this version lists since it was scheduled. The
          // schedule is dropped rather than retried every minute; the document shows why when opened.
          await this.batch([this.orm.delete(schedules).where(and(eq(schedules.id, item.id), eq(schedules.locale, item.locale), eq(schedules.action, "publish")))]);
          await this.recordActivity({ action: "documents.publish", ok: false, error: "An item in an exclusive list is already in another document", targetType: item.type, targetId: item.id, locale: item.locale, summary: { ver: item.ver, scheduled: item.run_at } }, { via: "cron", system: "cron", onBehalfOf: item.created_by });
          continue;
        }
        await this.pruneBranches(item.type, item.id, item.locale);
        const row = await this.getRow(item.id, item.locale);
        const redirected = await this.redirectAfterSchedule(item, wasLive, row?.published ?? null);
        this.afterWrite({ type: item.type, id: item.id, locale: item.locale, action: "publish", valid: Boolean(row?.published), doc: row?.published ? JSON.parse(row.published) as DocumentData : null });
        await this.recordActivity({ action: "documents.publish", ok: true, targetType: item.type, targetId: item.id, locale: item.locale, targetLabel: this.titleOf(item.type, row?.published ? JSON.parse(row.published) as DocumentData : null), summary: { ver: item.ver, scheduled: item.run_at, ...(redirected ? { redirect: redirected } : {}) } }, { via: "cron", system: "cron", onBehalfOf: item.created_by });
      } else if(item.action === "unpublish") {
        const row = await this.getRow(item.id, item.locale);
        const keep = row ? this.keepCopyStatements(item.id, item.locale, row, await this.branchRows(item.id, item.locale), item.created_by, null) : [];
        await this.batch([
          ...keep,
          this.orm.update(documents).set({ published: null, published_ver: null, published_at: null })
            .where(and(eq(documents.id, item.id), eq(documents.locale, item.locale))),
          ...this.linkCopy(item.type, { id: item.id, locale: item.locale, owner: null }, null),
          this.orm.delete(schedules).where(and(eq(schedules.id, item.id), eq(schedules.locale, item.locale), eq(schedules.action, "unpublish")))
        ]);
        this.afterWrite({ type: item.type, id: item.id, locale: item.locale, action: "unpublish", valid: false, doc: null });
        if(this.isPages(item.type)) await this.resumePausedRedirects(item.id);
        await this.recordActivity({ action: "documents.unpublish", ok: true, targetType: item.type, targetId: item.id, locale: item.locale, summary: { scheduled: item.run_at } }, { via: "cron", system: "cron", onBehalfOf: item.created_by });
      }
    }
    return due.length;
  }

  // --- Variables (editor API) ------------------------------------------------

  /**
   * Every variable with its value in a locale: your working copy (`value`), the live one (`published`),
   * and in another locale the default locale's (`inherited`) that shows while it's unset. Also the
   * formatters content can use, and the variables document's state.
   */
  async listVariables(localeInput?: string) {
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
  }

  /** One variable, as `listVariables` describes it. */
  async getVariable(key: string, localeInput?: string) {
    const listing = await this.listVariables(localeInput);
    const found = listing.variables.find(variable => variable.key === key);
    if(!found) throw new HttpError(404, `No variable "${key}"${suggestVariable(this.config, key) ? `. Did you mean "${suggestVariable(this.config, key)}"?` : ""}`);
    return { locale: listing.locale, ...found };
  }

  /** The values this locale's own copy sets, without the default locale's. */
  private async ownVariables(locale: string): Promise<DocumentData | null> {
    const row = (await this.workingRows(VARIABLES_ID)).find(r => r.type === VARIABLES_TYPE && r.locale === locale);
    return row?.draft ? JSON.parse(row.draft) as DocumentData : null;
  }

  private variableRow(info: VariableInfo, resolver: VariableResolver, draft: DocumentData, live: DocumentData, inherited: DocumentData | null, own: DocumentData | null) {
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
  }

  /**
   * Sets variables in your copy of the variables document, a candidate for publishing like any document's.
   * Keys are dot paths (`office.address.city`); null unsets one, so a translation shares the default
   * locale's again.
   */
  async setVariables(input: { values: Record<string, unknown>, locale?: string, publish?: boolean }) {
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
  }

  /**
   * Brings `vibe_variable_uses` up to date: re-reads each document written since the last call (the
   * triggers in `variableTriggers` mark them), or every document once after the config changes, since
   * which fields read variables and what fits where depend on it. A big first index carries over to
   * the next call rather than running past a request's limits.
   */
  private async refreshUses(): Promise<void> {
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
  }

  /** The variables one document uses, in its live copy and every branch, once per key, field and copy. */
  private usesIn(row: UseSource): Array<{ title: string, live: boolean, key: string, path: string, kind: string, checked: boolean, issue: string | null }> {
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
        const field = unwrap(use.field) as TextSchema;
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
  }

  /**
   * Changes every use of the variable `from` (and its nested keys) to `to`, for a key renamed in the
   * config. Each document is saved like any edit, as your copy, and republished only when it was live
   * with no unpublished changes, so drafts stay drafts. Documents you can't edit, and other people's
   * unpublished changes, are left as they are and listed. When `from` is no longer declared, its stored
   * value moves to `to` too, unless `to` has one. `dryRun` lists what would change.
   */
  async renameVariable(input: { from: string, to: string, dryRun?: boolean }) {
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
  }

  /**
   * After any write to the variables: when their live values changed since the last time, tells
   * `variables.afterPublish` what changed and which live documents show it. The live values each
   * locale reads (its own over the default locale's) are kept in `vibe_meta` to compare against.
   */
  private async variablesPublished(): Promise<void> {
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
  }

  /**
   * Where variables are used, across every document you can read, in their live copies and in anyone's
   * unpublished changes, from the usage index: per variable, how many documents use it; with `keys`,
   * the live documents a change to those variables would show in. Also every use of a variable that
   * doesn't exist (with a "Did you mean…?"), and fields a variable's value makes invalid.
   */
  async variableUsage(input: { keys?: string[], locale?: string } = {}) {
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

  // --- Media -----------------------------------------------------------------

  private get storage(): R2 {
    if(!this.state.storage) throw new HttpError(501, "No `storage` binding: media uploads need an R2 bucket");
    return this.state.storage;
  }

  async upload(file: File, options: { folder?: string | null, type?: string, field?: string, stripMetadata?: boolean }) {
    const session = this.writer({ action: "write", scope: "media" });
    // Browsers send unknown types (often .md, .yaml, .csv) as octet-stream in multipart bodies.
    const sent = file.type && file.type !== "application/octet-stream" ? file.type : null;
    const mime = sent ?? mimeFor(file.name) ?? "application/octet-stream";
    let schema: AssetSchema | undefined;
    if(options.type && options.field) {
      const found = schemaAt(getSchema(this.config, options.type), options.field.split("."));
      const inner = found && unwrap(found);
      if(inner?.type !== "asset") throw new HttpError(400, `"${options.field}" is not an asset field`);
      schema = inner as AssetSchema;
    }
    const output = {
      filename: (file.name || "upload").replace(/[/\\]/g, "_").slice(0, 200),
      folder: normalizeFolder(options.folder ?? schema?.folder)
    } as { filename: string, folder: string | null, reject?: string };
    await this.state.plugins.transform("media.beforeUpload", { mime, size: file.size, session: session ?? undefined }, output);
    if(output.reject) throw new HttpError(422, output.reject);
    let metadataRemoved = false;
    if(hasMetadataSupport(mime) && (options.stripMetadata ?? (await this.storedSite()).stripMetadata ?? true)) {
      const stripped = stripMetadata(new Uint8Array(await file.arrayBuffer()), mime);
      if(stripped) {
        file = new File([stripped], file.name, { type: file.type });
        metadataRemoved = true;
      }
    }
    const head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
    const meta: AssetMeta = mime.startsWith("image/") ? analyzeImage(head, mime) : {};
    if(metadataRemoved) meta.metadataRemoved = true;
    for(const [pattern, analyze] of this.state.plugins.analyzers()) {
      if(mimeMatches(mime, [pattern])) Object.assign(meta, await analyze(head, mime));
    }
    if(schema) {
      const message = checkAsset(schema, mime, file.size, meta);
      if(message) throw new HttpError(422, message);
    }
    const id = newId("ast");
    const key = `assets/${id}`;
    await this.storage.put(key, file, { httpMetadata: { contentType: mime } });
    const row: AssetRow = {
      id,
      key,
      folder: normalizeFolder(output.folder),
      filename: output.filename,
      mime,
      size: file.size,
      meta: JSON.stringify(meta),
      created_at: Date.now(),
      created_by: session?.sub ?? "system"
    };
    await this.orm.insert(assets).values(row);
    await this.touchFolder(row.folder);
    return this.toAsset(row);
  }

  async listAssets(options: { folder?: string, search?: string, accept?: string[], limit?: number, offset?: number }) {
    require(this.state, this.scope.session, { action: "read", scope: "media" });
    const conditions: SQL[] = [];
    if(options.folder !== undefined) conditions.push(options.folder === "" ? isNull(assets.folder) : eq(assets.folder, options.folder));
    if(options.search) conditions.push(like(assets.filename, `%${options.search}%`));
    const accept = mimeCondition(options.accept);
    if(accept) conditions.push(accept);
    const where = conditions.length ? and(...conditions) : undefined;
    const rows = await this.orm.select().from(assets).where(where)
      .orderBy(desc(assets.created_at))
      .limit(Math.min(options.limit ?? 60, 200))
      .offset(options.offset ?? 0);
    const total = (await this.orm.select({ n: count() }).from(assets).where(where))[0];
    const folderList = await this.listFolders();
    return { assets: rows.map(r => this.toAsset(r)), total: total?.n ?? 0, folders: folderList.map(f => f.path) };
  }

  // --- Folders ---------------------------------------------------------------

  private async touchFolder(path: string | null) {
    if(path) await this.orm.insert(folders).values({ path, created_at: Date.now() }).onConflictDoNothing();
  }

  /** Every folder: stored ones, ones files are in, and all their parents. `accept` counts only files of those types. */
  async listFolders(options: { accept?: string[] } = {}): Promise<MediaFolder[]> {
    require(this.state, this.scope.session, { action: "read", scope: "media" });
    const types = mimeCondition(options.accept);
    const [stored, counts, holding] = await Promise.all([
      this.orm.select({ path: folders.path }).from(folders),
      this.orm.select({ folder: assets.folder, n: count() }).from(assets).where(types ? and(isNotNull(assets.folder), types) : isNotNull(assets.folder)).groupBy(assets.folder),
      // Folders with files of other types still exist, with a count of 0.
      types ? this.orm.selectDistinct({ folder: assets.folder }).from(assets).where(isNotNull(assets.folder)) : Promise.resolve([])
    ]);
    const files = new Map(counts.map(c => [c.folder!, c.n]));
    const paths = new Set<string>();
    for(const path of [...stored.map(s => s.path), ...files.keys(), ...holding.map(h => h.folder!)]) withAncestors(path).forEach(p => paths.add(p));
    return [...paths].sort((a, b) => a.localeCompare(b)).map(path => ({ path, files: files.get(path) ?? 0 }));
  }

  async createFolder(input: string): Promise<MediaFolder> {
    this.writer({ action: "write", scope: "media" });
    const path = normalizeFolder(input);
    if(!path) throw new HttpError(400, "Name the folder");
    await this.touchFolder(path);
    return { path, files: 0 };
  }

  /** Renames or moves a folder with everything in it. */
  async moveFolder(fromInput: string, toInput: string): Promise<{ path: string }> {
    this.writer({ action: "write", scope: "media" });
    const from = normalizeFolder(fromInput);
    const to = normalizeFolder(toInput);
    if(!from || !to) throw new HttpError(400, "Both folders need a name");
    if(from === to) return { path: to };
    if(to.startsWith(`${from}/`)) throw new HttpError(400, "A folder can't move into itself");
    const existing = await this.listFolders();
    if(!existing.some(f => f.path === from)) throw new HttpError(404, "Folder not found");
    if(existing.some(f => f.path === to)) throw new HttpError(409, `There's already a folder called "${to}"`);
    // Prefix compare rather than LIKE, so `%` and `_` in names stay literal.
    const prefix = `${from}/`;
    await this.orm.update(assets)
      .set({ folder: sql`${to} || substr(${assets.folder}, ${from.length + 1})` })
      .where(or(eq(assets.folder, from), sql`substr(${assets.folder}, 1, ${prefix.length}) = ${prefix}`));
    await this.orm.update(folders)
      .set({ path: sql`${to} || substr(${folders.path}, ${from.length + 1})` })
      .where(or(eq(folders.path, from), sql`substr(${folders.path}, 1, ${prefix.length}) = ${prefix}`));
    await this.touchFolder(to);
    return { path: to };
  }

  /** Only empty folders: files have to be moved or deleted first, so nothing disappears by surprise. */
  async deleteFolder(input: string): Promise<{ deleted: true }> {
    this.writer({ action: "delete", scope: "media" });
    const path = normalizeFolder(input);
    if(!path) throw new HttpError(400, "Name the folder");
    const prefix = `${path}/`;
    const used = (await this.orm.select({ id: assets.id }).from(assets)
      .where(or(eq(assets.folder, path), sql`substr(${assets.folder}, 1, ${prefix.length}) = ${prefix}`)).limit(1))[0];
    if(used) throw new HttpError(409, "This folder still has files in it");
    await this.orm.delete(folders).where(or(eq(folders.path, path), sql`substr(${folders.path}, 1, ${prefix.length}) = ${prefix}`));
    return { deleted: true };
  }

  async getAsset(id: string) {
    require(this.state, this.scope.session, { action: "read", scope: "media" });
    const row = await this.assetRow(id);
    if(!row) throw new HttpError(404, "Asset not found");
    const usage = await this.pointingAt(id, "asset", 50);
    return { ...this.toAsset(row), usage };
  }

  /**
   * A file's content, as a `File` named and typed like the asset. For plugin actions and hooks that
   * process an uploaded file. It reads the whole file into memory, so `maxBytes` (10 MB unless you raise it)
   * refuses bigger ones: `streamAsset` is for large files. Needs read access to media.
   */
  async readAsset(id: string, options: { maxBytes?: number } = {}): Promise<File> {
    require(this.state, this.scope.session, { action: "read", scope: "media" });
    const row = await this.assetRow(id);
    if(!row) throw new HttpError(404, "Asset not found");
    const maxBytes = options.maxBytes ?? READ_ASSET_MAX_BYTES;
    if(row.size > maxBytes) throw new HttpError(413, `The file is ${row.size} bytes; reading is limited to ${maxBytes}`);
    const object = await this.storage.get(row.key);
    if(!object) throw new HttpError(404, "The file's content is gone");
    return new File([await new Response(object.body).arrayBuffer()], row.filename, { type: row.mime });
  }

  /**
   * A file's content as a stream, for files too large to hold in memory (a Worker has little of it): read
   * it in chunks, or pipe it on. Needs read access to media. `readAsset` is the simpler way for small files.
   */
  async streamAsset(id: string): Promise<{ stream: ReadableStream<Uint8Array>, name: string, type: string, size: number }> {
    require(this.state, this.scope.session, { action: "read", scope: "media" });
    const row = await this.assetRow(id);
    if(!row) throw new HttpError(404, "Asset not found");
    const object = await this.storage.get(row.key);
    if(!object) throw new HttpError(404, "The file's content is gone");
    return { stream: object.body as ReadableStream<Uint8Array>, name: row.filename, type: row.mime, size: row.size };
  }

  /**
   * Renames or moves a file, or sets an image's default focal point: the one every use gets unless it
   * sets its own. `focal: null` removes it, so uses without their own center the image again.
   */
  async updateAsset(id: string, patch: { folder?: string | null, filename?: string, focal?: { x: number, y: number } | null }) {
    this.writer({ action: "write", scope: "media" });
    const row = await this.assetRow(id);
    if(!row) throw new HttpError(404, "Asset not found");
    const folder = patch.folder === undefined ? row.folder : normalizeFolder(patch.folder);
    const filename = patch.filename?.trim().replace(/[/\\]/g, "_").slice(0, 200) || row.filename;
    let meta = row.meta;
    if(patch.focal !== undefined) {
      if(!row.mime.startsWith("image/")) throw new HttpError(415, "Only images have a focal point");
      const { focal: _, ...rest } = JSON.parse(row.meta) as AssetMeta;
      meta = JSON.stringify(patch.focal ? { ...rest, focal: { x: clampUnit(patch.focal.x), y: clampUnit(patch.focal.y) } } : rest);
    }
    await this.touchFolder(folder);
    await this.orm.update(assets).set({ folder, filename, meta }).where(eq(assets.id, id));
    return this.toAsset({ ...row, folder, filename, meta });
  }

  /** Replaces a text file's content in place; the asset keeps its ID, so documents still point at it. */
  async replaceContent(id: string, content: ArrayBuffer) {
    this.writer({ action: "write", scope: "media" });
    const row = await this.assetRow(id);
    if(!row) throw new HttpError(404, "Asset not found");
    if(!textKind(row.filename, row.mime)) throw new HttpError(415, "Only text files can be edited");
    if(content.byteLength > MAX_TEXT_EDIT_BYTES) throw new HttpError(413, "Text files can be edited up to 1 MB");
    await this.storage.put(row.key, content, { httpMetadata: { contentType: row.mime } });
    const meta = JSON.parse(row.meta) as AssetMeta;
    const next = JSON.stringify({ ...meta, version: (typeof meta.version === "number" ? meta.version : 0) + 1, editedAt: new Date().toISOString() });
    await this.orm.update(assets).set({ size: content.byteLength, meta: next }).where(eq(assets.id, id));
    return this.toAsset({ ...row, size: content.byteLength, meta: next });
  }

  /**
   * Removes an uploaded photo's location and camera details in place, keeping orientation. The asset
   * keeps its ID; its URL gets a new `?v=`, since media is cached as immutable.
   */
  async stripAssetMetadata(id: string) {
    this.writer({ action: "write", scope: "media" });
    const row = await this.assetRow(id);
    if(!row) throw new HttpError(404, "Asset not found");
    if(!hasMetadataSupport(row.mime)) throw new HttpError(415, "Only JPEG, PNG and WebP images can have their details removed");
    const object = await this.storage.get(row.key);
    if(!object) throw new HttpError(404, "The file's content is gone");
    const stripped = stripMetadata(new Uint8Array(await new Response(object.body).arrayBuffer()), row.mime);
    const meta = JSON.parse(row.meta) as AssetMeta;
    if(!stripped) {
      // Nothing to remove: record that, so the editor stops offering.
      if(meta.metadataRemoved) return this.toAsset(row);
      const next = JSON.stringify({ ...meta, metadataRemoved: true });
      await this.orm.update(assets).set({ meta: next }).where(eq(assets.id, id));
      return this.toAsset({ ...row, meta: next });
    }
    await this.storage.put(row.key, stripped, { httpMetadata: { contentType: row.mime } });
    const next = JSON.stringify({ ...meta, metadataRemoved: true, version: (typeof meta.version === "number" ? meta.version : 0) + 1, editedAt: new Date().toISOString() });
    await this.orm.update(assets).set({ size: stripped.byteLength, meta: next }).where(eq(assets.id, id));
    return this.toAsset({ ...row, size: stripped.byteLength, meta: next });
  }

  async deleteAsset(id: string) {
    const session = this.writer({ action: "delete", scope: "media" });
    const row = await this.assetRow(id);
    if(!row) throw new HttpError(404, "Asset not found");
    const used = await this.pointingAt(id, "asset", 1);
    if(used.length) throw new HttpError(409, "This file is used by a document");
    if((await this.storedSite()).icon === id) throw new HttpError(409, "This file is the site's icon");
    // The R2 object stays until the trash is purged, so restoring brings back the same URL.
    const trash = this.trashStatement({ kind: "asset", type: null, itemId: id, locale: null, label: this.noteLabel(row.filename), payload: row, session });
    await this.batch([trash.statement, this.orm.delete(assets).where(eq(assets.id, id))]);
    return { deleted: true, trash: trash.id };
  }

  // --- Trash -------------------------------------------------------------------

  private async trashDays(): Promise<number> {
    return (await this.storedSite()).trashDays ?? DEFAULT_TRASH_DAYS;
  }

  /** How long deleted items are kept, as set on the Trash page. */
  async trashRetention(): Promise<{ days: number }> {
    if(!this.scope.trusted && !this.scope.session) throw new HttpError(401, "Sign in required");
    return { days: await this.trashDays() };
  }

  async setTrashRetention(days: number): Promise<{ days: number }> {
    if(!this.scope.trusted || this.scope.session) require(this.state, this.scope.session, { action: "write", scope: "trash" });
    const next = await this.storedSite();
    if(days === DEFAULT_TRASH_DAYS) delete next.trashDays;
    else next.trashDays = days;
    await this.putMeta(SITE_KEY, JSON.stringify(next));
    this.note({ days });
    return { days };
  }

  private trashStatement(input: {
    kind: TrashRow["kind"],
    type: string | null,
    itemId: string,
    locale: string | null,
    label: string,
    payload: unknown,
    session: Session | null
  }) {
    const id = newId("trs");
    const statement = this.orm.insert(trash).values({
      id,
      kind: input.kind,
      type: input.type,
      item_id: input.itemId,
      locale: input.locale,
      label: input.label,
      payload: JSON.stringify(input.payload),
      deleted_at: Date.now(),
      deleted_by: input.session?.sub ?? "system"
    });
    return { id, statement };
  }

  /** Whether the session may see, restore and purge this item: the same permission that deleted it. */
  private canTrash(row: Pick<TrashRow, "kind" | "type">): boolean {
    if(this.scope.trusted && !this.scope.session) return true;
    return can(this.state, this.scope.session, row.kind === "asset" ? { action: "delete", scope: "media" } : { action: "delete", type: row.type ?? undefined });
  }

  private toTrashItem(row: TrashRow, days: number): TrashItem {
    return {
      id: row.id,
      kind: row.kind,
      type: row.type,
      itemId: row.item_id,
      locale: row.locale,
      label: row.label,
      deletedAt: iso(row.deleted_at)!,
      deletedBy: row.deleted_by,
      expiresAt: iso(row.deleted_at + days * 86_400_000)!
    };
  }

  /** Newest first, only what this session may restore. Types no longer in the config are skipped. */
  async listTrash(): Promise<{ items: TrashItem[], days: number }> {
    if(!this.scope.trusted && !this.scope.session) throw new HttpError(401, "Sign in required");
    const rows = await this.orm.select().from(trash).orderBy(desc(trash.deleted_at)).limit(500);
    const known = (row: TrashRow) => row.kind === "asset" || (row.type !== null && row.type in this.config.schemas);
    const days = await this.trashDays();
    return { items: rows.filter(row => known(row) && this.canTrash(row)).map(row => this.toTrashItem(row, days)), days };
  }

  private async trashRow(id: string): Promise<TrashRow> {
    if(!this.scope.trusted && !this.scope.session) throw new HttpError(401, "Sign in required");
    const row: TrashRow | undefined = (await this.orm.select().from(trash).where(eq(trash.id, id)).limit(1))[0];
    if(!row || !this.canTrash(row)) throw new HttpError(404, "Not in the trash");
    return row;
  }

  /** What the Trash page previews: each deleted language's draft, or the file's details. */
  async trashDetail(id: string): Promise<TrashDetail> {
    const row = await this.trashRow(id);
    const item = this.toTrashItem(row, await this.trashDays());
    if(row.kind === "asset") {
      const asset = this.toAsset(JSON.parse(row.payload) as AssetRow);
      // Its public URL 404s while trashed; the editor fetches the bytes from here instead.
      return { ...item, asset: { ...asset, url: `${this.scope.origin}${this.state.prefix}/api/trash/${row.id}/file` } };
    }
    const docs = JSON.parse(row.payload) as TrashedDocument[];
    return {
      ...item,
      documents: docs.map(d => ({
        locale: d.locale,
        status: documentStatus({ published: d.published, pending: d.draft !== undefined ? d.draft !== d.published : Boolean(d.branches?.length) }),
        data: JSON.parse(trashedCopy(d) ?? "{}") as DocumentData,
        updatedAt: iso(d.updated_at)!
      }))
    };
  }

  /** A trashed file's bytes, for signed-in editors who may restore it. */
  async trashFile(id: string): Promise<Response> {
    const row = await this.trashRow(id);
    if(row.kind !== "asset") throw new HttpError(404, "Not a file");
    const asset = JSON.parse(row.payload) as AssetRow;
    const object = await this.storage.get(asset.key);
    if(!object) throw new HttpError(404, "The file's content is gone");
    const headers = new Headers({
      "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff"
    });
    if(headers.get("content-type") === "image/svg+xml") headers.set("content-security-policy", "script-src 'none'");
    return new Response(object.body, { headers });
  }

  /** Puts the item back exactly as it was deleted, published state included. */
  async restoreTrash(id: string): Promise<TrashItem & { restored: true }> {
    const row = await this.trashRow(id);
    if(row.kind === "asset") {
      const asset = JSON.parse(row.payload) as AssetRow;
      if(await this.assetRow(asset.id)) throw new HttpError(409, "That file already exists");
      await this.batch([
        this.orm.insert(assets).values(asset),
        this.orm.delete(trash).where(eq(trash.id, id))
      ]);
      await this.touchFolder(asset.folder);
      return { ...this.toTrashItem(row, await this.trashDays()), restored: true };
    }
    const type = row.type!;
    getSchema(this.config, type);
    const docs = JSON.parse(row.payload) as TrashedDocument[];
    if(row.locale && !(await this.orm.select({ id: documents.id }).from(documents).where(eq(documents.id, row.item_id)).limit(1))[0]) {
      throw new HttpError(409, "Restore the document itself first; this is only one of its translations");
    }
    const taken = await this.orm.select({ locale: documents.locale }).from(documents).where(eq(documents.id, row.item_id));
    if(taken.some(t => docs.some(d => d.locale === t.locale))) throw new HttpError(409, "A document with this ID and language exists again");
    // Files it used that were deleted since come back with it, so its references still resolve.
    const files = await this.orm.select().from(trash).where(eq(trash.kind, "asset"));
    const used = files.filter(file => docs.some(d => JSON.stringify(d).includes(`\\"${file.item_id}\\"`)));
    // Back where it was in an ordered collection, unless another document took that place meanwhile; else last.
    const position = await this.restoredPosition(type, row.item_id, docs.find(d => d.position)?.position ?? null);
    // Its live copies come back live, so an `exclusive` item another document published meanwhile stops it.
    const schema = getSchema(this.config, type);
    const guards = docs.flatMap(d => (d.published ? this.exclusiveGuards(schema, d.id, d.locale) : []));
    await this.batch([
      ...docs.map(d => this.orm.insert(documents).values({
        id: d.id,
        type: d.type,
        locale: d.locale,
        published: d.published,
        published_ver: d.published_ver,
        schema_hash: d.schema_hash,
        created_at: d.created_at,
        updated_at: d.updated_at,
        published_at: d.published_at,
        updated_by: d.updated_by,
        position
      })),
      ...docs.flatMap(d => trashedBranches(d).map(b => this.orm.insert(branches).values(b).onConflictDoNothing())),
      ...docs.flatMap(d => [
        ...this.linkCopy(type, { id: d.id, locale: d.locale, owner: null }, d.published),
        ...trashedBranches(d).flatMap(b => this.linkCopy(type, { id: d.id, locale: d.locale, owner: b.owner }, b.data, { guarded: true }))
      ]),
      ...guards,
      this.orm.delete(trash).where(eq(trash.id, id))
    ]).catch(async (error: unknown) => {
      if(!guards.length) throw error;
      for(const d of docs) {
        if(!d.published) continue;
        const taken = await this.checkExclusive(schema, type, d.id, d.locale, parseCopy(schema, d.published));
        if(taken.length) {
          const owner = /“.*”/.exec(taken[0]!.message)?.[0] ?? "another document";
          throw new HttpError(409, `It can't come back live: an item of its list is already in ${owner}, and can only be in one. Remove it there first, then restore`, { issues: taken });
        }
      }
      throw error;
    });
    // The page is back: a redirect made when it was trashed would hide it.
    if(!row.locale) await this.state.redirects.removeAutomatic(row.item_id, { source: "trash" }).catch(() => {});
    // Coming back is arriving at its addresses again, so rules made there meanwhile are paused.
    if(this.isPages(type)) {
      for(const d of docs) {
        const url = d.published ? this.documentUrl(type, parseCopy(schema, d.published), row.item_id, d.locale) : null;
        if(url) await this.pauseRedirectAt(row.item_id, url).catch(() => {});
      }
    }
    for(const file of used) {
      if(this.canTrash(file)) await this.restoreTrash(file.id).catch(() => {});
    }
    for(const d of docs) this.afterWrite({ type, id: row.item_id, locale: d.locale, action: "restore", valid: false, doc: null });
    return { ...this.toTrashItem(row, await this.trashDays()), restored: true };
  }

  /** Deletes for good: the row, the document's history or the file's bytes. */
  async purgeTrash(id: string): Promise<{ purged: true }> {
    const row = await this.trashRow(id);
    this.noteLabel(row.label);
    await this.purge(row);
    return { purged: true };
  }

  /** Purges everything this session may see, or (from cron) everything past its retention. */
  async emptyTrash(options: { olderThan?: number } = {}): Promise<{ purged: number }> {
    const rows = options.olderThan === undefined
      ? await this.orm.select().from(trash)
      : await this.orm.select().from(trash).where(sql`${trash.deleted_at} < ${options.olderThan}`).limit(200);
    let purged = 0;
    for(const row of rows) {
      if(!this.canTrash(row)) continue;
      await this.purge(row);
      purged++;
    }
    return { purged };
  }

  /** Called from the `scheduled` handler. */
  async purgeExpiredTrash(now = Date.now()): Promise<number> {
    const days = await this.trashDays();
    const { purged } = await this.emptyTrash({ olderThan: now - days * 86_400_000 });
    if(purged) await this.recordActivity({ action: "trash.purgeExpired", ok: true, targetType: "trash", summary: { purged, days } }, { via: "cron", system: "cron" });
    return purged;
  }

  /**
   * The activity log, newest first. People with `viewActivity` (and owners) see everyone's; everyone else
   * only their own, so `actor` defaults to them and naming someone else is refused.
   */
  async listActivity(filter: ActivityFilter) {
    const session = this.scope.session;
    if(!session) throw new HttpError(401, "Sign in required");
    if(!can(this.state, session, { action: "read", scope: "activity" })) {
      if(filter.actor && filter.actor !== session.sub) throw new HttpError(403, "Not allowed to see other people's activity");
      filter = { ...filter, actor: session.sub };
    }
    return listActivity(this.db, filter);
  }

  /** How long activity is kept, as set on the Activity page. */
  async activityRetention(): Promise<{ days: number }> {
    if(!this.scope.trusted && !this.scope.session) throw new HttpError(401, "Sign in required");
    return { days: (await this.storedSite()).activityDays ?? DEFAULT_ACTIVITY_DAYS };
  }

  async setActivityRetention(days: number): Promise<{ days: number }> {
    if(!this.scope.trusted || this.scope.session) require(this.state, this.scope.session, { action: "write", scope: "activityRetention" });
    const next = await this.storedSite();
    if(days === DEFAULT_ACTIVITY_DAYS) delete next.activityDays;
    else next.activityDays = days;
    await this.putMeta(SITE_KEY, JSON.stringify(next));
    this.note({ days });
    return { days };
  }

  /** Deletes activity entries older than the retention (90 days by default). Called from the `scheduled` handler. */
  async pruneActivity(now = Date.now()): Promise<void> {
    await pruneActivity(this.db, (await this.storedSite()).activityDays ?? DEFAULT_ACTIVITY_DAYS, now);
  }

  private async purge(row: TrashRow) {
    if(row.kind === "asset") {
      const asset = JSON.parse(row.payload) as AssetRow;
      // Restored and deleted again leaves two trash rows for one object; only the last one out deletes it.
      const live = await this.assetRow(asset.id)
        ?? (await this.orm.select({ id: trash.id }).from(trash).where(and(eq(trash.item_id, asset.id), ne(trash.id, row.id))).limit(1))[0];
      if(!live && this.state.storage) await this.state.storage.delete(asset.key);
      await this.orm.delete(trash).where(eq(trash.id, row.id));
      return;
    }
    const docs = JSON.parse(row.payload) as DocumentRow[];
    const statements: Array<BatchItem<"sqlite">> = [this.orm.delete(trash).where(eq(trash.id, row.id))];
    for(const { locale } of docs) {
      // History goes only when nothing else still needs it: no live row and no other trash entry for that language.
      statements.push(this.orm.delete(versions).where(and(
        eq(versions.id, row.item_id),
        eq(versions.locale, locale),
        notExists(this.orm.select({ one: sql`1` }).from(documents).where(and(eq(documents.id, row.item_id), eq(documents.locale, locale)))),
        notExists(this.orm.select({ one: sql`1` }).from(trash).where(and(
          eq(trash.item_id, row.item_id),
          ne(trash.id, row.id),
          like(trash.payload, `%"locale":"${locale}"%`)
        )))
      )));
    }
    await this.batch(statements);
  }

  // --- Site settings ------------------------------------------------------------

  private async storedSite(): Promise<StoredSite> {
    const raw = await getMeta(this.db, SITE_KEY);
    if(!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed as StoredSite : {};
  }

  private async detectedSite(): Promise<DetectedSite | null> {
    const raw = await getMeta(this.db, DETECTED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return isRecord(parsed) ? parsed as unknown as DetectedSite : null;
  }

  /**
   * Looks at the site from a request's origin: its host and favicon. The first look waits; later
   * ones refresh in the background once a day. In-process callers (no origin) only read what's stored,
   * which also keeps the site's own pages from triggering a look while they render.
   */
  private async detect(): Promise<DetectedSite | null> {
    const stored = await this.detectedSite();
    const { origin } = this.scope;
    const { siteFetch } = this.state;
    if(!origin || !siteFetch) return stored;
    const host = new URL(origin).hostname;
    if(stored && stored.host === host && Date.now() - stored.checked < (stored.favicon ? DETECT_EVERY : DETECT_NONE_EVERY)) return stored;
    let pending = detecting.get(this.db);
    if(!pending) {
      pending = detectFavicon(origin, siteFetch).then(async favicon => {
        const inline = favicon?.startsWith("/") ? await inlineIcon(origin, favicon, siteFetch) : null;
        const next: DetectedSite = { host, favicon, ...inline && { inline }, checked: Date.now() };
        await this.putMeta(DETECTED_KEY, JSON.stringify(next));
        return next;
      }).catch(() => stored).finally(() => detecting.delete(this.db));
      detecting.set(this.db, pending);
    }
    if(!stored) return pending;
    this.scope.ctx?.waitUntil(pending);
    return stored;
  }

  /** The detected favicon as a `data:` URI, when it could be read; what a panel on another origin shows. */
  async faviconData(): Promise<string | null> {
    return (await this.detect())?.inline ?? null;
  }

  /** Public: the panel shows sites by these before anyone signs in. */
  async site(): Promise<SiteSettings> {
    const [stored, detected, backups] = await Promise.all([this.storedSite(), this.detect(), backupAccess(this.db)]);
    const row = stored.icon ? await this.assetRow(stored.icon) : null;
    const favicon = detected?.favicon ?? null;
    return {
      id: this.state.siteId,
      name: stored.name ?? detected?.host ?? (this.scope.origin ? new URL(this.scope.origin).hostname : "Untitled site"),
      accent: stored.accent ?? null,
      icon: row ? { id: row.id, url: this.assetUrl(row) } : null,
      favicon: favicon?.startsWith("/") ? `${this.scope.origin}${favicon}` : favicon,
      stripMetadata: stored.stripMetadata ?? true,
      backups
    };
  }

  /**
   * Lets the site's hub take snapshots and restore them as itself, or stops it. Kept apart from the `site`
   * settings so restoring a snapshot can't turn it on or off.
   */
  async setBackupAccess(enabled: boolean): Promise<{ enabled: boolean }> {
    if(!this.scope.trusted || this.scope.session) require(this.state, this.scope.session, { action: "write", scope: "scheduledBackups" });
    if(enabled) await this.putMeta(BACKUP_ACCESS_KEY, "1");
    else await this.orm.delete(meta).where(eq(meta.key, BACKUP_ACCESS_KEY));
    this.note({ enabled });
    return { enabled };
  }

  async updateSite(patch: SiteSettingsPatch): Promise<SiteSettings> {
    if(!this.scope.trusted || this.scope.session) require(this.state, this.scope.session, { action: "write", scope: "site" });
    const next = await this.storedSite();
    if(patch.name !== undefined) {
      const name = patch.name.trim();
      if(!name || name.length > 80) throw new HttpError(400, "The name needs 1-80 characters");
      next.name = name;
    }
    if(patch.accent !== undefined) {
      if(patch.accent === null) delete next.accent;
      else if(HEX.test(patch.accent)) next.accent = patch.accent.toLowerCase();
      else throw new HttpError(400, "accent must be a #rrggbb color");
    }
    if(patch.icon !== undefined) {
      if(patch.icon === null) {
        delete next.icon;
      } else {
        const row = await this.assetRow(patch.icon);
        if(!row) throw new HttpError(400, "Icon asset not found");
        if(!row.mime.startsWith("image/")) throw new HttpError(400, "The icon has to be an image");
        next.icon = row.id;
      }
    }
    if(patch.stripMetadata !== undefined) {
      if(patch.stripMetadata) delete next.stripMetadata;
      else next.stripMetadata = false;
    }
    await this.putMeta(SITE_KEY, JSON.stringify(next));
    return this.site();
  }

  async serveAsset(file: string, request: Request): Promise<Response> {
    const id = file.replace(/\.[a-z0-9]+$/i, "");
    // Trashed files keep their bytes in R2 but aren't served.
    const row = await this.assetRow(id);
    if(!row) return new Response("Not found", { status: 404 });
    if(this.state.imageHealth) {
      const transformed = await serveTransformed({
        request,
        storage: this.storage,
        key: `assets/${id}`,
        mime: row.mime,
        meta: JSON.parse(row.meta) as AssetMeta,
        images: this.state.images,
        health: this.state.imageHealth,
        ctx: this.scope.ctx
      });
      if(transformed) return transformed;
    }
    const object = await this.storage.get(`assets/${id}`);
    if(!object) return new Response("Not found", { status: 404 });
    const headers = new Headers({
      "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
      etag: object.httpEtag,
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff"
    });
    if(headers.get("content-type") === "image/svg+xml") headers.set("content-security-policy", "script-src 'none'");
    if(request.headers.get("if-none-match") === object.httpEtag) return new Response(null, { status: 304, headers });
    return new Response(object.body, { headers });
  }

  // --- Redirects ---------------------------------------------------------------------

  private requireRedirects(action: "read" | "write"): Session | null {
    if(this.scope.trusted && !this.scope.session) return null;
    return require(this.state, this.scope.session, { action, scope: "redirects" });
  }

  /**
   * Where the site's pages live in one language, for suggesting and checking page paths: each page's
   * live path and the paths anyone's unpublished changes would move it to (as `checkUnique` counts them),
   * the addresses other collections' pages use, and the paths exact redirects start at.
   */
  async pagePaths(localeInput?: string): Promise<PagePaths> {
    const type = pagesType(this.config);
    if(!type) return { pages: [], owned: [], redirects: [], patterns: [] };
    require(this.state, this.scope.session, { action: "read", type });
    const locale = this.locale(localeInput);
    const title = titleField(this.config, type);
    // One entry per page and path; where it lives now wins over a draft that keeps it there.
    const pages = new Map<string, PagePath>();
    function add(id: string, raw: string | null, live: boolean) {
      let doc: Record<string, unknown> | null = null;
      try {
        doc = raw ? JSON.parse(raw) : null;
      } catch {}
      const path = doc?.path;
      if(typeof path !== "string" || !path.startsWith("/")) return;
      const key = `${id} ${path}`;
      if(pages.get(key)?.live) return;
      const name = title && typeof doc![title] === "string" && doc![title] ? doc![title] as string : null;
      pages.set(key, { id, path, title: name, live });
    }
    const rows = await this.orm.select({ id: documents.id, published: documents.published }).from(documents)
      .where(and(eq(documents.type, type), eq(documents.locale, locale))).limit(5000);
    for(const row of rows) add(row.id, row.published, true);
    const drafts = await this.orm.select({ id: branches.id, data: branches.data }).from(branches)
      .innerJoin(documents, and(eq(documents.id, branches.id), eq(documents.locale, branches.locale)))
      .where(and(eq(documents.type, type), eq(branches.locale, locale))).limit(5000);
    for(const draft of drafts) add(draft.id, draft.data, false);
    const owned = this.ownedPaths(type);
    const rules = (await this.state.redirects.all()).filter(rule => !rule.paused_by);
    const redirects = rules.filter(rule => !isDynamic(rule.from)).map(rule => rule.from);
    // Rules that also ask for query parameters only catch some visits, so they don't hide a page.
    const patterns = rules.filter(rule => isDynamic(rule.from) && !rule.from.includes("?")).map(rule => ({ from: rule.from, to: rule.to }));
    return { pages: [...pages.values()], owned, redirects, patterns };
  }

  /** The addresses other collections' `url` or `preview` templates claim, which the pages collection's pages can't take. */
  private ownedPaths(pages: string): OwnedPath[] {
    const owned: OwnedPath[] = [];
    for(const [other, settings] of Object.entries(this.config.collections ?? {})) {
      if(other === pages) continue;
      const template = typeof settings?.url === "string" ? settings.url : settings?.preview?.startsWith("/") ? settings.preview : null;
      const claim = template ? ownedByTemplate(template) : null;
      if(claim) owned.push({ ...claim, type: other });
    }
    return owned;
  }

  /** A page can't live at an address another collection's pages use. */
  private checkPagePath(type: string, doc: DocumentData): Issue[] {
    if(!this.isPages(type) || typeof doc.path !== "string") return [];
    const owner = ownerOf(doc.path, this.ownedPaths(type));
    if(!owner) return [];
    return [{ path: ["path"], message: owner.exact ? `${owner.prefix} is taken by ${owner.type} documents` : `Addresses under ${owner.prefix} are taken by ${owner.type} documents` }];
  }

  // --- Links -----------------------------------------------------------------

  /**
   * The document at an address on the site, as a link field's value: `/services/packing#pricing` →
   * `{ to: { type: "service", id }, anchor: "pricing" }`. Takes a path, or a full URL on this site. Live
   * documents, or with `drafts` the reader's working copies. Null when no document lives there.
   */
  async linkFor(input: string, options: { locale?: string, drafts?: boolean } = {}): Promise<{ to: LinkTarget, anchor?: string } | null> {
    const address = await this.sitePath(input);
    if(!address) return null;
    const locale = this.locale(options.locale);
    for(const type of linkableTypes(this.config)) {
      const readable = this.scope.trusted || can(this.state, this.scope.session, { action: "read", type });
      const id = await this.documentAt(type, address.path, locale, Boolean(options.drafts) && readable);
      if(id) return documentLink(type, id, address.anchor);
    }
    return null;
  }

  /** A path (and anchor) on this site from what someone pasted: a path, or a URL on the site's own host. */
  private async sitePath(input: string): Promise<{ path: string, anchor?: string } | null> {
    let text = input.trim();
    if(/^https?:\/\//i.test(text)) {
      let url: URL;
      try {
        url = new URL(text);
      } catch {
        return null;
      }
      const hosts = [this.scope.origin ? new URL(this.scope.origin).host : null, (await this.detectedSite())?.host ?? null];
      if(!hosts.includes(url.host) && !hosts.includes(url.hostname)) return null;
      text = `${url.pathname}${url.search}${url.hash}`;
    }
    if(!text.startsWith("/") || text.startsWith("//")) return null;
    const hash = text.indexOf("#");
    const path = hash < 0 ? text : text.slice(0, hash);
    // A query string asks for something the document's page alone isn't.
    if(path.includes("?")) return null;
    const anchor = hash < 0 ? undefined : normalizeAnchor(decodeURIComponent(text.slice(hash + 1)));
    return { path: normalizePath(path), ...(anchor ? { anchor } : {}) };
  }

  /** The ID of the document of `type` that lives at `path`, if any. */
  private async documentAt(type: string, path: string, locale: string, drafts: boolean): Promise<string | null> {
    const settings = this.config.collections?.[type];
    const template = typeof settings?.url === "string" ? settings.url : typeof settings?.url === "function" ? null
      : settings?.preview?.startsWith("/") ? settings.preview : null;
    let where: Condition | undefined;
    if(template) {
      const match = matchTemplate(template, path);
      if(!match) return null;
      const conditions: Condition[] = [];
      for(const [key, value] of match) {
        if(key === "locale") {
          if(value !== locale) return null;
        } else if(key === "id") {
          conditions.push({ op: "eq", path: ["id"], value });
        } else {
          // Numbers fill templates too: `/items/{number}`.
          const number = /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : null;
          conditions.push(number === null ? { op: "eq", path: [key], value } : { op: "in", path: [key], values: [value, number] });
        }
      }
      where = { op: "and", conditions };
    } else if(this.isPages(type) && !settings?.url) {
      where = { op: "eq", path: ["path"], value: path };
    }
    // Without a template to read (a `url` function), every document is a candidate.
    const source = this.source(type, locale, drafts);
    const sql = new SqlBuilder(drafts ? "c.draft" : "c.published");
    const condition = sql.where(where);
    const rows = await all<{ id: string, data: string | null }>(this.db,
      `SELECT c.id, ${drafts ? "c.draft" : "c.published"} AS data FROM ${source.sql} c WHERE ${condition} LIMIT ${where ? 20 : 5000}`,
      [...source.params, ...sql.params]);
    const schema = getSchema(this.config, type);
    // Addresses are compared decoded: `/posts/café` as typed is `/posts/caf%C3%A9` as worked out.
    const wanted = decodePath(path);
    for(const row of rows) {
      if(!row.data) continue;
      const url = this.documentUrl(type, parseCopy(schema, row.data), row.id, locale);
      if(url !== null && decodePath(url) === wanted) return row.id;
    }
    return null;
  }

  /** Documents a link picker can offer, by title, for the types given or every type whose documents have an address. */
  async searchLinks(input: { query?: string, types?: string[], locale?: string, limit?: number }): Promise<{ results: LinkDocument[] }> {
    if(!this.scope.trusted && !this.scope.session) throw new HttpError(401, "Sign in required");
    const locale = this.locale(input.locale);
    const types = (input.types?.length ? input.types.filter(type => type in this.config.schemas && type !== VARIABLES_TYPE) : linkableTypes(this.config))
      .filter(type => this.scope.trusted || can(this.state, this.scope.session, { action: "read", type }));
    if(!types.length) return { results: [] };
    const limit = Math.min(Math.max(input.limit ?? 30, 1), 50);
    let found: Array<{ id: string, type: string }>;
    if(searchWords(input.query ?? "").length) {
      found = await all<{ id: string, type: string }>(this.db,
        `SELECT id, type FROM vibe_search WHERE vibe_search MATCH ? AND locale IN (?, ?) AND type IN (${types.map(() => "?").join(", ")})
          ORDER BY bm25(vibe_search, 0, 0, 0, 10, 1) LIMIT ?`,
        [ftsQuery(input.query!), locale, this.defaultLocale, ...types, limit * 2]);
    } else {
      // Nothing typed yet: the most recently edited of each type.
      const each = Math.max(Math.floor(limit / types.length), 3);
      found = (await Promise.all(types.map(type => all<{ id: string, type: string }>(this.db,
        "SELECT id, type FROM vibe_documents WHERE type = ? AND locale IN (?, ?) ORDER BY updated_at DESC LIMIT ?",
        [type, locale, this.defaultLocale, each * 2])))).flat();
    }
    const unique = [...new Map(found.map(row => [targetKey(row), row])).values()];
    const described = await this.describeLinks(unique, locale);
    const order = new Map(types.map((type, i) => [type, i]));
    const results = described.filter((doc): doc is LinkDocument => doc !== null)
      // Grouped by collection, in the order given; best matches first within each.
      .map((doc, i) => ({ doc, i }))
      .sort((a, b) => (order.get(a.doc.type)! - order.get(b.doc.type)!) || a.i - b.i)
      .map(({ doc }) => doc);
    const perType = new Map<string, number>();
    return {
      results: results.filter(doc => {
        const n = perType.get(doc.type) ?? 0;
        perType.set(doc.type, n + 1);
        return input.query?.trim() ? true : n < Math.max(Math.floor(limit / types.length), 3);
      }).slice(0, limit)
    };
  }

  /**
   * What a link picker shows for each document: title, address, status, and with `sections` the sections a
   * link can jump to (from your working copy). Null for one that doesn't exist or can't be read.
   */
  async describeLinks(targets: readonly LinkTarget[], localeInput?: string, options: { sections?: boolean } = {}): Promise<Array<LinkDocument | null>> {
    const locale = this.locale(localeInput);
    const ids = [...new Set(targets.map(t => t.id))];
    const rows: WorkingRow[] = [];
    for(const chunk of chunks(ids, MAX_PARAMS - 3)) {
      rows.push(...await all<WorkingRow>(this.db,
        `SELECT ${workingColumns()} FROM vibe_documents d WHERE d.id IN (${chunk.map(() => "?").join(", ")}) AND d.locale IN (?, ?)`,
        [this.owner, ...chunk, locale, this.defaultLocale]));
    }
    return targets.map(target => {
      if(!(target.type in this.config.schemas)) return null;
      if(!this.scope.trusted && !can(this.state, this.scope.session, { action: "read", type: target.type })) return null;
      const copies = rows.filter(row => row.id === target.id && row.type === target.type);
      const row = copies.find(r => r.locale === locale) ?? copies.find(r => r.locale === this.defaultLocale);
      if(!row) return null;
      const schema = getSchema(this.config, target.type);
      const live = parseCopy(schema, row.published);
      const draft = parseCopy(schema, row.draft);
      return {
        type: target.type,
        id: target.id,
        title: this.titleOf(target.type, draft ?? live),
        url: this.hasUrl(target.type) ? this.documentUrl(target.type, live ?? draft, target.id, locale) : null,
        status: documentStatus(row),
        ...(options.sections ? { sections: linkSections(schema, draft ?? live, live) } : {})
      };
    });
  }

  /**
   * Links from other documents to this one, in their live copies and anyone's unpublished changes: what
   * breaks when it's deleted, and with `anchor`, when the section it names is renamed or removed. Only links
   * read in this language: from documents in `locale`, and from default-language documents that have no
   * translation into it (which is what visitors to `locale` see). `anchored` lists only links to a section;
   * `limit` (500 by default, at most 1000) caps the list, and `more` says whether it did.
   */
  async incomingLinks(input: { type: string, id: string, locale?: string, anchored?: boolean, limit?: number }): Promise<{ links: IncomingLink[], more: boolean }> {
    require(this.state, this.scope.session, { action: "read", type: input.type });
    const locale = this.locale(input.locale);
    const limit = Math.min(Math.max(input.limit ?? 500, 1), 1000);
    const hits = await this.incomingHits({ type: input.type, id: input.id }, locale, { anchored: input.anchored, limit: limit + 1 });
    return { links: await this.describeHits(hits.slice(0, limit), locale), more: hits.length > limit };
  }

  /**
   * The links (link fields and rich text links) to `target` read in `locale`, once per document, field and
   * section, with the copy that has it (live when the live copy does). From the link index, or while it's
   * being built, from reading every document that mentions the ID.
   */
  private async incomingHits(target: LinkTarget, locale: string, options: { anchored?: boolean, anchors?: string[], limit: number }): Promise<IncomingHit[]> {
    // Default-language documents count where they have no translation: that's the copy visitors here read. And
    // the default-language copy of the target is what a link in any language reads where it has no translation there.
    const fallback = locale === this.defaultLocale;
    function inLocale(id: string, column: string) {
      return `(${column} = ? OR (${column} = ? AND NOT EXISTS (SELECT 1 FROM vibe_documents x WHERE x.id = ${id} AND x.locale = ?))
        OR (? AND NOT EXISTS (SELECT 1 FROM vibe_documents t WHERE t.id = ? AND t.locale = ${column})))`;
    }
    const localeParams = [locale, this.defaultLocale, locale, fallback ? 1 : 0, target.id];
    if(await this.linkIndex.ready(this.scope.ctx)) {
      const anchors = options.anchors ? ` AND l.anchor IN (${options.anchors.map(() => "?").join(", ") || "NULL"})` : options.anchored ? " AND l.anchor IS NOT NULL" : "";
      return all<IncomingHit>(this.db,
        `SELECT l.from_id AS id, l.from_type AS type, l.from_locale AS locale, max(l.copy) AS copy, l.path, l.anchor FROM vibe_links l
          WHERE l.to_id = ? AND l.to_type = ? AND l.kind IN ('link', 'richtext') AND l.from_id != ?
            AND ${inLocale("l.from_id", "l.from_locale")}${anchors}
          GROUP BY l.from_id, l.from_type, l.from_locale, l.path, l.anchor
          ORDER BY l.from_type, l.from_id, l.path, l.anchor LIMIT ?`,
        [target.id, target.type, target.id, ...localeParams, ...options.anchors ?? [], options.limit]);
    }
    // The index is being built: read the documents that mention the ID, as before it existed.
    const needle = `"${target.id}"`;
    const rows = await all<{ id: string, type: string, locale: string, published: string | null }>(this.db,
      `SELECT d.id, d.type, d.locale, d.published FROM vibe_documents d WHERE d.id != ? AND ${inLocale("d.id", "d.locale")}
        AND (instr(d.published, ?) > 0 OR EXISTS (SELECT 1 FROM vibe_branches b WHERE b.id = d.id AND b.locale = d.locale AND instr(b.data, ?) > 0))`,
      [target.id, ...localeParams, needle, needle]);
    const copies = rows.map(row => ({ ...row, copy: LIVE_COPY, json: row.published }));
    for(const chunk of chunks(rows, Math.floor(MAX_PARAMS / 2))) {
      const branchRows = await all<{ id: string, locale: string, owner: string, data: string }>(this.db,
        `SELECT id, locale, owner, data FROM vibe_branches WHERE ${chunk.map(() => "(id = ? AND locale = ?)").join(" OR ")}`,
        chunk.flatMap(row => [row.id, row.locale]));
      for(const branch of branchRows) {
        const row = chunk.find(r => r.id === branch.id && r.locale === branch.locale)!;
        copies.push({ ...row, copy: branchCopy(branch.owner), json: branch.data });
      }
    }
    const found = new Map<string, IncomingHit>();
    for(const copy of copies) {
      for(const link of linksIn(this.config, copy.type, copy.json)) {
        if((link.kind !== "link" && link.kind !== "richtext") || link.to_id !== target.id || link.to_type !== target.type) continue;
        if(options.anchors ? !link.anchor || !options.anchors.includes(link.anchor) : options.anchored && !link.anchor) continue;
        const key = JSON.stringify([copy.type, copy.id, copy.locale, link.path, link.anchor]);
        const known = found.get(key);
        if(!known || copy.copy > known.copy) found.set(key, { id: copy.id, type: copy.type, locale: copy.locale, copy: copy.copy, path: link.path, anchor: link.anchor });
      }
    }
    function order(hit: IncomingHit) {
      return JSON.stringify([hit.type, hit.id, hit.path, hit.anchor ?? ""]);
    }
    return [...found.values()].sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0)).slice(0, options.limit);
  }

  /** Hits as `incomingLinks` lists them: the document each is in, as the link picker shows it, and the field's label. */
  private async describeHits(hits: IncomingHit[], locale: string): Promise<IncomingLink[]> {
    const list = await this.labelHits(hits);
    // Each document as visitors to `locale` read it; one only in another language (linking to this page's
    // default-language copy), in its own.
    const readIn = (link: { locale: string }) => (link.locale === this.defaultLocale ? locale : link.locale);
    const described = new Map<string, LinkDocument>();
    for(const language of new Set(list.map(readIn))) {
      const sources = [...new Map(list.filter(link => readIn(link) === language).map(link => [targetKey(link), { type: link.type, id: link.id }])).values()];
      for(const doc of await this.describeLinks(sources, language)) {
        if(doc) described.set(`${language}\u0000${targetKey(doc)}`, doc);
      }
    }
    return list.flatMap(link => {
      const from = described.get(`${readIn(link)}\u0000${targetKey(link)}`);
      return from ? [{ from, path: link.path, field: link.field, ...(link.anchor ? { anchor: link.anchor } : {}), live: link.live }] : [];
    });
  }

  /** Each hit with its field's label, read from the copy that has it. */
  private async labelHits(hits: IncomingHit[]): Promise<Array<{ type: string, id: string, locale: string, path: Array<string | number>, field: string, anchor?: string, live: boolean }>> {
    const pairs = [...new Map(hits.map(hit => [`${hit.id}\u0000${hit.locale}`, hit])).values()];
    const copies = new Map<string, string | null>();
    for(const chunk of chunks(pairs, Math.floor(MAX_PARAMS / 2))) {
      const where = chunk.map(() => "(id = ? AND locale = ?)").join(" OR ");
      const params = chunk.flatMap(hit => [hit.id, hit.locale]);
      const rows = await all<{ id: string, locale: string, copy: string, data: string | null }>(this.db,
        `SELECT id, locale, '${LIVE_COPY}' AS copy, published AS data FROM vibe_documents WHERE ${where}
          UNION ALL SELECT id, locale, 'branch:' || owner, data FROM vibe_branches WHERE ${where}`,
        [...params, ...params]);
      for(const row of rows) copies.set(`${row.id}\u0000${row.locale}\u0000${row.copy}`, row.data);
    }
    const parsed = new Map<string, DocumentData | null>();
    return hits.map(hit => {
      const path = JSON.parse(hit.path) as Array<string | number>;
      const key = `${hit.id}\u0000${hit.locale}\u0000${hit.copy}`;
      let field = path.join(".");
      if(hit.type in this.config.schemas) {
        const schema = getSchema(this.config, hit.type);
        if(!parsed.has(key)) parsed.set(key, parseCopy(schema, copies.get(key) ?? null));
        const data = parsed.get(key);
        if(data) field = labelAt(schema, data, path);
      }
      return { type: hit.type, id: hit.id, locale: hit.locale, path, field, ...(hit.anchor ? { anchor: hit.anchor } : {}), live: hit.copy === LIVE_COPY };
    });
  }

  /**
   * Links that point at sections a new live copy no longer has, as warnings for whoever publishes it. Only
   * sections the old live copy had count: links already pointing nowhere were broken before.
   */
  private async brokenSectionLinks(type: string, id: string, locale: string, schema: ObjectSchema, live: DocumentData | null, next: DocumentData): Promise<string[]> {
    if(!live || !hasSections(schema)) return [];
    const remaining = sectionIds(schema, next);
    const gone = [...sectionIds(schema, live)].filter(section => !remaining.has(section));
    if(!gone.length) return [];
    const broken = await this.describeHits(await this.incomingHits({ type, id }, locale, { anchors: gone, limit: 1000 }), locale);
    const byAnchor = new Map<string, IncomingLink[]>();
    for(const link of broken) byAnchor.set(link.anchor!, [...byAnchor.get(link.anchor!) ?? [], link]);
    return [...byAnchor].map(([anchor, list]) => {
      const names = [...new Set(list.map(link => `${link.from.title} (${link.field})`))];
      const shown = names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "");
      return `This page no longer has a section #${anchor}, so ${list.length === 1 ? "a link to it goes" : `${list.length} links to it go`} to the top of the page instead: ${shown}. Give a section the ID ${anchor} again, or change ${list.length === 1 ? "the link" : "the links"}.`;
    });
  }

  /** The document at an address on this site, for the link picker: the link to store, and the document as it shows it. */
  async matchLink(input: { url: string, locale?: string }): Promise<{ link: { to: LinkTarget, anchor?: string } | null, document: LinkDocument | null }> {
    if(!this.scope.trusted && !this.scope.session) throw new HttpError(401, "Sign in required");
    const link = await this.linkFor(input.url, { locale: input.locale, drafts: true });
    if(!link) return { link: null, document: null };
    const [document] = await this.describeLinks([link.to], input.locale);
    return { link, document: document ?? null };
  }

  /** Whether documents of a type have a page whose address the CMS can work out. */
  hasUrl(type: string): boolean {
    const settings = this.config.collections?.[type];
    return Boolean(settings?.url || settings?.preview?.startsWith("/") || this.isPages(type));
  }

  /** Whether a type is the site's pages collection, the one using `pageSchema()`, whose `path` is where each page lives. */
  private isPages(type: string): boolean {
    return type === pagesType(this.config);
  }

  /** Where a document of this type lives on the site, or null when it has no page. */
  documentUrl(type: string, doc: DocumentData | null, id: string, locale: string): string | null {
    try {
      return documentUrl(this.config.collections?.[type], this.isPages(type), doc, id, locale);
    } catch (error) {
      console.error(`vibe-cms: the url of a ${type} couldn't be worked out`, error);
      return null;
    }
  }

  async listRedirects(filter: RedirectFilter = {}) {
    this.requireRedirects("read");
    return { ...(await this.state.redirects.list(filter)), hasUrls: Object.keys(this.config.schemas).some(type => this.hasUrl(type)) };
  }

  /** Live pages a rule from `from` would hide, as readable warnings. */
  private async shadowedPages(from: string): Promise<string[]> {
    const warnings: string[] = [];
    for(const type of Object.keys(this.config.schemas)) {
      if(!this.hasUrl(type)) continue;
      const rows = await this.orm.select({ id: documents.id, locale: documents.locale, published: documents.published })
        .from(documents).where(and(eq(documents.type, type), isNotNull(documents.published))).limit(5000);
      for(const row of rows) {
        const doc = parseCopy(getSchema(this.config, type), row.published);
        const url = this.documentUrl(type, doc, row.id, row.locale);
        if(url && covers(from, url)) warnings.push(`${url} is a live page (${this.titleOf(type, doc)}); the redirect would hide it`);
        if(warnings.length >= 3) return warnings;
      }
    }
    return warnings;
  }

  async createRedirect(input: RuleInput & { locale?: string | null, deletedDocument?: { id: string, type: string } }, options: { source?: RedirectSource, documentId?: string | null, warn?: boolean } = {}) {
    const session = this.requireRedirects("write");
    // A redirect for a page that was just deleted is tied to it: restoring the page takes the redirect away.
    const deleted = input.deletedDocument;
    if(deleted) getSchema(this.config, deleted.type);
    const { row, repointed } = await this.state.redirects.save(input, {
      source: deleted ? "trash" : options.source ?? "manual",
      documentId: deleted?.id ?? options.documentId,
      documentType: deleted?.type,
      locale: input.locale,
      by: session?.sub ?? null
    });
    this.note({ label: `${row.from} → ${row.to}`, ...(repointed.length ? { repointed: repointed.length } : {}) });
    const warnings = options.warn === false ? [] : await this.shadowedPages(row.from);
    return { redirect: toRedirect(row), repointed: repointed.length, warnings };
  }

  async updateRedirect(id: string, patch: Partial<RuleInput> & { locale?: string | null }) {
    const session = this.requireRedirects("write");
    const current = await this.state.redirects.get(id);
    if(!current) throw new HttpError(404, "Redirect not found");
    const input: RuleInput = {
      from: patch.from ?? current.from,
      to: patch.to ?? current.to,
      status: patch.status ?? current.status,
      keepQuery: patch.keepQuery ?? current.keep_query === 1
    };
    const { row, repointed } = await this.state.redirects.save(input, {
      source: current.source,
      documentId: current.document_id,
      documentType: current.document_type,
      locale: patch.locale === undefined ? current.locale : patch.locale,
      by: session?.sub ?? null
    }, id);
    this.note({ id, label: `${row.from} → ${row.to}`, ...(repointed.length ? { repointed: repointed.length } : {}) });
    return { redirect: toRedirect(row), repointed: repointed.length, warnings: row.from === current.from ? [] : await this.shadowedPages(row.from) };
  }

  /** Turns a paused redirect back on: it sends visitors away again, ahead of the page published where it starts. */
  async resumeRedirect(id: string) {
    this.requireRedirects("write");
    const row = await this.state.redirects.get(id);
    if(!row) throw new HttpError(404, "Redirect not found");
    if(row.paused_by) await this.state.redirects.resume([id]);
    this.note({ id, label: `${row.from} → ${row.to}` });
    return { redirect: toRedirect({ ...row, paused_by: null }) };
  }

  async deleteRedirect(id: string) {
    this.requireRedirects("write");
    const row = await this.state.redirects.remove(id);
    this.note({ id, label: `${row.from} → ${row.to}` });
    return { deleted: true as const };
  }

  /** Adds many rules, e.g. from a CSV: each that can't be added is skipped with the reason. */
  async importRedirects(rows: Array<RuleInput & { locale?: string | null }>) {
    const session = this.requireRedirects("write");
    if(rows.length > 5000) throw new HttpError(400, "Import up to 5000 redirects at a time");
    const skipped: Array<{ row: number, from: string, reason: string }> = [];
    let created = 0;
    for(const [index, input] of rows.entries()) {
      try {
        await this.state.redirects.save(input, { source: "manual", locale: input.locale, by: session?.sub ?? null });
        created++;
      } catch (error) {
        if(!(error instanceof HttpError)) throw error;
        skipped.push({ row: index + 1, from: input.from, reason: error.message });
      }
    }
    this.note({ created, skipped: skipped.length });
    return { created, skipped };
  }

  /**
   * The redirect publishing would offer: where this document lived when last published and where its
   * working copy puts it now. Null when it has no URL or the URL isn't changing.
   */
  /** Where the live copy of a document lives on the site, or null when it isn't published or has no address. */
  async currentUrl(type: string, id: string, localeInput?: string): Promise<string | null> {
    const locale = this.locale(localeInput);
    require(this.state, this.scope.session, { action: "read", type });
    if(!this.hasUrl(type)) return null;
    const row = (await this.workingRows(id)).find(r => r.type === type && r.locale === locale);
    if(!row?.published) return null;
    return this.documentUrl(type, parseCopy(getSchema(this.config, type), row.published), id, locale);
  }

  async suggestRedirect(type: string, id: string, localeInput?: string): Promise<{ from: string, to: string, exists: boolean } | null> {
    const locale = this.locale(localeInput);
    require(this.state, this.scope.session, { action: "read", type });
    if(!this.hasUrl(type)) return null;
    const row = (await this.workingRows(id)).find(r => r.type === type && r.locale === locale);
    if(!row?.published || !row.draft) return null;
    const schema = getSchema(this.config, type);
    const from = this.documentUrl(type, parseCopy(schema, row.published), id, locale);
    const to = this.documentUrl(type, parseCopy(schema, row.draft), id, locale);
    if(!from || !to || from === to) return null;
    return { from, to, exists: Boolean(await this.state.redirects.byFrom(from)) };
  }

  /** After a publish: drops the redirect from where the page now lives, and adds one from where it was if asked. */
  /** When a scheduled publish has run: the redirect it was asked for, as `from → to`, if one was made. */
  private async redirectAfterSchedule(item: { type: string, id: string, locale: string, created_by: string, redirect: number }, wasLive: string | null, nowLive: string | null): Promise<string | undefined> {
    if(!nowLive) return undefined;
    try {
      const schema = getSchema(this.config, item.type);
      const result = await this.redirectAfterPublish(item.type, item.id, item.locale, parseCopy(schema, wasLive), parseCopy(schema, nowLive), item.redirect === 1, item.created_by);
      return result?.created ? `${result.from} → ${result.to}` : undefined;
    } catch (error) {
      // The publish happened; a redirect that couldn't be made shouldn't stop the rest of the queue.
      console.error(`vibe-cms: the redirect for a scheduled publish of ${item.id} couldn't be made`, error);
      return undefined;
    }
  }

  private async redirectAfterPublish(type: string, id: string, locale: string, before: DocumentData | null, after: DocumentData, want: boolean, by: string | null = this.scope.session?.sub ?? null) {
    if(!this.hasUrl(type)) return undefined;
    const from = this.documentUrl(type, before, id, locale);
    const to = this.documentUrl(type, after, id, locale);
    if(to !== from && this.isPages(type)) {
      // Arriving at an address a redirect starts at pauses it; leaving one gives back the rules it paused.
      if(to) await this.pauseRedirectAt(id, to);
      if(from) await this.resumePausedRedirects(id);
    }
    if(!from || !to || from === to) return undefined;
    try {
      // A page that moved back to an address it had no longer needs the redirect that left it.
      await this.state.redirects.removeAutomatic(id, { from: to });
      if(!want) return undefined;
      const session = this.scope.session;
      if(session && !can(this.state, session, { action: "write", scope: "redirects" })) {
        return { from, to, created: false, reason: "You can't manage redirects" };
      }
      const taken = await this.state.redirects.byFrom(from);
      // A rule that was there before the page (just back in effect, as the page left) keeps the address.
      if(taken && (taken.source === "manual" || taken.document_id !== id)) return { from, to, created: false, reason: `There's already a redirect from ${from}` };
      await this.state.redirects.save({ from, to }, { source: "slug-change", documentId: id, documentType: type, locale, by, replace: true });
      this.note({ redirect: `${from} → ${to}` });
      return { from, to, created: true };
    } catch (error) {
      if(!(error instanceof HttpError)) throw error;
      return { from, to, created: false, reason: error.message };
    }
  }

  /**
   * A page arriving at `url` pauses the exact rule starting there, which would otherwise send its visitors
   * away before the page is looked up. Nothing is deleted: the rule works again once the page leaves, and
   * a rule made after the page was published there stays in effect (whatever was set last wins).
   */
  private async pauseRedirectAt(id: string, url: string) {
    const rule = await this.state.redirects.byFrom(url);
    if(!rule || rule.paused_by || rule.document_id === id) return;
    await this.state.redirects.pause(rule.id, id);
    this.note({ redirectPaused: `${rule.from} → ${rule.to}` });
  }

  /** Puts back in effect the rules a page paused at addresses where it no longer lives, in any language. */
  private async resumePausedRedirects(id: string) {
    const paused = await this.state.redirects.pausedBy(id);
    if(!paused.length) return;
    const type = pagesType(this.config);
    const live = new Set<string>();
    if(type) {
      const schema = getSchema(this.config, type);
      const rows = await this.orm.select({ locale: documents.locale, published: documents.published }).from(documents)
        .where(and(eq(documents.id, id), eq(documents.type, type), isNotNull(documents.published)));
      for(const row of rows) {
        const url = this.documentUrl(type, parseCopy(schema, row.published), id, row.locale);
        if(url) live.add(url);
      }
    }
    const resumed = paused.filter(rule => !live.has(rule.from));
    if(!resumed.length) return;
    await this.state.redirects.resume(resumed.map(rule => rule.id));
    this.note({ redirectResumed: resumed.map(rule => `${rule.from} → ${rule.to}`).join(", ") });
  }

  /** After trashing a page: sends each language's live URL to `target`. */
  private async redirectAfterTrash(type: string, id: string, rows: TrashedDocument[], target: string) {
    const results: Array<{ from: string, to: string, created: boolean, reason?: string }> = [];
    const schema = getSchema(this.config, type);
    for(const row of rows) {
      const from = row.published ? this.documentUrl(type, parseCopy(schema, row.published), id, row.locale) : null;
      if(!from) continue;
      try {
        const taken = await this.state.redirects.byFrom(from);
        if(taken && taken.source === "manual") throw new HttpError(409, `There's already a redirect from ${from}`);
        await this.state.redirects.save({ from, to: target }, { source: "trash", documentId: id, documentType: type, locale: row.locale, by: this.scope.session?.sub ?? null, replace: true });
        results.push({ from, to: target, created: true });
      } catch (error) {
        if(!(error instanceof HttpError)) throw error;
        results.push({ from, to: target, created: false, reason: error.message });
      }
    }
    if(results.some(r => r.created)) this.note({ redirect: results.filter(r => r.created).map(r => `${r.from} → ${r.to}`).join(", ") });
    return results;
  }

  /** Whether the current session may do something; exposed for plugin routes. */
  can(permit: Parameters<typeof can>[2] | PluginPermit): boolean {
    if("plugin" in permit) return canPlugin(this.state, this.scope.session, permit);
    return can(this.state, this.scope.session, permit);
  }
}

export function checkAsset(schema: AssetSchema, mime: string, size: number, meta: AssetMeta): string | undefined {
  if(!mimeMatches(mime, schema.accept)) return `File type ${mime} isn't accepted here`;
  const max = schema.maxSize === undefined ? undefined : parseSize(schema.maxSize);
  if(max !== undefined && size > max) return `File is larger than ${formatBytes(max)}`;
  if(schema.validate) {
    const result = schema.validate({ ...meta, mime, size });
    if(result !== true) return typeof result === "string" ? result : "File doesn't meet this field's requirements";
  }
  return undefined;
}

export function formatBytes(bytes: number): string {
  if(bytes >= 1e9) return `${+(bytes / 1e9).toFixed(1)} GB`;
  if(bytes >= 1e6) return `${+(bytes / 1e6).toFixed(1)} MB`;
  if(bytes >= 1e3) return `${+(bytes / 1e3).toFixed(1)} KB`;
  return `${bytes} B`;
}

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

export function mapAssets(schema: AnySchema, value: unknown, fn: (value: unknown) => unknown): unknown {
  if(value === undefined || value === null) return value;
  switch(schema.type) {
    case "optional":
      return mapAssets((schema as OptionalSchema).inner, value, fn);
    case "asset": {
      if(!isAssetValue(value)) return value;
      const fields = (schema as AssetSchema).fields;
      const inner: { [key: string]: unknown } = { ...(isRecord(value) ? value : {}) };
      for(const [key, field] of Object.entries(fields)) inner[key] = mapAssets(field, inner[key], fn);
      return fn(inner);
    }
    case "array":
      return Array.isArray(value) ? value.map(item => mapAssets((schema as ArraySchema).item, item, fn)) : value;
    case "object": {
      if(!isRecord(value)) return value;
      const out: { [key: string]: unknown } = { ...value };
      for(const [key, field] of Object.entries((schema as ObjectSchema).shape)) {
        if(key in out) out[key] = mapAssets(field, out[key], fn);
      }
      return out;
    }
    case "union": {
      const option = pickUnionOption(schema as UnionSchema, value);
      return option ? mapAssets(option, value, fn) : value;
    }
    default:
      return value;
  }
}

/** Top-level fields whose value differs, for the activity log: which fields changed, never what to. */
function changedFields(before: DocumentData, after: DocumentData): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key])).slice(0, 50);
}

/** A trashed document's newest copy: its newest branch, else live. Older entries kept a `draft`. */
function trashedCopy(row: TrashedDocument): string | null {
  return row.draft ?? row.branches?.[0]?.data ?? row.published;
}

/** The branches to restore with a trashed document. An older entry's unpublished draft becomes its last editor's. */
function trashedBranches(row: TrashedDocument): BranchRow[] {
  if(row.branches) return row.branches;
  if(row.draft === undefined || row.draft === row.published) return [];
  return [{
    id: row.id,
    locale: row.locale,
    owner: row.updated_by ?? "system",
    owner_name: null,
    base_ver: row.published_ver,
    base: row.published,
    data: row.draft,
    via: "ui",
    created_at: row.updated_at,
    updated_at: row.updated_at
  }];
}
