# Modeling content

How to choose fields and content types for a site: which kind of data takes which field, the mistakes that cost a migration later, and worked models for the content most business sites share.

The guides explain every field type (`vibe-cms docs schemas`). This one is about choosing between them. Content types are code, and changing them after the site has content means migrating that content (`vibe-cms docs schema-changes`), so get the model right before you import or seed anything.

A good model has one place for each fact. Editors change a fact in that place, and every page that shows it follows.

## This data, that field

| Data | Use |
|---|---|
| A link the page renders (a button, a menu item, "read more") | `v.link()`, with `external: true` where it may go to another site, or a rich text link. Never a path string, and never a union of a reference and a URL. |
| A relationship the page renders as data (a post's author, a service's category) | `v.ref()`. |
| A fixed set of choices the code relies on (a state, a status, a day of the week) | `v.enum` with `labels`, defined once and shared. |
| A set of choices editors manage (categories, tags, locations) | A collection, referenced with `v.ref()`. |
| Editor-controlled order of a whole collection (categories, team members, FAQs) | `ordered: true` on the collection: editors drag its documents into order, and that's how `findMany` returns them. Never a number field. |
| Editor-controlled order within one parent (a category's services, a menu's items) | A `v.array(v.ref(...))` list on the owner: the parent document, or a singleton. |
| A value repeated across content (phone, prices, rating) | A variable (`vibe-cms docs variables`). |
| A value worked out from other fields | Don't store it. Work it out where it's used, or keep it in a `readOnly` field that a plugin fills. |
| Contact details, socials, hours, payment methods | One settings singleton, structured: an object per address, a list of objects per set of hours. Not one free-text box. |
| Copy the site shows (headlines, button labels, the brand name) | Content or settings. Not strings in components. |
| One thing that exists once (navigation, footer, business profile) | A collection with `singleton: true`. |
| A page editors compose and give a URL | The one `pageSchema()` collection (`vibe-cms docs blocks`). |
| A section of a page links jump to (`/services/packing#estimate`) | `defineBlock({ anchor: "estimate" })` on the block, or `anchor: true` for one with no default ID (`vibe-cms docs blocks`). Never an `anchor` text field of your own. |
| Anything with a URL that isn't a page (service, post, location) | A collection with a `url` template, so redirects know where it lives. |

## Anti-patterns

Each of these has been built, shipped and migrated away from. What goes wrong comes first, then the fix.

### An internal link stored as a path string

`href: v.text()` holding `"/services/cleaning"`. When the page moves or is renamed, every link to it breaks, and nothing says which ones. Use a link field: `v.link()`, or `v.link({ external: true })` where it may also go to another site. It stores the document, queries return its current address as `href`, and a page something still links to can't be deleted. Rich text links to documents work the same way (`vibe-cms docs links`).

### A link built from a union of a reference and a URL

`v.union([v.object({ kind: v.literal("page"), page: v.ref("page") }), v.object({ kind: v.literal("external"), url: v.text() })])`, plus a loader that queries every page, service and post to map IDs to paths. It can't be limited to some collections without one variant each, the editor shows it as a form (a kind dropdown, then a picker or a text box), and every site rewrites the loader. `v.link({ to: ["page", "service"], external: true })` is one field with one picker, and comes back with its address. Seed scripts turn paths into links with `cms.linkFor("/services/cleaning")`.

### Section IDs as a field of your own

An `anchor: v.optional(v.text({ format: "slug" }))` on every block, a table of default IDs per block type and a helper each component calls to pick one, a plugin refusing pages where two blocks share an ID, and a free-text section on links. A typo or a renamed section silently breaks the jump. Declare `anchor` on `defineBlock` instead: the block gets a Section ID field with its default, components receive the ID as `anchor`, duplicate IDs can't be published, links choose from the page's real sections, and renaming a linked section warns the editor (`vibe-cms docs blocks`).

Existing blocks with their own `anchor` field keep working while you move them over: links can still choose their IDs, and they aren't checked for duplicates or filled in. Moving a block to `defineBlock({ anchor })` keeps its stored IDs, since the Section ID field has the same key; drop your own field from `fields` when you do.

### Hand-typed order numbers

`order: v.number()`, with editors typing 1, 2, 3. Numbers collide, leave gaps and need renumbering when something is inserted. To order a whole collection, set `ordered: true` on it: editors drag its documents into order in the editor, new ones go to the end, and `findMany` returns them in that order (`vibe-cms docs config`). To order things within one parent, let the owner hold the order: a category has `services: v.array(v.ref("service"))`, a navigation singleton has `items`. The list is the order, and `with` returns the items in it.

A singleton holding a reference list of a whole collection (`categoryOrder: { categories: v.array(v.ref("serviceCategory")) }`) used to stand in for `ordered: true`. It's a separate document editors have to find, and new documents aren't in it until someone adds them. Use `ordered: true` instead.

### A parent and child guessed from path prefixes, or anything matched by its text

Treating `/services/cleaning` as a child of `/services` by splitting the path. It breaks as soon as a page is renamed, and the "parent" might not exist. Matching a heading's text to a link target has the same problem: change the words and the link is dead. Make the relationship a field: `parent: v.optional(v.ref("page"))`, or better, the list on the parent (`children: v.array(v.ref("page"))`).

### Free text where an enum or reference fits

A state typed as "CT", "Ct." or "Connecticut" can't be filtered, grouped or sorted. A `v.enum` with `labels` stores one value and shows the readable name. If editors need to add choices, make it a collection instead.

### The same fact stored more than once

Opening hours typed into the footer, the contact page and the business profile. FAQs kept as a collection *and* as inline arrays on service pages. A `region` field next to the `state` that determines it. Each copy goes stale on its own. Keep the fact in one place and reference it, use a variable for short values, and work out derived values where they're used.

### Two fields that can contradict each other

`hasPage: false` next to filled-in page content, or `endDate` earlier than `startDate`. The model allows a state that means nothing. The usual fix is `when`: the page fields apply only when `hasPage` is on (`body: richText({ min: 1, when: { hasPage: true } })`), so they're hidden otherwise, not validated and never published (see Service areas below, and `vibe-cms docs schemas`). When the two cases are genuinely different shapes, make the second field's existence the first instead: `page: v.optional(v.object({…}))` is a page when present and not when absent, or a `v.union` with one variant per case. Rules across fields that `when` can't say, like the dates, belong in a plugin's `content.beforeWrite`.

### Choice labels copied into components

A list of options (`["Weekly", "Monthly"]`) in the schema, and the same strings again in a React component to show them. Define the values once, in a constant the schema and the component both import (like `STATES` below), or make the choices a collection and render what the query returns.

### Copy, the brand name and links hardcoded in components

`<h1>Welcome to Acme Plumbing</h1>` in a template. The next rebrand is a code change and a deploy. Put what the site says in content or settings. The brand name is `{{global.site.name}}` or a field on the business profile, and links are link fields.

## Worked examples

Most business sites share the same concepts, whatever the industry. These models cover them. Each has the config, how a page reads it and what it avoids. All of them are one config, checked by the type checker: `examples/schemas/src/modeling.ts`, read by `examples/schemas/src/modeling-queries.ts`. Take the parts you need.

### Business profile

A settings singleton for the structured facts, and variables for short values that appear inside text.

```ts
// examples/schemas/src/modeling.ts
  // A value repeated across content: set once on the Variables page, used as {{phone}} anywhere.
  variables: {
    phone: v.text({ label: "Phone" }),
    email: v.text({ format: "email" }),
    rating: v.object({ average: v.number({ min: 0, max: 5 }), count: v.number({ integer: true }) })
  },
```

```ts
// examples/schemas/src/modeling.ts
    // Business profile: one structured document, read by every page that needs it.
    business: {
      singleton: true,
      label: "Business profile",
      schema: v.object({
        legalName: v.text(),
        tagline: v.optional(v.text()),
        address: v.object({ line1: v.text(), city: v.text(), state: v.enum(STATES), postcode: v.text() }),
        hours: v.array(v.object({
          day: v.enum(DAYS, { labels: { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" } }),
          opens: v.text({ pattern: "^\\d{2}:\\d{2}$" }),
          closes: v.text({ pattern: "^\\d{2}:\\d{2}$" })
        })),
        socials: v.array(v.object({ network: v.enum(["facebook", "instagram", "linkedin", "x", "youtube"]), url: v.text({ format: "url" }) })),
        paymentMethods: v.array(v.enum(["cash", "card", "check", "transfer"]))
      })
    },
```

Pages read the profile with one query:

```ts
// examples/schemas/src/modeling-queries.ts
}

export async function businessProfile(cms: Cms) {
  // A singleton is read with findFirst().
```

Text anywhere can say `Call {{phone}}` and the editor shows a chip that follows the variable.

Avoids: hours as one free-text box (they're a list of day, opens and closes, so a page can show "Open now" or group days); the phone number retyped on every page; payment methods and socials as unvalidated text (they're enums and URLs).

### Services with categories

Categories are dragged into order (`ordered: true`). A category owns its member list, and so its order. A service doesn't point back at its category: a service belongs to one category, and the category's list is the only place that says so. `exclusive` makes that a rule: a service already in one category's list can't be published in another's, and the picker shows where each one is ("Packing: in Moving"). `unique` keeps a service from being listed twice.

```ts
// examples/schemas/src/modeling.ts
    // Services with categories: editors drag the categories into order (`ordered: true`), and each
    // category owns its list of services, so their order within it is the list's order.
    serviceCategory: {
      label: "Service categories",
      ordered: true,
      schema: v.object({
        name: v.text({ min: 1 }),
        summary: v.optional(v.text({ multiline: true })),
        // `unique`: a service once per list. `exclusive`: a service in one category's list only.
        services: v.array(v.ref("service"), { unique: true, exclusive: true })
      })
    },
    service: {
      url: "/services/{slug}",
      schema: v.object({
        name: v.text({ min: 1 }),
        slug: v.text({ format: "slug", unique: true, indexed: true }),
        summary: v.text({ multiline: true, max: 280 }),
        body: richText(),
        photo: v.optional(image()),
        faqs: v.array(v.ref("faq"))
      })
    },
    faq: {
      title: "question",
      schema: v.object({ question: v.text(), answer: richText({ toolbar: "minimal" }) })
    },
```

A category page lists its services in the editors' order, and a service page finds its one category with `with`:

```ts
// examples/schemas/src/modeling-queries.ts
}

export async function servicesByCategory(cms: Cms) {
  // Categories come in the order editors dragged them into; `with` expands each one's services in its list's order.
  return cms.query(serviceCategory).findMany({ with: { services: true } });
}

export async function serviceWithFaqs(cms: Cms, slug: string) {
  // `serviceCategory` (singular) is the one category whose `exclusive` list has this service, or null.
  const found = await cms.query(service).findFirst({ where: eq(service.slug, slug), with: { faqs: true, serviceCategory: true } });
  if(!found) return null;
  const reviews = await cms.query(testimonial).findMany({ where: eq(testimonial.service, found.id) });
  return { service: found, category: found.serviceCategory, reviews };
}
```

Avoids: a `category` text field on the service; an `order` number on both; a singleton listing the categories to order them; FAQs typed again on every service (they're one collection, referenced); a plugin that refuses a service two categories list (`exclusive` does it, atomically with the publish).

### Locations and service areas

A state is an enum, the region comes from the state, and a location's own page is an optional object.

```ts
// examples/schemas/src/modeling.ts
    // Locations: an enum for the state, an optional page object for the location's own page.
    location: {
      url: "/locations/{slug}",
      schema: v.object({
        name: v.text({ min: 1 }),
        slug: v.text({ format: "slug", unique: true, indexed: true }),
        state: v.enum(STATES, { labels: { CT: "Connecticut", MA: "Massachusetts", NY: "New York", RI: "Rhode Island" }, indexed: true }),
        serves: v.array(v.text(), { label: "Towns served" }),
        // Present means the location has a page. There is no `hasPage` flag to contradict it.
        page: v.optional(v.object({ headline: v.text(), body: richText(), photo: v.optional(image()) }))
      })
    },
```

```ts
// examples/schemas/src/modeling-queries.ts
// The region is worked out from the state, not stored next to it.
const REGION: Record<(typeof STATES)[number], string> = { CT: "New England", MA: "New England", RI: "New England", NY: "Mid-Atlantic" };
export function regionOf(state: (typeof STATES)[number]): string {
```

```ts
// examples/schemas/src/modeling-queries.ts
}

export async function locationsInState(cms: Cms, state: (typeof STATES)[number]) {
```

Avoids: free-text states; a stored `region` that can disagree with the state (if you need to filter by region, have a plugin fill a `readOnly` field: `vibe-cms docs server-hooks`, or keep a list per region as in the service map below); `hasPage` next to page content. The location's page exists when `page` does, and its address comes from the `url` template.

### Service areas with or without a page

When the page content is a handful of fields on the same record, a `hasPage` switch with `when` on each page field keeps the data flat and the editor simple.

```ts
// examples/schemas/src/modeling.ts
    serviceArea: {
      url: "/areas/{slug}",
      schema: v.object({
        name: v.text({ min: 1 }),
        slug: v.text({ format: "slug", unique: true, indexed: true }),
        hasPage: v.boolean({ label: "Has a page" }),
        heading: v.optional(v.text({ label: "Page heading", when: { hasPage: true } })),
        body: richText({ label: "Page text", min: 1, when: { hasPage: true } }),
        faqs: v.array(v.ref("faq"), { label: "FAQs", when: { hasPage: true } })
      })
    },
```

Avoids: a plugin refusing "map-only town with page text" or "page without text"; optional page text that should be required. With `hasPage` off the fields are hidden, their values stay in the draft, and the published copy leaves them out, so queries for a map-only town return no `body` (its type is optional).

### A service map: lists by region

Editors order the locations of each region themselves, so each region is a list on a singleton. `where` lets a list take only locations in its region's states, and `featured` only service areas with a page:

```ts
// examples/schemas/src/modeling.ts
    // Where the business works: a list per region, each taking only locations in that region's states (`where`),
    // and featured areas only from those with a page. A location whose state changes is flagged in its old list.
    serviceMap: {
      singleton: true,
      label: "Service map",
      schema: v.object({
        newEngland: v.array(v.ref("location", { where: { state: ["CT", "MA", "RI"] } }), { unique: true }),
        midAtlantic: v.array(v.ref("location", { where: { state: ["NY"] } }), { unique: true }),
        featured: v.array(v.ref("serviceArea", { where: { hasPage: true } }), { unique: true, label: "Featured areas" })
      })
    },
```

Each region's picker offers only its own locations, and one already in the list isn't offered again. When a location's state changes, the map shows the problem on that entry and can't be published until someone moves it. The live map stays as it was meanwhile.

```ts
// examples/schemas/src/modeling-queries.ts
export async function serviceMapRegions(cms: Cms) {
  // Each list holds only its region's locations, in the editors' order.
  const map = await cms.query(serviceMap).findFirst({ with: { newEngland: true, midAtlantic: true } });
```

Avoids: a plugin that refuses a town under the wrong region, a duplicate town, or a town whose state change moves it out of its list; a `region` field stored next to the state.

### Team members, testimonials and FAQs

One collection for each, referenced where they're shown.

```ts
// examples/schemas/src/modeling.ts
    faq: {
      title: "question",
      schema: v.object({ question: v.text(), answer: richText({ toolbar: "minimal" }) })
    },
```

```ts
// examples/schemas/src/modeling.ts
    // People and proof: one collection each, referenced where shown.
    teamMember: {
      title: "name",
      ordered: true,
      schema: v.object({ name: v.text(), role: v.text(), photo: v.optional(image()), bio: v.optional(richText()) })
    },
    testimonial: {
      title: "author",
      schema: v.object({
        quote: v.text({ multiline: true }),
        author: v.text(),
        rating: v.optional(v.number({ integer: true, min: 1, max: 5 })),
        service: v.optional(v.ref("service"))
      })
    },
```

A block or page that shows chosen people holds `v.array(v.ref("teamMember"))`, so editors pick and order them there. Pages that show everyone query the collection, which is `ordered: true` so editors drag the whole team into order:

```ts
// examples/schemas/src/modeling-queries.ts
}

export async function team(cms: Cms) {
  // An ordered collection: findMany returns it in the order editors dragged it into.
  return cms.query(teamMember).findMany();
}
```

Avoids: team members written as a block of text; testimonials copied between pages; FAQs both as a collection and inline arrays; a testimonial's service as a typed name (it's a reference).

### Blog posts with tags

Tags are documents, so "News", "news" and "New" can't become three tags.

```ts
// examples/schemas/src/modeling.ts
    // Blog: tags are documents, so a typo can't make a second tag.
    tag: { schema: v.object({ name: v.text({ min: 1 }), slug: v.text({ format: "slug", unique: true }) }) },
    post: {
      url: "/blog/{slug}",
      schema: v.object({
        title: v.text({ min: 1 }),
        slug: v.text({ format: "slug", unique: true, indexed: true }),
        publishedAt: v.date({ indexed: true }),
        body: richText(),
        tags: v.array(v.ref("tag"))
      })
    },
```

```ts
// examples/schemas/src/modeling-queries.ts
}

export async function postsWithTag(cms: Cms, tagSlug: string) {
  const found = await cms.query(tag).findFirst({ where: eq(tag.slug, tagSlug) });
  if(!found) return [];
  return cms.query(post).findMany({
    where: and(has(post.tags, found.id), lte(post.publishedAt, new Date())),
    orderBy: [desc(post.publishedAt)],
    with: { tags: true }
```

Avoids: tags as `v.array(v.text())`, which can't be renamed in one place or listed with their own pages; `/blog/{slug}` kept in components instead of the `url` template.

### Navigation and footer

Singletons whose links are link fields.

```ts
// examples/schemas/src/modeling.ts
// A link is a link field, never a path string: it follows the page when it moves, and queries return its address.
const link = v.link({ external: true });
```

```ts
// examples/schemas/src/modeling.ts
    // Navigation and footer: singletons whose links are link fields.
    navigation: {
      singleton: true,
      schema: v.object({ items: v.array(v.object({ label: v.text(), link })) })
    },
    footer: {
      singleton: true,
      schema: v.object({
        columns: v.array(v.object({ heading: v.text(), links: v.array(v.object({ label: v.text(), link })) })),
        legal: v.optional(v.text({ multiline: true }))
      })
    }
```

Queries return each link with its address, wherever it's nested, so the layout needs no lookups:

```ts
// examples/schemas/src/modeling-queries.ts
/** Navigation links come back with their address: `href` is the linked page's, or the URL. */
export async function navigationLinks(cms: Cms) {
  const nav = await cms.query(navigation).findFirst();
  // A page that is unpublished or deleted has no address: leave the item out rather than link to `#`.
  return (nav?.items ?? []).flatMap(item => (item.link.href ? [{ label: item.label, href: item.link.href }] : []));
}
```

Avoids: links as path strings that break when a page moves; a union of a page reference and a URL with a loader to look paths up; a link to a page nobody can reach (an unpublished page drops out instead of rendering `#`); labels and link lists hardcoded in the layout.

## Review before seeding

Before you import or seed content, check the model against this guide:

- Every link the site renders is a link field (or a rich text link), and every relationship between documents a reference: never a path or a title.
- Every choice the code relies on is an enum, and every choice editors manage is a collection.
- Nothing is stored twice, and nothing is stored that can be worked out.
- No two fields can contradict each other.
- Order is `ordered: true` for a whole collection, or a list on the owner within one parent; never a number field.
- Anything repeated across the site is a variable or a settings field.
- Nothing the site says is hardcoded in a component.
- Every collection with its own page has a `url` template.

Seeding fills the model with content, and every later change to the model has to migrate that content: renaming or retyping a field, splitting a text field into a reference, or turning an array of strings into references. `vibe-cms docs schema-changes` covers each case, and a backfill script is the way out when it can't be avoided. It's cheaper to fix the model first.
