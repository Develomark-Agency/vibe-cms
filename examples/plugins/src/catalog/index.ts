import { definePlugin } from "vibe-cms";

/** Checks for a service catalogue: what a service needs to be published, and that a category lists only live services. */
export const CatalogPlugin = definePlugin()(() => ({
  name: "catalog",
  options: {},
  server: () => import("./plugin.server.ts")
}));
