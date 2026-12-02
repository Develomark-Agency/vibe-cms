import { defineConfig } from "vibe-cms";
import v from "vibe-cms/schema";

export default defineConfig({
  collections: {
    author: {
      schema: v.object({
        name: v.text({ min: 1 }),
        role: v.enum(["staff", "guest"])
      })
    },
    category: {
      schema: v.object({
        name: v.text({ min: 1 }),
        parent: v.optional(v.ref("category"))
      })
    },
    post: {
      schema: v.object({
        title: v.text({ min: 1 }),
        // Stores the author's ID. `indexed` speeds up filtering by it.
        author: v.ref("author", { indexed: true }),
        // `unique`: a category at most once in the list.
        categories: v.array(v.ref("category"), { unique: true }),
        // `where`: only authors whose role is staff.
        editor: v.optional(v.ref("author", { where: { role: "staff" } })),
        // No target type: stores `{ type, id }` and can point at any document.
        featured: v.optional(v.ref())
      })
    },
    series: {
      schema: v.object({
        name: v.text({ min: 1 }),
        // `exclusive`: a post can be in one series' list only. The list's order is the reading order.
        posts: v.array(v.ref("post"), { unique: true, exclusive: true })
      })
    }
  }
});
