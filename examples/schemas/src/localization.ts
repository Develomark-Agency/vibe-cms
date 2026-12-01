import { defineConfig, type RoleRules } from "vibe-cms";
import { pageSchema } from "vibe-cms/blocks";

// Every document can have a translation per locale. Queries in another locale fall back
// to the default locale's version for documents that aren't translated yet.
export default defineConfig({
  locales: ["en", "fr", "de"],
  defaultLocale: "en",
  collections: {
    page: { schema: pageSchema() }
  }
});

// Roles live in the site's database, edited on the editor's Roles page. This is a translator's
// rules there: reads everything, writes (translates) only French.
export const translator: RoleRules = { "*": ["read"], write: { locales: ["fr"] } };
