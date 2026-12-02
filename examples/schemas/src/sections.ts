import { defineConfig } from "vibe-cms";
import { defineBlock, findPage, pageSchema, type BlockProps } from "vibe-cms/blocks";
import { html, renderBlocks } from "vibe-cms/blocks/html";
import type { QueryClient } from "vibe-cms/query";
import v from "vibe-cms/schema";

// A section links can jump to: `anchor` is the ID it gets when editors leave its Section ID field empty.
export const EstimateRequest = defineBlock({
  type: "estimate-request",
  label: "Estimate request",
  icon: "inbox",
  anchor: "estimate",
  fields: { heading: v.text({ max: 80 }), intro: v.optional(v.text({ multiline: true })) }
});

export const Reviews = defineBlock({
  type: "reviews",
  label: "Reviews",
  icon: "star",
  anchor: "reviews",
  fields: { heading: v.text({ max: 80 }), reviews: v.array(v.ref("review"), { max: 6 }) }
});

// `anchor: true`: an ID only when an editor types one, for sections a page often has several of.
export const Team = defineBlock({
  type: "team",
  label: "Team",
  icon: "users",
  anchor: true,
  fields: { heading: v.text({ max: 80 }), people: v.array(v.ref("person")) }
});

const config = defineConfig({
  collections: {
    page: { title: "title", schema: pageSchema({ blocks: [EstimateRequest, Reviews, Team] }) },
    review: { schema: v.object({ quote: v.text(), name: v.text() }) },
    person: { schema: v.object({ name: v.text() }) },
    settings: {
      singleton: true,
      schema: v.object({
        // In the editor, the section part of the link is chosen from the page's sections.
        estimateButton: v.object({ label: v.text(), link: v.link() }, { label: "Estimate button" })
      })
    }
  }
});

export default config;

type Cms = QueryClient<typeof config>;
const { settings } = config.schemas;

/** Components receive the block's ID as `anchor`: typed, or the default. A block with a default always has one. */
export function estimateRequest({ anchor, heading, intro }: BlockProps<typeof EstimateRequest>) {
  return html`<section id="${anchor}"><h2>${heading}</h2>${intro && html`<p>${intro}</p>`}</section>`;
}

/** Blocks declared with `anchor: true` have `anchor` only when an editor typed one. */
export function team({ anchor, heading }: BlockProps<typeof Team>) {
  return html`<section${anchor ? html` id="${anchor}"` : ""}><h2>${heading}</h2></section>`;
}

/** `findPage` (or any query) returns each block with its ID filled in, nested blocks too. */
export async function renderPage(cms: Cms, pathname: string) {
  const entry = await findPage(cms, config.pages, pathname);
  if(!entry) return null;
  return renderBlocks(entry.blocks, {
    components: { "estimate-request": estimateRequest, team, reviews: b => html`<section id="${b.anchor}"><h2>${b.heading}</h2></section>` }
  });
}

/** A link to a section comes back with the page's address and the `#`: `/services/packing#estimate`. */
export async function estimateButton(cms: Cms) {
  const site = await cms.query(settings).findFirst();
  return site?.estimateButton.link.href ? { label: site.estimateButton.label, href: site.estimateButton.link.href } : null;
}
