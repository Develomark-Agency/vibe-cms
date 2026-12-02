# Rich text

The `richText()` field from `vibe-cms/rich-text`: what it stores, its editor options, and rendering it to HTML or plain text.

```ts
// examples/schemas/src/presets.ts
    post: {
      schema: v.object({
        title: v.text(),
        // Rich text is an array of blocks and inline nodes, edited with a Tiptap widget.
        body: richText(),
        teaser: v.optional(richText({ toolbar: "minimal" })),
        // A block list as a field of your own.
```

`richText(options)` is an ordinary `v.array` of block nodes with a Tiptap editor as its widget, so drafts, validation, versions, translations and queries need nothing special.

| Option | What |
|---|---|
| `toolbar` | `"full"` (default): marks, links, headings, lists, quotes and images. `"minimal"`: marks and links only. |
| `placeholder` | Shown in an empty editor |
| `label`, `description` | As on any field |

## What's stored

```json
[
  { "kind": "h", "level": 2, "children": [{ "kind": "text", "text": "Hello" }] },
  { "kind": "p", "children": [
    { "kind": "text", "text": "Read the ", "marks": ["bold"] },
    { "kind": "link", "to": { "type": "post", "id": "doc_…" }, "children": [{ "kind": "text", "text": "launch post" }] }
  ] },
  { "kind": "list", "ordered": false, "items": [[{ "kind": "text", "text": "One" }]] },
  { "kind": "image", "asset": { "asset": "ast_…", "alt": "Diagram" } }
]
```

Blocks are `p`, `h` (levels 2-4), `quote`, `list` and `image`; inline nodes are `text` (marks: `bold`, `italic`, `underline`, `strike`, `code`), `link` (an `href`, or `to` a document) and `var`, a site-wide variable (`{ "kind": "var", "key": "phone", "format": [...], "fallback": "…", "marks": [...] }`, also allowed inside a link). Queries return each `var` node as a `text` node holding the variable's value, so rendering needs nothing (`vibe-cms docs variables`). `{{` typed in rich text is just text. The schema pieces (`block`, `inline`, …) and types (`RichTextDoc`, `RichTextOutput`) are exported for building your own variants.

## Rendering

```ts
import { renderRichText, toPlainText } from "vibe-cms/rich-text";

const html = renderRichText(post.body, { linkTo });
const words = toPlainText(post.body).split(/\s+/).length;
```

- `renderRichText` escapes text, only keeps `http(s)`, `mailto`, `tel`, relative and `#` links, and renders images from the query's resolved asset URL.
- `linkTo` turns links to documents into URLs. **Without it, document links render as `#type-id` placeholders** (`#post-doc_…`) and go nowhere. In development, `renderRichText` warns once in the console when it meets one.
- `toPlainText` is for excerpts, search and word counts; it works in plugins on stored drafts too.
- `vibe-cms/rich-text/render` exports just the renderers, without the editor widget's descriptor.

Inject the HTML with your framework's raw-HTML mechanism (Astro's `set:html`, React's `dangerouslySetInnerHTML`).

## Links to documents

A link stores the document's type and ID, not its address, so it survives the page moving. `linkTo` must be synchronous, so look the documents up first. Collect the document links in the text, fetch them in one batched query, and build each URL the way the site's routes do (the same addresses as the collections' `url` settings, `vibe-cms docs config`):

```ts
// examples/schemas/src/rich-text-links.ts
/** Every document the text links to. Links are `{ kind: "link", to: { type, id } }` nodes, in paragraphs, headings, quotes and lists. */
function linkedDocuments(body: RichTextOutput): Array<{ type: string, id: string }> {
  const inlines = body.flatMap(block => {
    if(block.kind === "list") return block.items.flat();
    return block.kind === "image" ? [] : block.children;
  });
  return inlines.flatMap(node => (node.kind === "link" && node.to ? [node.to] : []));
}

/** Renders rich text with every document link turned into its real URL. */
export async function renderBody(cms: Cms, body: RichTextOutput): Promise<string> {
  const linked = linkedDocuments(body);
  function idsOf(type: string): string[] {
    return linked.filter(ref => ref.type === type).map(ref => ref.id);
  }

  // One round trip for all the documents the text links to.
  const [posts, services, pages] = await cms.batch([
    cms.query(post).findMany({ where: inArray(post.id, idsOf("post")) }),
    cms.query(service).findMany({ where: inArray(service.id, idsOf("service")) }),
    cms.query(page).findMany({ where: inArray(page.id, idsOf("page")) })
  ]);

  // The same addresses as the collections' `url` settings. Keep them in one place, next to the routes.
  const urls = new Map<string, string>([
    ...posts.map(doc => [doc.id, `/blog/${doc.slug}`] as const),
    ...services.map(doc => [doc.id, `/services/${doc.slug}`] as const),
    ...pages.map(doc => [doc.id, doc.path] as const)
  ]);

  // A link to a document that is unpublished or deleted has no URL: send it somewhere safe, never to `#`.
  return renderRichText(body, { linkTo: ref => urls.get(ref.id) ?? "/" });
}
```

Routes use slugs and paths, so build URLs from those: `/${ref.type}s/${ref.id}` is a route no site has. A page looks like `renderBody(cms, entry.body)` in place of `renderRichText(entry.body)`.

A link to a document that isn't published (a draft, or one that was deleted) has no URL in the lookup. The example sends it to `/`: choose what your site does, but don't leave the `#` placeholder.
