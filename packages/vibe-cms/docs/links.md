# Links

The `v.link()` field: one field for links to pages on the site and to other websites, the addresses the CMS works out for them, the editor's link picker, and `cms.urlOf` and `cms.linkFor`.

```ts
// examples/schemas/src/links.ts
    settings: {
      singleton: true,
      schema: v.object({
        // A button: a page or service on the site (with an optional section), or another website.
        cta: v.object({ label: v.text(), link: v.link({ to: ["page", "service"], external: true }) }),
        // Without `to`: any document with an address. Without `external`: no URLs.
        featured: v.optional(v.link()),
        // `tel:{{phone}}` reads the site's phone variable.
        contact: v.link({ external: true })
      })
    }
```

`v.link(options)`, also exported as `link` from `vibe-cms/schema`:

| Option | What |
|---|---|
| `to` | The collections it may point at: `["page", "service"]`. Defaults to every collection whose documents have an address (a `url`, a `preview` path, or the `pageSchema()` collection). `defineConfig` type-checks the names. |
| `external` | Also allow URLs: `https://…`, `mailto:…`, `tel:…` (variables work: `tel:{{phone}}`), and paths no document owns (`/search`). Off by default. |
| `label`, `description`, … | As on any field |

## What's stored, what queries return

| | Stored | Returned by queries |
|---|---|---|
| A document | `{ "to": { "type": "service", "id": "doc_…" } }` | `{ to, href: "/services/packing" }` |
| A section of it | `{ "to": { … }, "anchor": "pricing" }` | `{ to, anchor, href: "/services/packing#pricing" }` |
| A URL | `{ "href": "https://example.com" }` | `{ href: "https://example.com" }` |
| A document that isn't published, or was deleted | as above | `{ to, href: null }` |

The link stores the document, never its path. Queries work its address out from the target collection's `url` (`vibe-cms docs config`) every time, the way media fields come back with the file's URL, so:

- **The link follows the page.** Change a service's slug or move a page, and every link to it has the new address.
- **A link to a page that isn't live has no `href`.** Drafts and deleted documents resolve to `href: null`: leave the link out, or flag it, rather than send visitors to `#`. Draft reads (the editor's preview) resolve to where the page will be.
- **A link to a section names one the page has.** When the target's blocks have Section IDs, a write refuses an `anchor` that isn't one of them, in its live copy or anyone's unpublished changes (so a link and the section it needs can go live together). IDs in a block's own `anchor` field (from before `defineBlock({ anchor })`) count too, and so do sections in fields whose `when` holds. Documents of a type with no section blocks (no block declares `anchor`, as with pages from templates) take any ID. A document whose type can have sections but that has none yet refuses every section ID until one of its blocks has one, so when you create empty page shells first, write links to them without `anchor` and add it once the target has its blocks. A section ID a document's links already stored stays accepted after the section is renamed, so unrelated edits still save; the editor of the renamed page is told about those links instead (`vibe-cms docs blocks`).
- **A linked document can't be deleted** while anything links to it (`CONFLICT`, with the documents that do), as with references. Deleting with `force` leaves the link with no `href`.
- Addresses are worked out in the query's locale, so a `url` with `{locale}` (or a function of it) gives the translation's address.
- `tel:` links lose their spaces on the way out: `tel:{{phone}}` with `+1 (555) 010-2030` reads as `tel:+1(555)010-2030`.

```ts
// examples/schemas/src/links.ts
/** Queries return each link with its address: `{ to, anchor, href }`, or `{ href }` for a URL. */
export async function callToAction(cms: Cms) {
  const site = await cms.query(settings).findFirst();
  // `href` is null when the page isn't published (or was deleted): leave the button out rather than link to `#`.
  return site?.cta.link.href ? { label: site.cta.label, href: site.cta.link.href } : null;
}
```

A collection without an address can't be linked to: give it a `url` template (`/services/{slug}`) or a function. `defineConfig` warns when a link's `to` names one without, and without `to`, writes refuse it.

## In the editor

A link field is one picker, not a form:

- **One search box** across every collection the link may point at, results grouped by collection with each document's title and address. Before you type, it lists the most recently edited of each.
- **Pasting or typing an address.** When it's one of the site's own (`/services/packing`, or the full URL), the picker offers that document instead ("Link to the *Packing* service instead"), so the link follows it. Anything else becomes an external link where the field allows it.
- **The chosen link** shows as a chip: the collection's icon, the document's title and the address it resolves to, with buttons to open it and to remove it. A grey dot marks a document that isn't published yet.
- **A section.** Under a link to a page whose blocks have Section IDs (`vibe-cms docs blocks`), a menu of its sections, in page order, by ID and block (`#estimate · Estimate request: Get an estimate`), or the top of the page. A grey dot marks a section only in unpublished changes. A section ID stored earlier that the page no longer has stays chosen, marked in red, until you pick another. Under a link to a document without sections (a template page whose IDs live in code), the section is typed.

Rich text's link button opens the same picker.

## Rich text

Links in `richText()` resolve the same way: a `{ kind: "link", to, anchor? }` node comes back from queries with `href` set to the document's address, or without one when it isn't published. `renderRichText(body)` needs no options: it uses that `href`, and renders a link with none as its text alone. `linkTo` stays as an override, for addresses the CMS can't know (`vibe-cms docs rich-text`).

```ts
// examples/schemas/src/links.ts
/** Rich text links to documents come back with their `href` too, so rendering needs no lookups. */
export async function serviceBody(cms: Cms, slug: string): Promise<string> {
  const entry = await cms.query(service).findFirst({ where: eq(service.slug, slug) });
  return renderRichText(entry?.body as RichTextOutput | undefined);
}
```

## `cms.urlOf` and `cms.linkFor`

Both are on every query client (`vibe.client(env)`, `ctx.cms` in plugins, `createClient`), take `{ locale, drafts }`, and batch with queries.

`cms.urlOf({ type, id })` is a document's address, for code holding a bare reference (a `v.ref()`, an ID from a webhook). Null when it isn't published or its collection has no address.

```ts
// examples/schemas/src/links.ts
/** Code holding a bare reference asks for its address. */
export async function serviceUrl(cms: Cms, id: string) {
  return cms.urlOf({ type: "service", id });
}
```

`cms.linkFor(path)` goes the other way: the document at an address on the site, as a link field's value. `cms.linkFor("/services/packing#pricing")` is `{ to: { type: "service", id }, anchor: "pricing" }`. It takes a path or a full URL on the site's own host, and answers null when no document lives there (or the path has a query string). Seed scripts and HTML imports use it to turn the paths they find into links:

```ts
// examples/schemas/src/links.ts
/** Seed scripts and HTML imports turn the paths they find into links. */
export async function linkFromImport(cms: Cms, href: string) {
  // A path on the site becomes a link to the document there, so it follows the page from now on.
  // Anything else (another site, or a path no document has yet) stays a URL.
  return (await cms.linkFor(href)) ?? { href };
}
```

Import the pages before the content that links to them, so their addresses exist.

## A text field that becomes a link

Changing a field from `v.text()` to `v.link()` would leave published pages holding text where a link now goes, and their reads would fail (`vibe-cms docs schema-changes`). `fromText: true` lets the link field read that text instead:

```ts
href: v.link({ external: true, fromText: true })
```

- **Reads turn the text into a link.** A path that a document lives at (`/contact`, `/services/packing#pricing`, or a full URL on the site's own host) becomes a link to that document, as `cms.linkFor` would give; anything else becomes `{ href }`. Queries, `findPage`, `<Blocks>`, the editor and agents all see links, so published pages render without anyone re-saving them.
- **Saving stores the link.** The editor shows the text as the link picker would have chosen it (a document chip, or the URL), and the next save stores that link, which then follows the page when its address changes. Until then a path is matched again on each read, and it doesn't count as a link to the document: it isn't in `links.incoming`, doesn't stop the document being deleted, and isn't warned about when a section is renamed.
- **Unsafe text gets no address.** Text that isn't a URL a link field accepts (`javascript:…`, `example.com`) reads as `{ href: null }`, and the editor asks for a valid link before the next save.
- **Writes may still send text**, read as a URL. Store `{ to }` for pages: `links.match` turns a path into one.

The built-in blocks' buttons (Hero, Call to action) use it: their `href` was text, and is now a link to a page or a URL.

## Agents and the API

`schema.get` describes link fields as JSON Schema. `links.match` (`links_match` for agents) is `linkFor` as an action: it answers with the `link` to store and the `document` it points at. `links.search` finds documents to link to, with their addresses, and `links.describe` gives the title, address and status of linked documents; with `sections: true`, also each one's `sections` (`id`, block `label` and `title`, whether the ID is the block's `default`, whether the `live` page has it), the IDs a link's `anchor` can use. `links.incoming` lists the links in other documents that point at one (link fields and rich text links), with the section each jumps to, read in one language: documents in it, default-language documents not translated into it, and for the default language, documents in other languages when the page isn't translated into theirs. Check it before renaming or removing a section; `anchored: true` lists only links to a section. Publishing a page that drops a section other documents link to answers with `warnings` naming those links (and so does `dryRun`).

## Link or reference?

Use `v.link()` for anything that becomes an `<a href>`: buttons, navigation, footers, "read more". Use `v.ref()` (`vibe-cms docs references`) for relationships the page renders as data: a post's author, a service's category, chosen testimonials. References expand with `with`; links come back with their address.
