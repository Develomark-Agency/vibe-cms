import { HttpError, type AnyConfig } from "../../config.ts";
import type { SiteOrg } from "../org.ts";
import type { RoleStore } from "../roles.ts";
import type { SignInConfig } from "../signin/index.ts";
import type { DocumentMeta } from "../../query/index.ts";
import type { DocumentData } from "../../schema/types.ts";
import type { Session, WriteAction } from "../../server/index.ts";
import { can, canPlugin, require, requirePlugin, type Permit, type PluginPermit } from "../auth.ts";
import type { SiteFetch } from "../favicon.ts";
import { eq, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { createDb } from "../../db/client.ts";
import { assets, meta, type AssetRow } from "../../db/schema.ts";
import type { D1, ExecutionContext, ImagesBinding, R2 } from "../platform.ts";
import type { ImageHealth } from "../images.ts";
import type { PluginHost } from "../plugins.ts";
import { copyStatements, dropStatements, LinkIndex, linkIndexVersion, type CopyKey } from "../link-index.ts";
import type { RedirectStore } from "../redirects.ts";
import type { NoindexPages } from "../noindex.ts";
import { VARIABLES_TYPE, VariableResolver } from "../../variables/index.ts";
import { activityRow, recordActivity, type ActivityInput, type ActivityScope } from "../activity.ts";
import { queryMethods } from "./query.ts";
import { expandMethods } from "./expand.ts";
import { documentsMethods } from "./documents.ts";
import { checksMethods } from "./checks.ts";
import { publishMethods } from "./publish.ts";
import { trashMethods } from "./trash.ts";
import { schedulesMethods } from "./schedules.ts";
import { variablesMethods } from "./variables.ts";
import { mediaMethods } from "./media.ts";
import { activityLogMethods } from "./activity-log.ts";
import { siteMethods } from "./site.ts";
import { redirectsMethods } from "./redirects.ts";
import { pagesMethods } from "./pages.ts";
import { linksMethods } from "./links.ts";
export type { SiteSettings, SiteSettingsPatch } from "./site.ts";
export { DEFAULT_TRASH_DAYS } from "./trash.ts";
export type { UnknownTypeCount, TrashItem, TrashDetail } from "./trash.ts";
export type { DocumentState } from "./documents.ts";
export type { PendingBranch, BranchChanges, PendingDocument, PublishSelection } from "./publish.ts";
export { matchTemplate } from "./pages.ts";
export type { LinkDocument, LinkSection, IncomingLink } from "./links.ts";
export { normalizeFolder } from "./media.ts";
export type { Asset, MediaFolder } from "./media.ts";
export { documentStatus } from "./rows.ts";
export { checkAsset, formatBytes, mapAssets } from "./asset-fields.ts";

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

// The parts' methods join the class through the interface below.
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging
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
  noteLabel(label: string): string {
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
  get owner(): string {
    return this.scope.session?.sub ?? "system";
  }

  /** Whose changes draft reads show: theirs, else live, else (never published) the newest branch. */
  get reader(): string {
    return this.scope.reader ?? this.owner;
  }

  /** The typed query builder over the site's D1. */
  get orm() {
    return createDb(this.db);
  }

  /** `db.batch` wants a non-empty tuple; every caller passes at least one statement. */
  batch(items: Array<BatchItem<"sqlite">>) {
    return this.orm.batch(items as [BatchItem<"sqlite">, ...Array<BatchItem<"sqlite">>]);
  }

  /** The link index's upkeep and readiness for this site. */
  get linkIndex(): LinkIndex {
    return new LinkIndex(this.state, this.db, this.config, this.state.schemaHash);
  }

  /** `copyStatements` for this engine's batches: one copy's `vibe_links` rows, after the write that changes it. */
  linkCopy(type: string, key: CopyKey, json: string | null, options: { guarded?: boolean } = {}): Array<BatchItem<"sqlite">> {
    return copyStatements(this.config, linkIndexVersion(this.state.schemaHash), type, key, json, options).map(statement => this.orm.run(statement) as unknown as BatchItem<"sqlite">);
  }

  /** `dropStatements` for this engine's batches, after deleting a document or a translation with its branches. */
  linkDrop(id: string, locale?: string): Array<BatchItem<"sqlite">> {
    return dropStatements(id, locale).map(statement => this.orm.run(statement) as unknown as BatchItem<"sqlite">);
  }

  async putMeta(key: string, value: string) {
    await this.orm.insert(meta).values({ key, value }).onConflictDoUpdate({ target: meta.key, set: { value } });
  }

  async assetsByIds(ids: string[]): Promise<AssetRow[]> {
    return this.orm.select().from(assets).where(inArray(assets.id, ids));
  }

  async assetRow(id: string): Promise<AssetRow | null> {
    return (await this.orm.select().from(assets).where(eq(assets.id, id)).limit(1))[0] ?? null;
  }

  get locales(): string[] {
    return [...(this.config.locales ?? ["en"])];
  }

  get defaultLocale(): string {
    return this.config.defaultLocale ?? this.locales[0]!;
  }

  locale(locale: string | undefined): string {
    if(!locale) return this.defaultLocale;
    if(!this.locales.includes(locale)) throw new HttpError(400, `Unknown locale "${locale}"`);
    return locale;
  }

  /** `valid` says whether `doc` passed validation; the engine itself is type-erased. */
  afterWrite(input: { type: string, id: string, locale: string, action: WriteAction | "delete", valid: boolean, doc: DocumentData | null }) {
    const observed = this.state.plugins.observe(input as Parameters<PluginHost["observe"]>[0]);
    const promise = input.type === VARIABLES_TYPE && this.state.plugins.has.variables
      ? Promise.all([observed, this.variablesPublished().catch(error => console.error("vibe-cms: variables.afterPublish failed", error))])
      : observed;
    if(this.scope.ctx) this.scope.ctx.waitUntil(promise);
    else return promise;
  }

  resolvers = new Map<string, Promise<VariableResolver>>();

  /** Addresses already worked out in this request, by locale, drafts and document. */
  linkCache = new Map<string, string | null>();

  get ownerName(): string | null {
    return this.scope.session?.name ?? this.scope.session?.email ?? null;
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

  writer(permit: Parameters<typeof require>[2]): Session | null {
    if(this.scope.trusted && !this.scope.session) return null;
    return require(this.state, this.scope.session, permit);
  }

  get storage(): R2 {
    if(!this.state.storage) throw new HttpError(501, "No `storage` binding: media uploads need an R2 bucket");
    return this.state.storage;
  }

  /** Whether the current session may do something; exposed for plugin routes. */
  can(permit: Parameters<typeof can>[2] | PluginPermit): boolean {
    if("plugin" in permit) return canPlugin(this.state, this.scope.session, permit);
    return can(this.state, this.scope.session, permit);
  }
}

// The methods the parts add, declared here so `Engine` has them as members. Each is typed from where it's written.
export interface Engine {
  // query
  execute: typeof queryMethods.execute,
  run: typeof queryMethods.run,
  source: typeof queryMethods.source,
  count: typeof queryMethods.count,
  find: typeof queryMethods.find,
  variableValues: typeof queryMethods.variableValues,
  variableResolver: typeof queryMethods.variableResolver,
  fillVariables: typeof queryMethods.fillVariables,
  resolveDocument: typeof queryMethods.resolveDocument,
  resolveText: typeof queryMethods.resolveText,
  toDoc: typeof queryMethods.toDoc,
  // expand
  fetchByIds: typeof expandMethods.fetchByIds,
  expand: typeof expandMethods.expand,
  expandForward: typeof expandMethods.expandForward,
  expandReverse: typeof expandMethods.expandReverse,
  assetUrl: typeof expandMethods.assetUrl,
  toAsset: typeof expandMethods.toAsset,
  resolveAssets: typeof expandMethods.resolveAssets,
  resolveLinks: typeof expandMethods.resolveLinks,
  matchTextLinks: typeof expandMethods.matchTextLinks,
  linkUrls: typeof expandMethods.linkUrls,
  // documents
  getRow: typeof documentsMethods.getRow,
  workingRows: typeof documentsMethods.workingRows,
  branchRows: typeof documentsMethods.branchRows,
  getDocument: typeof documentsMethods.getDocument,
  listDocuments: typeof documentsMethods.listDocuments,
  searchDocuments: typeof documentsMethods.searchDocuments,
  save: typeof documentsMethods.save,
  branchBase: typeof documentsMethods.branchBase,
  prepare: typeof documentsMethods.prepare,
  isOrdered: typeof documentsMethods.isOrdered,
  newPosition: typeof documentsMethods.newPosition,
  lastPosition: typeof documentsMethods.lastPosition,
  restoredPosition: typeof documentsMethods.restoredPosition,
  reorder: typeof documentsMethods.reorder,
  titleOf: typeof documentsMethods.titleOf,
  // checks
  checkUnique: typeof checksMethods.checkUnique,
  checkReferences: typeof checksMethods.checkReferences,
  checkWhere: typeof checksMethods.checkWhere,
  checkLinkSections: typeof checksMethods.checkLinkSections,
  whereCopies: typeof checksMethods.whereCopies,
  sectionsAnywhere: typeof checksMethods.sectionsAnywhere,
  storedAnchors: typeof checksMethods.storedAnchors,
  exclusiveOwners: typeof checksMethods.exclusiveOwners,
  checkExclusive: typeof checksMethods.checkExclusive,
  exclusiveGuards: typeof checksMethods.exclusiveGuards,
  relationIssues: typeof checksMethods.relationIssues,
  referenceChoices: typeof checksMethods.referenceChoices,
  // publish
  publish: typeof publishMethods.publish,
  publishDryRun: typeof publishMethods.publishDryRun,
  checkPublish: typeof publishMethods.checkPublish,
  describeUnresolved: typeof publishMethods.describeUnresolved,
  pendingDocuments: typeof publishMethods.pendingDocuments,
  selectionMaps: typeof publishMethods.selectionMaps,
  changes: typeof publishMethods.changes,
  discardBranch: typeof publishMethods.discardBranch,
  pruneBranches: typeof publishMethods.pruneBranches,
  keepCopyStatements: typeof publishMethods.keepCopyStatements,
  appendVersion: typeof publishMethods.appendVersion,
  unpublish: typeof publishMethods.unpublish,
  versions: typeof publishMethods.versions,
  version: typeof publishMethods.version,
  restore: typeof publishMethods.restore,
  // trash
  incomingReferences: typeof trashMethods.incomingReferences,
  pointingAt: typeof trashMethods.pointingAt,
  delete: typeof trashMethods.delete,
  trashedRows: typeof trashMethods.trashedRows,
  documentLabel: typeof trashMethods.documentLabel,
  purgeUnknownTypes: typeof trashMethods.purgeUnknownTypes,
  trashDays: typeof trashMethods.trashDays,
  trashRetention: typeof trashMethods.trashRetention,
  setTrashRetention: typeof trashMethods.setTrashRetention,
  trashStatement: typeof trashMethods.trashStatement,
  canTrash: typeof trashMethods.canTrash,
  toTrashItem: typeof trashMethods.toTrashItem,
  listTrash: typeof trashMethods.listTrash,
  trashRow: typeof trashMethods.trashRow,
  trashDetail: typeof trashMethods.trashDetail,
  trashFile: typeof trashMethods.trashFile,
  restoreTrash: typeof trashMethods.restoreTrash,
  purgeTrash: typeof trashMethods.purgeTrash,
  emptyTrash: typeof trashMethods.emptyTrash,
  purgeExpiredTrash: typeof trashMethods.purgeExpiredTrash,
  purge: typeof trashMethods.purge,
  // schedules
  schedule: typeof schedulesMethods.schedule,
  cancelSchedule: typeof schedulesMethods.cancelSchedule,
  runSchedules: typeof schedulesMethods.runSchedules,
  // variables
  listVariables: typeof variablesMethods.listVariables,
  getVariable: typeof variablesMethods.getVariable,
  ownVariables: typeof variablesMethods.ownVariables,
  variableRow: typeof variablesMethods.variableRow,
  setVariables: typeof variablesMethods.setVariables,
  refreshUses: typeof variablesMethods.refreshUses,
  usesIn: typeof variablesMethods.usesIn,
  renameVariable: typeof variablesMethods.renameVariable,
  variablesPublished: typeof variablesMethods.variablesPublished,
  variableUsage: typeof variablesMethods.variableUsage,
  // media
  upload: typeof mediaMethods.upload,
  listAssets: typeof mediaMethods.listAssets,
  touchFolder: typeof mediaMethods.touchFolder,
  listFolders: typeof mediaMethods.listFolders,
  createFolder: typeof mediaMethods.createFolder,
  moveFolder: typeof mediaMethods.moveFolder,
  deleteFolder: typeof mediaMethods.deleteFolder,
  getAsset: typeof mediaMethods.getAsset,
  readAsset: typeof mediaMethods.readAsset,
  streamAsset: typeof mediaMethods.streamAsset,
  updateAsset: typeof mediaMethods.updateAsset,
  replaceContent: typeof mediaMethods.replaceContent,
  stripAssetMetadata: typeof mediaMethods.stripAssetMetadata,
  deleteAsset: typeof mediaMethods.deleteAsset,
  serveAsset: typeof mediaMethods.serveAsset,
  // activity-log
  listActivity: typeof activityLogMethods.listActivity,
  activityRetention: typeof activityLogMethods.activityRetention,
  setActivityRetention: typeof activityLogMethods.setActivityRetention,
  pruneActivity: typeof activityLogMethods.pruneActivity,
  // site
  storedSite: typeof siteMethods.storedSite,
  detectedSite: typeof siteMethods.detectedSite,
  detect: typeof siteMethods.detect,
  faviconData: typeof siteMethods.faviconData,
  site: typeof siteMethods.site,
  setBackupAccess: typeof siteMethods.setBackupAccess,
  updateSite: typeof siteMethods.updateSite,
  // redirects
  requireRedirects: typeof redirectsMethods.requireRedirects,
  listRedirects: typeof redirectsMethods.listRedirects,
  shadowedPages: typeof redirectsMethods.shadowedPages,
  createRedirect: typeof redirectsMethods.createRedirect,
  updateRedirect: typeof redirectsMethods.updateRedirect,
  resumeRedirect: typeof redirectsMethods.resumeRedirect,
  deleteRedirect: typeof redirectsMethods.deleteRedirect,
  importRedirects: typeof redirectsMethods.importRedirects,
  currentUrl: typeof redirectsMethods.currentUrl,
  suggestRedirect: typeof redirectsMethods.suggestRedirect,
  redirectAfterSchedule: typeof redirectsMethods.redirectAfterSchedule,
  redirectAfterPublish: typeof redirectsMethods.redirectAfterPublish,
  pauseRedirectAt: typeof redirectsMethods.pauseRedirectAt,
  resumePausedRedirects: typeof redirectsMethods.resumePausedRedirects,
  redirectAfterTrash: typeof redirectsMethods.redirectAfterTrash,
  // pages
  pagePaths: typeof pagesMethods.pagePaths,
  ownedPaths: typeof pagesMethods.ownedPaths,
  checkPagePath: typeof pagesMethods.checkPagePath,
  linkFor: typeof pagesMethods.linkFor,
  sitePath: typeof pagesMethods.sitePath,
  documentAt: typeof pagesMethods.documentAt,
  matchLink: typeof pagesMethods.matchLink,
  hasUrl: typeof pagesMethods.hasUrl,
  isPages: typeof pagesMethods.isPages,
  documentUrl: typeof pagesMethods.documentUrl,
  // links
  searchLinks: typeof linksMethods.searchLinks,
  describeLinks: typeof linksMethods.describeLinks,
  incomingLinks: typeof linksMethods.incomingLinks,
  incomingHits: typeof linksMethods.incomingHits,
  describeHits: typeof linksMethods.describeHits,
  labelHits: typeof linksMethods.labelHits,
  brokenSectionLinks: typeof linksMethods.brokenSectionLinks
}

/** What the other files in this folder add to the class: one object of methods per part of the engine, all sharing `this`. */
for(const part of [queryMethods, expandMethods, documentsMethods, checksMethods, publishMethods, trashMethods, schedulesMethods, variablesMethods, mediaMethods, activityLogMethods, siteMethods, redirectsMethods, pagesMethods, linksMethods]) {
  for(const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(part))) {
    Object.defineProperty(Engine.prototype, name, { ...descriptor, enumerable: false });
  }
}
