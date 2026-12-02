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
    { "kind": "link", "to": { "type": "post", "id": "doc_…" }, "anchor": "pricing", "children": [{ "kind": "text", "text": "launch post" }] }
  ] },
  { "kind": "list", "ordered": false, "items": [[{ "kind": "text", "text": "One" }]] },
  { "kind": "image", "asset": { "asset": "ast_…", "alt": "Diagram" } }
]
```

Blocks are `p`, `h` (levels 2-4), `quote`, `list` and `image`; inline nodes are `text` (marks: `bold`, `italic`, `underline`, `strike`, `code`), `link` (an `href`, or `to` a document with an optional `anchor`, a section ID without the `#`) and `var`, a site-wide variable (`{ "kind": "var", "key": "phone", "format": [...], "fallback": "…", "marks": [...] }`, also allowed inside a link). Queries return each `var` node as a `text` node holding the variable's value, so rendering needs nothing (`vibe-cms docs variables`). `{{` typed in rich text is just text. The schema pieces (`block`, `inline`, …) and types (`RichTextDoc`, `RichTextOutput`) are exported for building your own variants.

## Rendering

```ts
import { renderRichText, toPlainText } from "vibe-cms/rich-text";

const html = renderRichText(post.body);
const words = toPlainText(post.body).split(/\s+/).length;
```

- `renderRichText` escapes text, only keeps `http(s)`, `mailto`, `tel`, relative and `#` links, and renders images from the query's resolved asset URL.
- Links to documents use the `href` queries fill in (below). A link with none (to a document that isn't published) renders as its text, with no `<a>`. In development, `renderRichText` warns once when it meets one, since rich text that didn't come from a query has no `href`s at all.
- `toPlainText` is for excerpts, search and word counts; it works in plugins on stored drafts too.
- `vibe-cms/rich-text/render` exports just the renderers, without the editor widget's descriptor.

Inject the HTML with your framework's raw-HTML mechanism (Astro's `set:html`, React's `dangerouslySetInnerHTML`).

## Links to documents

A link stores the document's type and ID, not its address, so it survives the page moving, and the document can't be deleted while linked. Queries work the address out from the document's collection `url` (`vibe-cms docs config`) and return it on the node: `{ kind: "link", to, anchor, href: "/blog/launch#pricing", children }`. A link to a document that isn't published (a draft, or one that was deleted) comes back without `href`. Draft reads, like the editor's preview, give the address the document will have.

So rendering needs nothing but the query's result: see `vibe-cms docs links` for how addresses are worked out, the editor's link picker (rich text's link button uses it too), and `cms.urlOf`.

`linkTo` is an optional override, for addresses the CMS can't work out (a collection with no `url`, a route elsewhere). It gets `{ type, id }` and returns the URL, or null to use the `href` from the query; a link's section is added to what it returns:

```ts
const html = renderRichText(post.body, { linkTo: ref => (ref.type === "product" ? `https://shop.example.com/p/${ref.id}` : null) });
```
