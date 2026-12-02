import { z } from "zod";
import { base, router } from "../define.ts";

const locale = z.string().optional().describe("Language code; the site's default language when omitted");
const target = z.object({ type: z.string().describe("Content type"), id: z.string().describe("Document ID") });

const linksSearch = base({
  summary: "Search documents to link to",
  description: "Documents a link field can point at, best title matches first, grouped by content type: each with its `title`, `url` (its live address, or before it's published the one it will have) and `status`. Without `types`, every content type whose documents have an address. Without `query`, the most recently edited of each type.",
  readOnly: true
})
  .input(z.object({
    query: z.string().max(200).optional(),
    types: z.array(z.string()).optional().describe("Content types to search: a link field's `to`"),
    locale,
    limit: z.number().int().min(1).max(50).optional()
  }))
  .handler(({ context: { engine }, input }) => engine.searchLinks(input));

const linksDescribe = base({
  summary: "Describe linked documents",
  description: "Title, address and status of documents links point at, in the order given; null for one that no longer exists or you can't read. With `sections: true`, each also lists its `sections`: the blocks with a Section ID a link can jump to, in page order, each with its `id` (store it as the link's `anchor`), the block's `label` and `title`, whether the ID is the block's `default`, and whether the `live` page has it yet. A link to a page whose blocks have IDs must use one of them.",
  readOnly: true
})
  .input(z.object({ targets: z.array(target).max(100), locale, sections: z.boolean().optional().describe("Also list each document's sections") }))
  .handler(async ({ context: { engine }, input }) => ({ documents: await engine.describeLinks(input.targets, input.locale, { sections: input.sections }) }));

const linksIncoming = base({
  summary: "List links to a document",
  description: "Links in other documents that point at this one, link fields and rich text links, in live copies and anyone's unpublished changes, read in one language (documents in it, default-language ones not translated into it, and for the default language, ones in languages the page isn't translated into): each with the document it's in (`from`), the field (`path` and its `field` label), the section it jumps to (`anchor`) and whether the live copy has it. `more` is true when there were more than `limit`. Check it before renaming or removing a section (a block's Section ID): links to an ID the page no longer has go to the top of the page, and publishing answers with `warnings` naming them.",
  readOnly: true
})
  .input(z.object({
    type: z.string().describe("Content type"),
    id: z.string().describe("Document ID"),
    locale,
    anchored: z.boolean().optional().describe("Only links to a section of it"),
    limit: z.number().int().min(1).max(1000).optional().describe("At most this many links; 500 when omitted")
  }))
  .handler(({ context: { engine }, input }) => engine.incomingLinks(input));

const linksMatch = base({
  summary: "Find the document at an address",
  description: "The document living at a path on this site (`/services/packing#pricing`, or a full URL on the site), as a link field's value: `link` is `{ to: { type, id }, anchor? }` to store, `document` its title and address. Both null when no document lives there; store `{ href }` for an external link instead. Use it to turn paths into links when writing link fields.",
  readOnly: true
})
  .input(z.object({ url: z.string().min(1).max(2000).describe("A path like /services/packing, or a full URL on this site"), locale }))
  .handler(({ context: { engine }, input }) => engine.matchLink(input));

export const links = router({
  search: linksSearch,
  describe: linksDescribe,
  incoming: linksIncoming,
  match: linksMatch
});
