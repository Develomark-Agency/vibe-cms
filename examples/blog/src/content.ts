import { env } from "cloudflare:workers";
import { field } from "vibe-cms/preview";
import config from "../vibe-cms.config.ts";
import { vibe } from "./cms.ts";

export const cms = vibe.client(env);
export const { post, author, homepage } = config.schemas;
/** The site's pages: the collection that uses `pageSchema()`. */
export const page = config.pages;

export type Locale = typeof config.locales[number];

/** `?lang=fr` → `"fr"`, if it's one of the site's locales. */
export function localeFrom(url: URL): Locale | undefined {
  const lang = url.searchParams.get("lang");
  return config.locales.find(locale => locale === lang);
}

/** Name and accent from the editor's Site settings, tagline from the homepage content. */
export async function siteSettings() {
  const [site, home] = await Promise.all([vibe.site(env), cms.query(homepage).findFirst()]);
  // The tagline's mark for the preview's picker: the object it's on doesn't leave this function.
  // Queries return the link with its address; `href` is null while the page it points at isn't published.
  const cta = home?.cta?.link.href ? { label: home.cta.label, href: home.cta.link.href, field: field(home.cta, "label") } : null;
  return { title: site.name, accent: site.accent ?? "#c2410c", icon: site.icon?.url, tagline: home?.tagline, taglineField: field(home, "tagline"), cta };
}
