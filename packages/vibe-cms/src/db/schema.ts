import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { oauthTables } from "../oauth/schema.ts";

/**
 * The engine's tables: the one definition of the database. Row types come from here, queries are
 * checked against it, and `bun run db:generate` turns changes to it into a migration.
 *
 * Not here, because they depend on each site's config and are installed by `migrate()`: the
 * expression indexes for `indexed` fields, the full-text table `vibe_search` and its triggers.
 */

export const meta = sqliteTable("vibe_meta", {
  key: text().primaryKey(),
  value: text().notNull()
});

/**
 * One row per document and locale: what it is and its live copy. Unpublished changes live on each
 * person's branch in `vibe_branches`. `updated_at` and `updated_by` are the last save to any branch, or the last publish.
 */
export const documents = sqliteTable("vibe_documents", {
  id: text().notNull(),
  type: text().notNull(),
  locale: text().notNull(),
  published: text(),
  published_ver: integer(),
  schema_hash: text().notNull(),
  created_at: integer().notNull(),
  updated_at: integer().notNull(),
  published_at: integer(),
  updated_by: text(),
  /**
   * Where the document sits in an `ordered: true` collection: a fractional index, compared as text, the
   * same on every locale row. Null in collections that aren't ordered, and for documents made before the
   * collection was. Outside `published` and branches, so reordering is live at once and leaves nothing to publish.
   */
  position: text()
}, t => [
  primaryKey({ columns: [t.id, t.locale] }),
  index("vibe_documents_type").on(t.type, t.locale, t.updated_at),
  index("vibe_documents_position").on(t.type, t.position)
]);

/**
 * Each person's working copy of a document in one locale: their candidate for publishing. Its changes
 * are a diff of `base` (the copy it started from: a published version, or another branch before the
 * first publish) against `data`. A branch with nothing left to publish is deleted.
 */
export const branches = sqliteTable("vibe_branches", {
  id: text().notNull(),
  locale: text().notNull(),
  /** The session subject whose branch it is. An agent's edits land on its user's branch. */
  owner: text().notNull(),
  owner_name: text(),
  /** The published version `base` is, or null when the branch started before the first publish. */
  base_ver: integer(),
  base: text(),
  data: text().notNull(),
  /** Where the last save came from: `ui` (the editor), `mcp`, `cli`, `rest`… */
  via: text().notNull(),
  created_at: integer().notNull(),
  updated_at: integer().notNull()
}, t => [primaryKey({ columns: [t.id, t.locale, t.owner] })]);

export const versions = sqliteTable("vibe_versions", {
  id: text().notNull(),
  locale: text().notNull(),
  ver: integer().notNull(),
  data: text().notNull(),
  author: text().notNull(),
  created_at: integer().notNull()
}, t => [primaryKey({ columns: [t.id, t.locale, t.ver] })]);

/**
 * Who did what, through which channel, and whether it worked: one row per action, written by the action
 * dispatcher (and the few routes that aren't actions). Append-only; the cron trigger prunes old rows.
 */
export const activity = sqliteTable("vibe_activity", {
  /** Time-ordered, so sorting by it sorts by time. */
  id: text().primaryKey(),
  at: integer().notNull(),
  /** The user's `sub`, or `system:cron` / `system:hub`. */
  actor: text().notNull(),
  actor_name: text(),
  via: text().notNull(),
  client: text(),
  on_behalf_of: text(),
  /** `documents.publish`, `plugin:stats.reset`. */
  action: text().notNull(),
  target_type: text(),
  target_id: text(),
  /** What the target was called when it happened (a document's title, a file's name), so entries stay readable after it changes or goes. */
  target_label: text(),
  locale: text(),
  ok: integer().notNull(),
  /** The error code when not ok. */
  error: text(),
  /** Short JSON: changed field paths, a version number, a role name. Never content, secrets or personal data. */
  summary: text()
}, t => [
  index("vibe_activity_at").on(t.at),
  index("vibe_activity_actor").on(t.actor, t.at),
  index("vibe_activity_target").on(t.target_id, t.at)
]);

export const schedules = sqliteTable("vibe_schedules", {
  id: text().notNull(),
  locale: text().notNull(),
  ver: integer(),
  action: text().$type<"publish" | "unpublish">().notNull(),
  run_at: integer().notNull(),
  created_by: text().notNull(),
  /** 1 when the page's old address should redirect to its new one as this runs. The addresses are worked out then. */
  redirect: integer().notNull().default(0)
}, t => [
  primaryKey({ columns: [t.id, t.locale, t.action] }),
  index("vibe_schedules_run_at").on(t.run_at)
]);

export const assets = sqliteTable("vibe_assets", {
  id: text().primaryKey(),
  key: text().notNull(),
  folder: text(),
  filename: text().notNull(),
  mime: text().notNull(),
  size: integer().notNull(),
  meta: text().notNull(),
  created_at: integer().notNull(),
  created_by: text().notNull()
}, t => [index("vibe_assets_folder").on(t.folder, t.created_at)]);

/** Folders that exist on their own, so empty ones survive. Asset folders and their ancestors exist implicitly too. */
export const folders = sqliteTable("vibe_folders", {
  path: text().primaryKey(),
  created_at: integer().notNull()
});

/**
 * Where content uses variables: one row per use, in a document's live copy (`live`) or in anyone's
 * branch. Kept current from `vibe_variable_stale`, which triggers fill on every write to a document or
 * branch; rebuilt when the config changes. Keys are stored whether or not they exist, so a use of one
 * taken out of the config shows up as unknown.
 */
export const variableUses = sqliteTable("vibe_variable_uses", {
  id: text().notNull(),
  locale: text().notNull(),
  type: text().notNull(),
  /** The document's title as the editor shows it, so listings don't load documents. */
  title: text().notNull(),
  live: integer({ mode: "boolean" }).notNull(),
  key: text().notNull(),
  /** Dot path to the field. */
  path: text().notNull(),
  /** `text` (a token), `node` (rich text) or `binding` (a whole field). */
  kind: text().notNull(),
  /** The field has checks (`min`, `format`…) that run on the resolved text, which a value can break. */
  checked: integer({ mode: "boolean" }).notNull(),
  /** What's wrong with the use besides its key: a formatter it can't take, a binding that doesn't fit. */
  issue: text()
}, t => [
  index("vibe_variable_uses_doc").on(t.id, t.locale),
  index("vibe_variable_uses_key").on(t.key)
]);

/** Documents whose `vibe_variable_uses` rows are out of date. `seq` grows with each write, so a write during a refresh isn't lost. */
export const variableStale = sqliteTable("vibe_variable_stale", {
  id: text().notNull(),
  locale: text().notNull(),
  seq: integer().notNull()
}, t => [primaryKey({ columns: [t.id, t.locale] })]);

/**
 * What every stored copy of a document points at: one row per reference, link field, rich text link and
 * asset in a document's live copy (`copy` = `live`) or someone's branch (`branch:<owner>`), as
 * `findReferences` reads it with the current schema. Answers "what points at this?" (deleting, renaming a
 * section, a file's uses) without reading every document. Derived data: kept current in the same batch as
 * each write, rebuilt from `vibe_link_stale` when that can't happen (backfill, restores, schema changes),
 * and never backed up. See `src/handler/link-index.ts`.
 */
export const links = sqliteTable("vibe_links", {
  from_id: text().notNull(),
  from_locale: text().notNull(),
  copy: text().notNull(),
  from_type: text().notNull(),
  /** JSON array of keys and indexes to the field: the ref, the link field, the rich text link node, the asset field. */
  path: text().notNull(),
  kind: text().$type<"ref" | "link" | "richtext" | "asset">().notNull(),
  /** The target's content type: a link's, a ref's `to` or its value's `type`; null for assets. */
  to_type: text(),
  /** A document ID, or an asset ID. */
  to_id: text().notNull(),
  /** The section a link or rich text link jumps to. */
  anchor: text()
}, t => [
  index("vibe_links_to").on(t.to_id, t.kind, t.from_locale),
  index("vibe_links_from").on(t.from_id, t.from_locale, t.copy)
]);

/**
 * Copies whose `vibe_links` rows may be out of date. Triggers mark a copy on every write to it; the write's
 * own batch clears the mark once it has written the copy's rows. What's left (a backfill, a restore, a schema
 * change, a write path that doesn't maintain the index) is refreshed in rounds, and lookups don't trust the
 * index while any is. `seq` changes with each write, so a refresh that read a copy before a later write
 * doesn't clear the later write's mark.
 */
export const linkStale = sqliteTable("vibe_link_stale", {
  id: text().notNull(),
  locale: text().notNull(),
  copy: text().notNull(),
  seq: integer().notNull()
}, t => [primaryKey({ columns: [t.id, t.locale, t.copy] })]);

/** Deleting moves rows here. Versions and R2 objects stay where they are until the item is purged. */
export const trash = sqliteTable("vibe_trash", {
  id: text().primaryKey(),
  kind: text().$type<"document" | "asset">().notNull(),
  /** Content type for documents; null for assets. */
  type: text(),
  item_id: text().notNull(),
  /** The one translation that was deleted; null when the whole document or a file was. */
  locale: text(),
  label: text().notNull(),
  /** JSON: the removed `vibe_documents` rows, or the `vibe_assets` row. */
  payload: text().notNull(),
  deleted_at: integer().notNull(),
  deleted_by: text().notNull()
}, t => [
  index("vibe_trash_deleted_at").on(t.deleted_at),
  index("vibe_trash_item").on(t.item_id)
]);

/**
 * Where old URLs go. Matched against the request path before the site's own `fetch` runs; the handler
 * caches the rules per isolate and reloads them when `vibe_meta.redirects_version` changes.
 */
export const redirects = sqliteTable("vibe_redirects", {
  id: text().primaryKey(),
  /** A normalized path: `/old-page`, or `/blog/*` with one trailing wildcard. Unique. */
  from: text().notNull(),
  /** A path, an absolute URL, or either with `*` standing for what the wildcard in `from` matched. */
  to: text().notNull(),
  status: integer().notNull(),
  keep_query: integer().notNull(),
  /** A label (the language of the page it came from); matching is on the path alone. */
  locale: text(),
  source: text().$type<"manual" | "slug-change" | "trash">().notNull(),
  /** For automatic rules, the page they came from, and its content type for linking to it. */
  document_id: text(),
  document_type: text(),
  created_by: text(),
  created_at: integer().notNull(),
  hits: integer().notNull().default(0),
  last_hit_at: integer(),
  /**
   * The page published at `from` after this rule was made, which pauses it: visitors get the page. The
   * rule works again once the page no longer lives there. Null for a rule that is in effect.
   */
  paused_by: text()
}, t => [
  uniqueIndex("vibe_redirects_from").on(t.from),
  index("vibe_redirects_document").on(t.document_id)
]);

export const codes = sqliteTable("vibe_codes", {
  code: text().primaryKey(),
  payload: text().notNull(),
  expires_at: integer().notNull()
});

/** Sign-in for sites without an org (VIBE_ORG): people who may sign in, by email, with roles given in the editor. */
export const users = sqliteTable("vibe_users", {
  id: text().primaryKey(),
  email: text().notNull().unique(),
  name: text(),
  roles: text().notNull(),
  created_at: integer().notNull(),
  created_by: text().notNull(),
  last_sign_in_at: integer()
});

/** The site's roles, besides the built-in owner: edited on the editor's Roles page, or written by the hub from a template. */
export const roles = sqliteTable("vibe_roles", {
  name: text().primaryKey(),
  rules: text().notNull(),
  updated_by: text(),
  updated_at: integer().notNull()
});

export const passkeys = sqliteTable("vibe_passkeys", {
  id: text().primaryKey(),
  user_id: text().notNull(),
  public_key: text().notNull(),
  counter: integer().notNull(),
  transports: text(),
  created_at: integer().notNull(),
  last_used_at: integer()
});

/** Invite links, stored as hashes: one registers a passkey for that user. */
export const invites = sqliteTable("vibe_invites", {
  hash: text().primaryKey(),
  user_id: text().notNull(),
  created_by: text().notNull(),
  expires_at: integer().notNull()
});

/** Signed-in browsers: an httpOnly cookie names one, and the editor trades it for a session token. */
export const signins = sqliteTable("vibe_signins", {
  hash: text().primaryKey(),
  identity: text().notNull(),
  expires_at: integer().notNull()
});

/** Passkey challenges and OIDC logins in progress. */
export const challenges = sqliteTable("vibe_challenges", {
  id: text().primaryKey(),
  payload: text().notNull(),
  expires_at: integer().notNull()
});

/** The site as an OAuth server for agents and the CLI, when it signs people in itself (vibe-cms/oauth). */
const oauth = oauthTables("vibe_");
// drizzle-kit only sees top-level exports.
export const oauthClients = oauth.clients;
export const oauthRequests = oauth.requests;
export const oauthCodes = oauth.codes;
export const oauthGrants = oauth.grants;

export type DocumentRow = typeof documents.$inferSelect;
export type VersionRow = typeof versions.$inferSelect;
export type BranchRow = typeof branches.$inferSelect;
export type ScheduleRow = typeof schedules.$inferSelect;
export type AssetRow = typeof assets.$inferSelect;
export type TrashRow = typeof trash.$inferSelect;
export type ActivityRow = typeof activity.$inferSelect;
export type RedirectRow = typeof redirects.$inferSelect;
export type LinkRow = typeof links.$inferSelect;
