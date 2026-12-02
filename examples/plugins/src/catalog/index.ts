import { definePlugin } from "vibe-cms";

/** Checks for a service catalogue: what a service needs to be published, and one category per service. */
export const CatalogPlugin = definePlugin()(() => ({
  name: "catalog",
  options: {},
  server: () => import("./plugin.server.ts")
}));
