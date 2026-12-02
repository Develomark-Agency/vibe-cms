# References

Linking documents with `v.ref()`: what's stored, how integrity is enforced, rules for lists of references (`unique`, `where`, `exclusive`), and expanding references in queries with `with`.

For a link a page renders as `<a href>` (a button, a menu item), use `v.link()` instead: it comes back from queries with the target's address (`vibe-cms docs links`).

```ts
// examples/schemas/src/references.ts
  collections: {
    author: {
      schema: v.object({
        name: v.text({ min: 1 }),
        role: v.enum(["staff", "guest"])
      })
    },
    category: {
      schema: v.object({
        name: v.text({ min: 1 }),
        parent: v.optional(v.ref("category"))
      })
    },
    post: {
      schema: v.object({
        title: v.text({ min: 1 }),
        // Stores the author's ID. `indexed` speeds up filtering by it.
        author: v.ref("author", { indexed: true }),
        // `unique`: a category at most once in the list.
        categories: v.array(v.ref("category"), { unique: true }),
        // `where`: only authors whose role is staff.
        editor: v.optional(v.ref("author", { where: { role: "staff" } })),
        // No target type: stores `{ type, id }` and can point at any document.
        featured: v.optional(v.ref())
      })
    },
    series: {
      schema: v.object({
        name: v.text({ min: 1 }),
        // `exclusive`: a post can be in one series' list only. The list's order is the reading order.
        posts: v.array(v.ref("post"), { unique: true, exclusive: true })
      })
    }
  }
```

| Schema | Stores | Editor |
|---|---|---|
| `v.ref("author")` | The document ID, `"doc_…"` | A document picker for authors |
| `v.ref()` | `{ type: "author", id: "doc_…" }` | A picker over every content type |
| `v.array(v.ref("category"))` | An array of IDs | A multi-picker |
| `v.ref("author", { where: { role: "staff" } })` | The document ID | A picker offering only staff |

- `defineConfig` type-checks targets: `v.ref("autor")` is an error naming the unknown type.
- Every write checks that referenced documents exist (`"Referenced document does not exist"`) and are of the right type.
- Deleting a referenced document fails with `CONFLICT`; its `data.references` lists who points at it (`documents.references` too), from any language, live copy or unpublished changes. The engine keeps an index of what each document points at, updated with every save, so this stays quick on big sites. Remove the references first, or pass `force: true` to `documents.delete` and leave them dangling (they expand to `null`).
- References point at a document, not a locale: queries resolve them in the query's locale.

## Rules for lists

Lists of references often have rules: no duplicates, only some documents allowed, an item in one list only. Three options declare them, so the editor's picker follows them and editors see a problem on the entry, not when they click Publish. Each is an issue like any other: the draft saves with it, and publishing is refused until it's fixed.

| Option | On | Rule | Picker |
|---|---|---|---|
| `unique: true` | Any `v.array` | No item twice in the list. References compare by document, files by asset, links by target, other items by value | Leaves out what the list already has |
| `where: { field: value }` | `v.ref("type", …)` | Only documents whose top-level fields have these values | Offers only matching documents |
| `exclusive: true` | A top-level `v.array(v.ref("type"))` | A document can be in this field on only one document of the collection | Shows where each document already is: "Packing: in Moving" |

### `where`

`where` has the same form as `when` (`vibe-cms docs schemas`): each key names a top-level field of the target, each value is the value it must have, or a list of values it may have (one of). Every key must hold. A field without a value counts as `false`, so `{ hasPage: false }` matches documents saved before the switch existed.

```ts
// Each region's list takes only towns in its states.
fl: v.object({ name: v.text(), towns: v.array(v.ref("serviceArea", { where: { state: ["FL"] } }), { unique: true }) }),
// Only service areas with a page of their own.
featuredArea: v.ref("serviceArea", { where: { hasPage: true } })
```

A reference is checked against the target as it is now, not as it was when the reference was made. That copy is the target's live copy (in the document's language, else the default one), or for a target never published, its unpublished changes. Nothing is stored about the match, so nothing goes stale:

- When a target stops matching (a town's state changes and is published), every document pointing at it gets an issue on that entry: in the editor when it's opened, in `documents.get`'s `issues` for agents, and on its next save or publish, which is refused until someone fixes the list. Its live copy stays as it was.
- When the target matches again, the issue goes away by itself.

`where` needs a target type, and compares only fields stored as one value: text, numbers, dates, switches, choices and references. `defineConfig` throws when it names a field the target doesn't have, or a value a switch, choice or literal can't hold.

### `exclusive`

```ts
// examples/schemas/src/references.ts
        // `exclusive`: a post can be in one series' list only. The list's order is the reading order.
        posts: v.array(v.ref("post"), { unique: true, exclusive: true })
```

A post already in one series' live list is an issue in any other series' list ("Already in “Getting started”"), named in the picker before it's added. What counts is published: unpublished changes don't take an item, so whichever series is published with it first has it, and the other can't be published until it lets go. The check runs again inside the publish itself, so two series published at the same moment can't both take a post: one publishes, the other is refused with the issue. A scheduled publish whose item was taken meanwhile is dropped, and the document shows why. Unpublishing or deleting a series lets go of its posts; restoring it from the trash is refused while another series has one of them live.

`exclusive` is for lists of references to one content type, as a top-level field; `defineConfig` throws otherwise. For "no two documents share a value" on text, use `unique` on a top-level text field (`vibe-cms docs schemas`).

## Expanding with `with`

Without `with`, a reference is just its stored ID. `with` replaces it with the referenced document (published, in the query's locale), and nests:

```ts
// examples/schemas/src/queries.ts
export async function postsWithAuthors(cms: Cms<typeof references>) {
  // `with` replaces the stored ID with the referenced document.
  const posts = await cms.query(post).findMany({ with: { author: true, categories: { with: { parent: true } } } });
  return posts.map(p => ({ title: p.title, by: p.author?.name, in: p.categories.map(c => c.parent?.name ?? c.name) }));
}
```

A single reference expands to the document or `null` (missing, or unpublished in a published read); an array of references expands to the documents that exist, in order. The result types follow: `p.author` is typed as an author. Forward expansions take only a nested `with`, and only top-level reference fields expand (not references inside objects or unions).

## Reverse references

On the target side, `with` can name the type that points at it, singular or plural: `posts` (or `post`) on an author finds posts whose top-level `v.ref("author")` fields (single or arrays) point at it, as a list. The options take `where`, `orderBy`, `limit` and their own `with`:

```ts
// examples/schemas/src/queries.ts
export async function authorWithPosts(cms: Cms<typeof references>, id: string) {
  // A reverse expansion is named after the type that points here: `posts` finds posts whose `author` is this one.
  return cms.query(author).findById(id, { with: { posts: { orderBy: [desc(meta.publishedAt)], limit: 5 } } });
}
```

When the type points here only through `exclusive` lists, its singular name finds the one document whose list has this one, or `null`, and is typed that way. The plural still returns a list:

```ts
// examples/schemas/src/queries.ts
export async function postWithSeries(cms: Cms<typeof references>, id: string) {
  // `series` lists posts with `exclusive`, so the singular name finds the one series this post is in, or null.
  const found = await cms.query(post).findById(id, { with: { series: { with: { posts: true } } } });
```

## Filtering by reference

A targeted reference is a string column, so `eq(post.author, authorId)` works; add `indexed: true` to fields you filter on often. For an array of references, use `has(post.categories, categoryId)`. See `vibe-cms docs queries`.

## In rich text

Links inside `richText()` can point at documents too (`{ to: { type, id } }`), with the same integrity checks. Queries fill in each one's `href` from the document's `url`, so `renderRichText` needs nothing else. See `vibe-cms docs rich-text` and `vibe-cms docs links`.
