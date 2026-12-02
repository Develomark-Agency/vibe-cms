import { and, asc, desc, eq, has, inArray, lte, type QueryClient } from "vibe-cms/query";
import config, { STATES } from "./modeling.ts";

type Cms = QueryClient<typeof config>;
const { business, footer, location, navigation, page, post, service, serviceCategory, tag, teamMember, testimonial } = config.schemas;

// The region is worked out from the state, not stored next to it.
const REGION: Record<(typeof STATES)[number], string> = { CT: "New England", MA: "New England", RI: "New England", NY: "Mid-Atlantic" };
export function regionOf(state: (typeof STATES)[number]): string {
  return REGION[state];
}

export async function businessProfile(cms: Cms) {
  // A singleton is read with findFirst().
  return cms.query(business).findFirst();
}

export async function servicesByCategory(cms: Cms) {
  // `with` expands the category's references, in the order editors put them in.
  return cms.query(serviceCategory).findMany({ with: { services: true } });
}

export async function serviceWithFaqs(cms: Cms, slug: string) {
  const found = await cms.query(service).findFirst({ where: eq(service.slug, slug), with: { faqs: true } });
  if(!found) return null;
  const [category, reviews] = await cms.batch([
    // Which category lists this service: filter on the array of references.
    cms.query(serviceCategory).findFirst({ where: has(serviceCategory.services, found.id) }),
    cms.query(testimonial).findMany({ where: eq(testimonial.service, found.id) })
  ]);
  return { service: found, category, reviews };
}

export async function locationsInState(cms: Cms, state: (typeof STATES)[number]) {
  return cms.query(location).findMany({ where: eq(location.state, state), orderBy: [asc(location.name)] });
}

export async function team(cms: Cms) {
  return cms.query(teamMember).findMany({ orderBy: [asc(teamMember.name)] });
}

export async function postsWithTag(cms: Cms, tagSlug: string) {
  const found = await cms.query(tag).findFirst({ where: eq(tag.slug, tagSlug) });
  if(!found) return [];
  return cms.query(post).findMany({
    where: and(has(post.tags, found.id), lte(post.publishedAt, new Date())),
    orderBy: [desc(post.publishedAt)],
    with: { tags: true }
  });
}

/** Navigation links are references nested in objects, which `with` doesn't expand: resolve them in one query. */
export async function navigationLinks(cms: Cms) {
  const nav = await cms.query(navigation).findFirst();
  const items = nav?.items ?? [];
  const ids = items.flatMap(item => (item.link.kind === "page" ? [item.link.page] : []));
  const pages = await cms.query(page).findMany({ where: inArray(page.id, ids) });
  const paths = new Map(pages.map(p => [p.id, p.path]));
  return items.flatMap(item => {
    const href = item.link.kind === "page" ? paths.get(item.link.page) : item.link.url;
    // A page that is unpublished or deleted has no path: leave the item out rather than link to `#`.
    return href ? [{ label: item.label, href }] : [];
  });
}

export async function footerColumns(cms: Cms) {
  return (await cms.query(footer).findFirst())?.columns ?? [];
}
