import { describe, expect, spyOn, test } from "bun:test";
import { defineConfig, pagesType, serializeConfig } from "../src/config.ts";
import { findPage, pageSchema } from "../src/blocks/index.ts";
import v from "../src/schema/index.ts";

const plain = v.object({ title: v.text({ min: 1 }) });

describe("one pages collection", () => {
  test("the collection using pageSchema() is config.pages, whatever its name", () => {
    const config = defineConfig({ collections: { post: { schema: plain }, sitePages: { schema: pageSchema() } } });
    expect(pagesType(config)).toBe("sitePages");
    expect(config.pages).toBe(config.schemas.sitePages);
    expect(serializeConfig(config).pages).toBe("sitePages");
    // Typed with the site's schema, so it works as findPage's collection.
    expect(typeof findPage).toBe("function");
    void (() => findPage({} as never, config.pages, "/about"));
  });

  test("the pages come first in the editor's order", () => {
    const config = defineConfig({ collections: { post: { schema: plain }, page: { schema: pageSchema() }, note: { schema: plain } } });
    expect(Object.keys(config.schemas)).toEqual(["page", "post", "note"]);
    expect(Object.keys(config.collections)).toEqual(["page", "post", "note"]);
  });

  test("a site without pageSchema() has no pages", () => {
    const config = defineConfig({ collections: { post: { schema: plain } } });
    expect(pagesType(config)).toBeUndefined();
    expect("pages" in config).toBe(false);
    expect("pages" in serializeConfig(config)).toBe(false);
    // @ts-expect-error there is no config.pages without pageSchema()
    void config.pages;
  });

  test("the mark isn't serialized as part of the schema", () => {
    const schema = pageSchema();
    expect(Object.keys(schema)).not.toContain("~page");
    expect(JSON.stringify(schema)).toBe(JSON.stringify({ ...schema }));
  });

  test("more than one pageSchema() collection is an error naming them", () => {
    expect(() => defineConfig({
      collections: {
        // @ts-expect-error Only one collection can use pageSchema()
        page: { schema: pageSchema() },
        // @ts-expect-error Only one collection can use pageSchema()
        landing: { schema: pageSchema() }
      }
    })).toThrow(/"page" and "landing".*pageSchema/);
  });

  test("a hand-made path field warns, unless the collection has a url", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const withPath = v.object({ title: v.text(), path: v.text({ format: "path", unique: true }) });
      const config = defineConfig({ collections: { section: { schema: withPath }, docs: { url: "{path}", schema: withPath } } });
      expect(pagesType(config)).toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain("\"section\"");
    } finally {
      warn.mockRestore();
    }
  });
});
