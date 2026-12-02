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
  description: "Title, address and status of documents links point at, in the order given; null for one that no longer exists or you can't read.",
  readOnly: true
})
  .input(z.object({ targets: z.array(target).max(100), locale }))
  .handler(async ({ context: { engine }, input }) => ({ documents: await engine.describeLinks(input.targets, input.locale) }));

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
  match: linksMatch
});
