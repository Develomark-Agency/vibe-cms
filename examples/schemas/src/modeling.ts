import { defineConfig } from "vibe-cms";
import { pageSchema } from "vibe-cms/blocks";
import { image } from "vibe-cms/media";
import { richText } from "vibe-cms/rich-text";
import v from "vibe-cms/schema";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const STATES = ["CT", "MA", "NY", "RI"] as const;

// A link is a link field, never a path string: it follows the page when it moves, and queries return its address.
const link = v.link({ external: true });

export default defineConfig({
  // A value repeated across content: set once on the Variables page, used as {{phone}} anywhere.
  variables: {
    phone: v.text({ label: "Phone" }),
    email: v.text({ format: "email" }),
    rating: v.object({ average: v.number({ min: 0, max: 5 }), count: v.number({ integer: true }) })
  },
  collections: {
    page: { title: "title", preview: "{path}", schema: pageSchema() },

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

    // Service areas: each town either has its own page or is only listed on a map. The page fields apply only
    // when `hasPage` is on: hidden otherwise, not validated (so `body` can be required) and never published.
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
  }
});
