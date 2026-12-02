# Redirects

Send visitors from an old path to a new one, before your site's own pages are looked up, and keep links and search rankings when a page's address changes.

Editors manage them on the editor's Redirects page (Settings → Redirects). They are also actions, `redirects.list`, `redirects.create`, `redirects.update`, `redirects.delete` and `redirects.import`, so agents, the CLI and REST can manage them, and the activity log records every change.

## Rules

- **From** is a path: `/old-page`. End it with `/*` to match everything under it: `/blog/*`.
- **To** is a path, a full URL, or with a wildcard `from`, a target with `*` for what was matched: `/blog/*` → `/news/*`.
- **Variables** name whole segments: `/hello/{segA}/goodbye/{segB}` matches `/hello/one/goodbye/two`, and `to` can use `{segA}` and `{segB}` in the path or the query: `/bye/{segB}?from={segA}`. A variable matches exactly one segment and keeps its percent-escapes as they came. In the editor, typing `{` in “to” lists the variables from “from”. `to` can only use variables that “from” declares. They combine with a trailing `/*`.
- **Query parameters** in `from` match on them too: `/place?town={townName}` → `/connecticut/{townName}` sends `/place?town=hartford` to `/connecticut/hartford`. A parameter can be a variable (any non-empty value) or a literal (`?kind=town`), and every one a rule asks for has to be present; others on the request are ignored. The parameters a rule matched on are used up and not passed on, but the rest of the query is, when “Keep query” is on. Rules with a query are checked first, the one asking for more parameters ahead, so `/place` can still have its own plain rule. A rule with a query doesn't warn about hiding a page, since the page's own address has no query.
- **Status** is 301 (the default), 302, 307 or 308. **Keep query** passes the visitor's query string on.
- Matching is on the path only, never regexes. An exact rule wins, then rules with variables (more fixed segments first), then the longest wildcard. A trailing slash and the case of percent-escapes don't matter; the case of letters does.
- Redirects apply to `GET` and `HEAD` requests, and never to the CMS's own routes (`/_vibe`).
- A relative target takes on the visitor's trailing slash, so a site that uses `/about/` isn't redirected twice.

Saving checks the rule: no loops (`/a` → `/b` → `/a`, also through wildcards), no `/_vibe` paths, one rule per `from`. It warns when `from` is a live page, since the redirect would hide it. Rules that already led to `from` are re-pointed to the new target, so visitors are never sent through more than one hop.

Locale prefixes are part of the path: a French page at `/fr/ancien` is a rule from `/fr/ancien`. A rule's `locale` is only a label for the editor.

## Automatic redirects

When publishing changes a page's address, the review screen offers “Redirect `/old` → `/new`”, ticked by default. Deleting a published page offers “Then set up a redirect from `/old-page`”, ticked by default: after the delete, the Redirects page opens with that address filled in, to say where visitors go. Untick it to just delete. Scheduling a publish offers the same checkbox: the choice is stored with the schedule, and the old and new addresses are worked out when it runs, so the redirect matches what actually went live. Restoring the page from the trash takes that redirect away, and so does renaming a page back to the address it had.

For that, the CMS needs to know where a document lives. In order, a collection's address is:

1. its `url` setting: a function of the document, or a template like `preview`'s;
2. its `preview` setting, when that is a path on the site (`"/posts/{slug}"`);
3. the `path` field that `pageSchema()` gives the site's pages collection (and only that one: a collection with its own `path` field needs a `url`).

```ts
collections: {
  // Return null for a document with no page.
  event: { url: doc => (doc.slug ? `/events/${doc.slug}` : null) },
  post: { preview: "/posts/{slug}" }
}
```

Without one of these, nothing is suggested for that content type.

A page (in the pages collection) published at an address an exact redirect starts at pauses that redirect, which would otherwise send the page's visitors away. Nothing is deleted: when the page leaves (it moves, is unpublished or deleted) the redirect works again, and restoring the page from the trash pauses it again. Whatever was set last wins: a redirect made after the page was published there stays in effect, even when the page is published again in place. The Redirects page shows paused redirects, and someone who manages redirects can turn one back on. `redirects.list` returns the pausing page as `pausedBy`. The editor's Path field warns before you publish over a redirect. Other collections' documents leave redirects as they are.

From code, `documents.publish` and `documents.schedule` take `redirect: true`, `documents.delete` takes `redirectTo` to add the redirect in the same call, and `redirects.create` takes `deletedDocument` to tie a redirect to a page that was just deleted. `redirects.suggest` says what publishing would offer and where a page lives now. `redirects.suggest` says what publishing would offer.

## How they're served

The handler checks redirects after its own `/_vibe` routes and before your `fetch`. Each running Worker keeps the rules in memory and asks the database whether they changed every few seconds, so a request costs no query in between, and edits reach every instance within about five seconds. Hit counts are written in the background and batched, so they lag a little.

A problem looking redirects up never takes the site down: the request carries on to your `fetch`.

## Permission

The role setting `manageRedirects` gives access to the Redirects page and actions. Nothing but `all` implies it, so a role with `siteSettings` doesn't have it. People who can publish see the automatic offer only with it.

## CSV

Import takes a file with `from`, `to`, and optionally `status` and `keepQuery` columns (with or without a header row), up to 5000 rows per call. Rows that can't be added are skipped and listed with the reason. Export writes the same columns.
