import { inArray } from "vibe-cms/query";
import { defineServer } from "vibe-cms/server";
import config from "../../vibe-cms.config.ts";
import type { CatalogPlugin } from "./index.ts";

const { service } = config.schemas;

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

    // A check across documents: a category goes live only with services that are live, so its page isn't missing any.
    if(input.action !== "publish" || output.type !== "serviceCategory" || !output.valid) return;
    const ids = output.doc.services;
    const live = await cms.query(service).findMany({ where: inArray(service.id, ids), limit: 1000 });
    const missing = ids.filter(id => !live.some(doc => doc.id === id));
    if(missing.length) {
      const drafts = await cms.query(service, { drafts: true }).findMany({ where: inArray(service.id, missing), limit: 1000 });
      const names = drafts.map(doc => `"${doc.name}"`).join(", ");
      throw new Error(`Publish ${names} first: the category "${output.doc.name}" lists ${missing.length === 1 ? "it" : "them"}, and only published services show on the site.`);
    }
  }
}));
