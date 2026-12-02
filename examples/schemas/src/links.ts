import { defineConfig } from "vibe-cms";
import { pageSchema } from "vibe-cms/blocks";
import { renderRichText, richText, type RichTextOutput } from "vibe-cms/rich-text";
import { eq, type QueryClient } from "vibe-cms/query";
import v from "vibe-cms/schema";

const config = defineConfig({
  collections: {
    // Each collection's `url` is where its documents live: links to them resolve from it.
    page: { title: "title", schema: pageSchema() },
    service: {
      title: "name",
      url: "/services/{slug}",
      schema: v.object({ name: v.text(), slug: v.text({ format: "slug" }), body: richText() })
    },
    post: {
      title: "title",
      url: "/blog/{slug}",
      schema: v.object({ title: v.text(), slug: v.text({ format: "slug" }), body: richText() })
    },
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
  }
});

export default config;

type Cms = QueryClient<typeof config>;
const { settings, service } = config.schemas;

/** Queries return each link with its address: `{ to, anchor, href }`, or `{ href }` for a URL. */
export async function callToAction(cms: Cms) {
  const site = await cms.query(settings).findFirst();
  // `href` is null when the page isn't published (or was deleted): leave the button out rather than link to `#`.
  return site?.cta.link.href ? { label: site.cta.label, href: site.cta.link.href } : null;
}

/** Rich text links to documents come back with their `href` too, so rendering needs no lookups. */
export async function serviceBody(cms: Cms, slug: string): Promise<string> {
  const entry = await cms.query(service).findFirst({ where: eq(service.slug, slug) });
  return renderRichText(entry?.body as RichTextOutput | undefined);
}

/** Code holding a bare reference asks for its address. */
export async function serviceUrl(cms: Cms, id: string) {
  return cms.urlOf({ type: "service", id });
}

/** Seed scripts and HTML imports turn the paths they find into links. */
export async function linkFromImport(cms: Cms, href: string) {
  // A path on the site becomes a link to the document there, so it follows the page from now on.
  // Anything else (another site, or a path no document has yet) stays a URL.
  return (await cms.linkFor(href)) ?? { href };
}
