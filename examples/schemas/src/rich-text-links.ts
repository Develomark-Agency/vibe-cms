import { renderRichText, type RichTextOutput } from "vibe-cms/rich-text";
import { inArray, type QueryClient } from "vibe-cms/query";
import config from "./modeling.ts";

type Cms = QueryClient<typeof config>;
const { page, post, service } = config.schemas;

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
