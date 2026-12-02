import { z } from "zod";
import { base, router } from "../define.ts";

const pagesPaths = base({
  summary: "List where pages live",
  description: "For the site's pages collection (the one using `pageSchema()`), in one language: every page's `path` with its `id`, `title` and whether it's `live` there (false for a path only someone's unpublished changes use); `owned`, the addresses other collections' pages use (everything under `prefix`, or exactly `prefix` when `exact`), which a page can't take; and `redirects`, the paths exact redirects start at, which publishing a page there replaces. Empty without a pages collection.",
  readOnly: true
})
  .input(z.object({ locale: z.string().optional().describe("Language code; the site's default language when omitted") }))
  .handler(({ context: { engine }, input }) => engine.pagePaths(input.locale));

export const pages = router({
  paths: pagesPaths
});
