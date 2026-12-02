import { ne } from "vibe-cms/query";
import { defineServer } from "vibe-cms/server";
import config from "../../vibe-cms.config.ts";
import type { CatalogPlugin } from "./index.ts";

const { service, serviceCategory } = config.schemas;

function slugify(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_-]+/g, "-");
}

export default defineServer<typeof CatalogPlugin, typeof config>(({ cms }) => ({
  // Fills the read-only slug from the name, so editors never type it.
  "content.beforeValidate": (input, output) => {
    const { doc } = output;
    if(input.type === "service" && !doc.slug && typeof doc.name === "string") doc.slug = slugify(doc.name);
  },

  "content.beforeWrite": async (input, output) => {
    // Only for published content: drafts can be half-done.
    if(input.action === "publish" && output.type === "service" && output.valid && !output.doc.summary) {
      throw new Error(`Service "${output.doc.name}" needs a summary before it can be published. Fill in its Summary field.`);
    }

    // A check across documents: a service can be in only one category.
    if(output.type !== "serviceCategory" || !output.valid) return;
    const others = await cms.query(serviceCategory, { drafts: true }).findMany({ where: ne(serviceCategory.id, input.id), limit: 1000 });
    for(const other of others) {
      const shared = output.doc.services.find(id => other.services.includes(id));
      if(!shared) continue;
      const name = (await cms.query(service, { drafts: true }).findById(shared))?.name ?? shared;
      throw new Error(`Service "${name}" is already in the category "${other.name}". Remove it from "${output.doc.name}" or from "${other.name}".`);
    }
  }
}));
