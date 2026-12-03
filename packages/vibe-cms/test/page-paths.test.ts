import { describe, expect, test } from "bun:test";
import { buildTree, checkPath, cleanPath, countPages, findNode, missingParent, ownedByTemplate, ownerOf, suggestPaths, type PagePaths } from "../src/page-paths.ts";
import { formats } from "../src/schema/validate/index.ts";

const data: PagePaths = {
  pages: [
    { id: "home", path: "/", title: "Home", live: true },
    { id: "careers", path: "/careers", title: "Careers", live: true },
    { id: "drivers", path: "/careers/drivers", title: "Driver jobs", live: true },
    { id: "office", path: "/careers/office", title: "Office jobs", live: true },
    { id: "design", path: "/services/design", title: "Design", live: true },
    { id: "draft", path: "/services/build", title: "Build", live: false }
  ],
  owned: [{ prefix: "/posts", exact: false, type: "post" }, { prefix: "/contact", exact: true, type: "contact" }],
  redirects: ["/old-careers"],
  patterns: [{ from: "/news/*", to: "/blog/*" }, { from: "/items/{id}", to: "/shop/{id}" }]
};

describe("cleanPath", () => {
  test("tidies what's typed into a path the format accepts", () => {
    expect(cleanPath("/Now Hiring/")).toBe("/now-hiring");
    expect(cleanPath("careers//Drivers ")).toBe("/careers/drivers");
    expect(cleanPath("/Café & Bar")).toBe("/cafe-bar");
    expect(cleanPath("")).toBe("/");
    for(const input of ["/Now Hiring/", "a/--b--/c", "/x.._y", "/__/a"]) expect(formats.path![0].test(cleanPath(input))).toBe(true);
  });
});

describe("tree", () => {
  test("pages and the groups their paths make", () => {
    const root = buildTree(data.pages);
    expect(root.page?.id).toBe("home");
    expect(root.children.map(c => c.segment)).toEqual(["careers", "services"]);
    const services = findNode(root, "/services")!;
    expect(services.page).toBeNull();
    expect(services.children.map(c => c.segment)).toEqual(["build", "design"]);
    expect(countPages(findNode(root, "/careers")!)).toBe(3);
  });

  test("leaves out the page being placed", () => {
    expect(findNode(buildTree(data.pages, "design"), "/services/design")).toBeNull();
  });
});

describe("ownership", () => {
  test("a template claims its fixed levels; the level itself stays free unless it's the whole template", () => {
    expect(ownedByTemplate("/posts/{slug}")).toEqual({ prefix: "/posts", exact: false });
    expect(ownedByTemplate("/contact")).toEqual({ prefix: "/contact", exact: true });
    expect(ownedByTemplate("/{slug}")).toBeNull();
    expect(ownerOf("/posts/hello", data.owned)?.type).toBe("post");
    expect(ownerOf("/posts", data.owned)).toBeUndefined();
    expect(ownerOf("/contact", data.owned)?.type).toBe("contact");
  });
});

describe("checkPath", () => {
  function kinds(input: string, self: string | null = null, live?: string) {
    return checkPath({ input, data, self, live }).map(v => v.kind);
  }

  test("a path another page uses, live or as a draft, blocks saving", () => {
    expect(checkPath({ input: "/careers/drivers", data, self: null })[0]).toMatchObject({ kind: "taken", level: "error", page: { title: "Driver jobs" } });
    expect(kinds("/services/build")).toEqual(["taken"]);
    expect(kinds("/careers/drivers", "drivers")).toEqual([]);
  });

  test("another collection's addresses block saving", () => {
    expect(kinds("/posts/x")).toEqual(["owned"]);
  });

  test("a near miss of an existing level is a typo with a fix", () => {
    expect(checkPath({ input: "/carrers/drivers", data, self: null })).toEqual([
      { kind: "typo", level: "warning", missing: "/carrers", suggestion: "/careers", fixed: "/careers/drivers" }
    ]);
  });

  test("a new level that isn't a typo is a new group", () => {
    expect(checkPath({ input: "/about/team", data, self: null })).toEqual([{ kind: "new-group", level: "info", group: "/about" }]);
    expect(missingParent(buildTree(data.pages), "/careers/x")).toBeNull();
  });

  test("a pattern redirect that catches the page is a warning, with where visitors go", () => {
    expect(checkPath({ input: "/news/today", data, self: null })).toContainEqual({ kind: "covered", level: "warning", from: "/news/*", to: "/blog/today" });
    expect(checkPath({ input: "/items/42", data, self: null })).toContainEqual({ kind: "covered", level: "warning", from: "/items/{id}", to: "/shop/42" });
    expect(kinds("/news")).not.toContain("covered");
  });

  test("redirects, messy input and moving a live page", () => {
    expect(kinds("/old-careers")).toEqual(["redirect"]);
    expect(kinds("/Careers/Pilots/")).toEqual(["cleaned"]);
    expect(kinds("/careers/pilots", "drivers", "/careers/drivers")).toEqual(["move"]);
  });
});

describe("suggestPaths", () => {
  test("levels that start with what's typed, then ones whose name contains it", () => {
    const root = buildTree(data.pages);
    expect(suggestPaths(root, "/car").map(n => n.path)).toEqual(["/careers", "/careers/drivers", "/careers/office"]);
    expect(suggestPaths(root, "/careers/").map(n => n.path)).toEqual(["/careers/drivers", "/careers/office"]);
    expect(suggestPaths(root, "des").map(n => n.path)).toEqual(["/services/design"]);
  });
});
