# Blocks

Pages built from blocks with `vibe-cms/blocks`: defining blocks, the page schema, block lists as fields, section IDs links can jump to, and rendering them with your own components.

Blocks are how editors build pages. A site has at most one pages collection: the one whose schema is `pageSchema()`. It can have any name (`page`, `pages`, `sitePages`), and every page editors manage is a document of it, each at its own `path`: `/` for the home page, `/about`, `/services/design`. Editors compose each page from blocks; the site renders them with its own components. A catch-all route renders them all (`vibe-cms docs astro` shows the routing). A site whose routes all live in code simply doesn't use `pageSchema()` and has no Pages area in the editor.

A block is a named object schema: `defineBlock` gives it a type, a label and icon for the editor's "Add block" menu, and its fields. It contains no rendering code, so it's safe in the config. Each block also gets a hidden `_key` from the CMS, which tells it apart from its neighbours across saves, so moving one shows as a move when publishing (`vibe-cms docs publishing`). A block can't have its own `type` or `_key` field.

```ts
// examples/schemas/src/presets.ts
// A block is a named object schema; the site renders it with its own component.
export const Callout = defineBlock({
  type: "callout",
  label: "Callout",
  icon: "megaphone",
  fields: {
    text: v.text({ multiline: true }),
    tone: v.enum(["info", "warning"])
  }
});
```

Use blocks in two ways:

```ts
// examples/schemas/src/presets.ts
        // A block list as a field of your own.
        sidebar: blocks([Callout], { max: 3 })
      })
    },
    // A page with a title, a unique `path`, a search description and blocks (built-ins plus yours).
    page: {
      title: "title",
      preview: "{path}",
      schema: pageSchema({ blocks: [Callout] })
    },
```

- `blocks([...], { label, description, min, max })` is a field: an array of a union told apart by each block's `type`. The editor gives it drag-to-reorder, insertion points and a searchable add menu.
- `pageSchema({ blocks })` is a whole content type: `title`, `path` (`format: "path"`, indexed, unique per locale), an optional search `description`, an optional `visibility` (see below), and `blocks` with the built-in blocks plus yours. Give its collection `preview: "{path}"`, so the editor's draft preview opens the page (`vibe-cms docs preview`).
- Using `pageSchema()` is what makes a collection the site's pages, not a field called `path`. `defineConfig` allows one such collection and throws, naming them, when two use it (a type error appears on each `schema:` line too); merge them, or give the extra ones their own schema and a `url` template. The collection is `config.pages` (typed with your blocks, absent without pages), shown first in the editor as **Pages**, and the one the engine uses for automatic redirects and search-engine hiding. A collection with a hand-made `path` field (`format: "path"`) is not pages: `defineConfig` warns about it once, since it needs a `url` for redirects.
- In the editor, a page's **Path** field suggests existing paths as you type (Tab completes, arrow keys choose, Esc closes) and checks the path under the field: taken by another page (live or in someone's unpublished changes), under an address another collection's `url` or `preview` template uses (`/posts/{slug}` claims what's under `/posts`; both block publishing; a `url` *function* claims nothing, since the CMS can't tell which addresses it returns), a redirect starting there (publishing pauses it while the page lives there), a redirect like `/blog/*` that would send the page's visitors elsewhere (it isn't paused, so the page can't be reached until the redirect changes), a parent that looks like a typo (with a one-click fix), or a new group. Messy input is tidied when you leave the field (`/Now Hiring/` → `/now-hiring`). **Browse** opens the Place page dialog: the site as columns, where you move and rename a page by clicking where it goes or typing its address. Groups (`/services` when only `/services/design` exists) come from the paths and are never stored. Agents and scripts get the same data from `pages.paths`.

Built-in blocks: Hero, Text (rich text), Image, Gallery, Call to action, Quote, Video, FAQ and Divider. They render as plain HTML in every adapter unless you pass your own component for their type; `vibe-cms/blocks/styles.css` styles them neutrally. Hero and Call to action buttons hold a link field (`href`: a page on the site or a URL, `vibe-cms docs links`); queries return it resolved, so a custom component renders `button.href.href`, which is null for a page that isn't published. Buttons saved as text before they were links read as links too. Every built-in but the Divider takes a Section ID with no default (see below), rendered as its `id`.

## Section IDs

Sites link to sections of pages: `/services/packing#estimate`, a "Get an estimate" button jumping to the form. Declare which blocks are sections with `anchor`:

```ts
// examples/schemas/src/sections.ts
// A section links can jump to: `anchor` is the ID it gets when editors leave its Section ID field empty.
export const EstimateRequest = defineBlock({
  type: "estimate-request",
  label: "Estimate request",
  icon: "inbox",
  anchor: "estimate",
  fields: { heading: v.text({ max: 80 }), intro: v.optional(v.text({ multiline: true })) }
});
```

- **The field.** A block with `anchor` gets an optional **Section ID** field (`anchor`, a slug), placed after its own fields, with the default as its placeholder. Editors leave it empty to use the default, or type another ID. `anchor: true` gives an ID with no default: the block has one only when an editor types it. Use a default for sections a page has one of (an estimate form, reviews, pricing) and `true` for ones it may have several of (a team, a text section). Blocks without `anchor` have no ID and can't be linked to. A block with `anchor` can't have its own field called `anchor`.
- **Rendering.** Queries, and so `findPage` and `<Blocks>`, give each block its ID as `anchor` in its props: the typed one, else the default, so components render `id={anchor}` without a helper. `BlockProps<typeof EstimateRequest>` types it as a `string` when there's a default, optional with `anchor: true`. What's stored is only what was typed.

```ts
// examples/schemas/src/sections.ts
/** Components receive the block's ID as `anchor`: typed, or the default. A block with a default always has one. */
export function estimateRequest({ anchor, heading, intro }: BlockProps<typeof EstimateRequest>) {
  return html`<section id="${anchor}"><h2>${heading}</h2>${intro && html`<p>${intro}</p>`}</section>`;
}
```

- **No two alike.** Two blocks on a page with one ID would send every link to the first, so publishing a page where two blocks resolve to the same ID is refused (two FAQ-style blocks both defaulting to `faq`). In the editor the clash shows on the second block's Section ID field as you type, the way a taken path does; drafts save with it, as with any issue. Every block on the page counts: blocks nested in other blocks, and every block list in the document (a page's `blocks` and a `sidebar`), since they render on one page.
- **Links pick real sections.** In a link field, and in rich text's link popover, the section of a page is chosen from that page's sections, by block and ID (`vibe-cms docs links`).
- **Renaming a linked section warns.** When other documents link to a section and an edit renames or removes it, the editor lists those links under the block's Section ID field and above the form, each opening the document it's in. Publishing still goes ahead, then names the links that no longer find their section. Links to a missing section go to the top of the page; give a section the old ID again, or change the links.

## Rendering

Look the page up by its URL path, then render its blocks with a map of block type → component. The map must cover every custom block type (a type error otherwise); built-ins are optional overrides.

```astro
---
import { findPage } from "vibe-cms/blocks";
import { Blocks } from "vibe-cms/blocks/astro";
import Callout from "../blocks/Callout.astro";
import config from "../../vibe-cms.config.ts";
import { cms } from "../content.ts";

const entry = await findPage(cms, config.pages, Astro.url.pathname);
if(!entry) return new Response(null, { status: 404 });
---
<Blocks blocks={entry.blocks} components={{ callout: Callout }} />
```

| Adapter | Import | Components |
|---|---|---|
| Astro | `vibe-cms/blocks/astro` | Any Astro-renderable component; interactive ones through a one-line wrapper with a `client:` directive |
| React | `vibe-cms/blocks/react` | React components; works as a Server Component |
| HTML | `vibe-cms/blocks/html` | `renderBlocks(blocks, { components: { callout: b => html\`…\` } })`, with an escaping `html` template |

Each component's props are the block's resolved fields, plus its Section ID as `anchor` for blocks declared with one (see below): type them with `BlockProps<typeof Callout>`. `findPage(cms, config.pages, pathname, { locale, drafts })` normalises the path (`/About/` → `/about`) and returns the published page or `null`.

### Astro

Astro, React, Vue and Svelte components mix freely in one map. For a block with state and handlers, map its type to a one-line Astro wrapper, because Astro only hydrates components written with a `client:` directive in a file:

```astro
---
import { PricingToggle } from "../components/PricingToggle";
---
<PricingToggle client:visible {...Astro.props} />
```

Astro's component types are loose, so `<Blocks>` checks which types the map covers but not each component's props.

### React

`<Blocks>` from `vibe-cms/blocks/react` uses no hooks, so it works as a Server Component: static blocks ship no JavaScript, and components marked `"use client"` hydrate with full state and handlers. Built-ins render inside a `display: contents` wrapper.

### Plain HTML

```ts
import { html, renderBlocks } from "vibe-cms/blocks/html";

renderBlocks(entry.blocks, {
  components: { testimonial: b => html`<blockquote>${b.quote}</blockquote><p>${b.name}</p>` }
});
```

`html` escapes everything you interpolate (`raw()` opts out, `url()` keeps links to safe schemes), so block content can't inject markup. Use this adapter for Workers, Vue or anything else. Pass `{ locale }` to `findPage` for translations, or `{ drafts: true }` from a trusted preview route.

## Custom blocks

Custom blocks are where a site's design meets its content. The built-ins cover generic sections; a custom block is a section of *this* site, with exactly the inputs its design needs and a component that renders it however the site likes. Anything a designer would draw as a reusable section is a good block: a pricing table, a feature grid, a team section, a logo strip, a booking widget, an event listing.

What a block can hold:

- **Any field type**: text, enums for variants (`layout: v.enum(["grid", "carousel"])`, `background: v.enum(["light", "dark"])`), numbers, booleans, nested objects and arrays of items (`v.array(v.object({ title, text, icon }))` for a feature grid), rich text (`richText()`).
- **Media**: `image()`, `video()` and `file()` fields, so every picture in the section comes from the media library and stays editable.
- **References to records**: `v.array(v.ref("testimonial"), { max: 6 })` lets an editor pick which testimonials a section shows, while the testimonials themselves live in their own collection and can appear on many pages. Expand them in the query with `with` (`vibe-cms docs references`).
- **Settings for a query**: a block can hold no records at all, just how to choose them (`count: v.number({ integer: true, min: 1, max: 12 })`, `category: v.optional(v.ref("category"))`), and its component queries the collection when it renders. "Latest posts" and "upcoming events" sections work this way and stay current without editing the page. Mark what the component renders from those records with `data-vibe-field={field(record, "title")}`, so clicking it in the editor's draft preview opens that record (`vibe-cms docs preview`); the block itself is picked without marks.
- **Interactivity**: the component is yours, so it can be a hydrated island (Astro `client:` directives through a wrapper), a React component with state, or a form posting to a plugin route.

```ts
// A section that shows upcoming events, chosen by settings rather than stored copies.
export const UpcomingEvents = defineBlock({
  type: "upcoming-events",
  label: "Upcoming events",
  icon: "calendar",
  description: "The next events from the Events collection",
  fields: {
    heading: v.text({ max: 80 }),
    count: v.number({ integer: true, min: 1, max: 12 }),
    background: v.enum(["light", "dark"])
  }
});
```

```astro
---
// src/blocks/UpcomingEvents.astro
import type { BlockProps } from "vibe-cms/blocks";
import { field } from "vibe-cms/preview";
import { asc, gte } from "vibe-cms/query";
import { cms, event } from "../content.ts";
import type { UpcomingEvents } from "../../vibe-cms.config.ts";

const { heading, count, background } = Astro.props as BlockProps<typeof UpcomingEvents>;
const events = await cms.query(event).findMany({
  where: gte(event.startsAt, new Date()),
  orderBy: [asc(event.startsAt)],
  limit: count
});
---
<section class={background}>
  <h2>{heading}</h2>
  {/* Each event is its own document: clicking its title in the draft preview opens that event. */}
  <ul>{events.map(e => <li data-vibe-field={field(e, "title")}><a href={`/events/${e.slug}`}>{e.title}</a></li>)}</ul>
</section>
```

### Hiding a page from search engines

Pages from `pageSchema()` have a **Search engines** field: *Show in search results* (the default) or *Hide from search results*. Once a hidden page is published, every response for its address carries `X-Robots-Tag: noindex, nofollow`. A change takes effect within a few seconds of publishing, and a page that is only a draft isn't hidden yet.

Hiding asks search engines not to list the page. It doesn't make it private: anyone with the link can open it, and a crawler that ignores the request can still read it. Keep hidden pages out of your sitemap, and don't also disallow them in `robots.txt`, or crawlers never see the header.

Any content type with a `visibility: v.optional(v.enum(["public", "noindex"]))` field works the same way, at the address `url` or `path` gives its documents (`vibe-cms docs redirects`). As with staging's header (`vibe-cms docs staging`), only pages your Worker renders get it: a page prerendered into the assets directory needs `"run_worker_first": true`.

Good blocks give editors choices that matter and leave the rest to the design: an enum of three approved backgrounds rather than a colour picker, a `max` on items where the layout stops working, a `description` on the block and its fields so editors know what each does. Blocks can also be used outside pages, as a `blocks([...])` field on any content type (a post body, a product's detail sections, a footer).
