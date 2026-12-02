import { defineConfig } from "vibe-cms";
import { pageSchema } from "vibe-cms/blocks";
import { image } from "vibe-cms/media";
import v from "vibe-cms/schema";

// A union of objects told apart by a literal `kind`: the editor shows a type picker,
// and narrowing on `kind` narrows the TypeScript type.
const media = v.union([
  v.object({ kind: v.literal("image"), image: image({ alt: "required" }) }, { label: "Image" }),
  v.object({ kind: v.literal("video"), url: v.text({ format: "url" }), poster: v.optional(image()) }, { label: "Video" }),
  v.object({ kind: v.literal("quote"), text: v.text({ multiline: true }), by: v.optional(v.text()) }, { label: "Quote" })
]);

export default defineConfig({
  collections: {
    page: { schema: pageSchema() },
    caseStudy: {
      schema: v.object({
        title: v.text(),
        // A link to a page or another site is `v.link()`, not a union: see `vibe-cms docs links`.
        link: v.optional(v.link({ external: true })),
        sections: v.array(v.object({ heading: v.text(), media }, { label: "Section" }))
      })
    }
  }
});
