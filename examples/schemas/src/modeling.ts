import { defineConfig } from "vibe-cms";
import { pageSchema } from "vibe-cms/blocks";
import { image } from "vibe-cms/media";
import { richText } from "vibe-cms/rich-text";
import v from "vibe-cms/schema";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const STATES = ["CT", "MA", "NY", "RI"] as const;

// A link is a reference, never a path string. `v.ref("page")` follows the page when it moves.
const link = v.union([
  v.object({ kind: v.literal("page"), page: v.ref("page") }, { label: "Page on this site" }),
  v.object({ kind: v.literal("external"), url: v.text({ format: "url" }) }, { label: "Web address" })
]);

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

    // Services with categories: the category owns its list, so its order is the list's order.
    serviceCategory: {
      label: "Service categories",
      schema: v.object({
        name: v.text({ min: 1 }),
        summary: v.optional(v.text({ multiline: true })),
        services: v.array(v.ref("service"))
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

    // People and proof: one collection each, referenced where shown.
    teamMember: {
      title: "name",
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

    // Navigation and footer: singletons whose links are references.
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
