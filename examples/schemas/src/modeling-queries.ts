import { and, asc, desc, eq, has, lte, type QueryClient } from "vibe-cms/query";
import config, { STATES } from "./modeling.ts";

type Cms = QueryClient<typeof config>;
const { business, footer, location, navigation, post, service, serviceCategory, tag, teamMember, testimonial } = config.schemas;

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
  // Categories come in the order editors dragged them into; `with` expands each one's services in its list's order.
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
  // An ordered collection: findMany returns it in the order editors dragged it into.
  return cms.query(teamMember).findMany();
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

/** Navigation links come back with their address: `href` is the linked page's, or the URL. */
export async function navigationLinks(cms: Cms) {
  const nav = await cms.query(navigation).findFirst();
  // A page that is unpublished or deleted has no address: leave the item out rather than link to `#`.
  return (nav?.items ?? []).flatMap(item => (item.link.href ? [{ label: item.label, href: item.link.href }] : []));
}

export async function footerColumns(cms: Cms) {
  return (await cms.query(footer).findFirst())?.columns ?? [];
}
