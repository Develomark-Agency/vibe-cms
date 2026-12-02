import { expect, test } from "bun:test";
import { validate } from "../../src/schema/index.ts";
import { fromTiptap, toTiptap } from "../../src/rich-text/editor.admin.tsx";
import { resetLinkToWarning } from "../../src/rich-text/render.ts";
import { richText, renderRichText, toPlainText, type RichTextDoc } from "../../src/rich-text/index.ts";

const doc: RichTextDoc = [
  { kind: "h", level: 2, children: [{ kind: "text", text: "Hello" }] },
  {
    kind: "p",
    children: [
      { kind: "text", text: "Some " },
      { kind: "text", text: "bold", marks: ["bold"] },
      { kind: "text", text: " and a " },
      { kind: "link", href: "https://example.com", children: [{ kind: "text", text: "link" }] },
      { kind: "text", text: " to " },
      { kind: "link", to: { type: "post", id: "doc_1" }, children: [{ kind: "text", text: "a post" }] }
    ]
  },
  { kind: "list", ordered: false, items: [[{ kind: "text", text: "one" }], [{ kind: "text", text: "two" }]] },
  { kind: "quote", children: [{ kind: "text", text: "<quoted>" }] },
  { kind: "image", asset: { asset: "ast_1", alt: "A picture" } }
];

test("the preset validates its own shape", () => {
  expect(validate(richText(), doc).issues).toEqual([]);
  expect(validate(richText(), [{ kind: "h", level: 9, children: [] }]).issues[0]?.message).toBe("Must be at most 4");
});

test("round-trips through the editor's document model", () => {
  expect(fromTiptap(toTiptap(doc, id => `/_vibe/media/${id}`))).toEqual(doc);
  expect(fromTiptap(toTiptap([], () => ""))).toEqual([]);
});

test("renders escaped HTML and plain text", () => {
  const html = renderRichText(doc, { linkTo: ref => `/${ref.type}s/${ref.id}` });
  expect(html).toContain("<h2>Hello</h2>");
  expect(html).toContain("<strong>bold</strong>");
  expect(html).toContain("<a href=\"/posts/doc_1\">a post</a>");
  expect(html).toContain("&#60;quoted&#62;");
  expect(html).not.toContain("<img");
  expect(toPlainText(doc)).toContain("Some bold and a link to a post");
});

test("document links use the href queries fill in, with their section, and linkTo overrides it", () => {
  const resolved: RichTextDoc = [{
    kind: "p",
    children: [
      { kind: "link", to: { type: "post", id: "doc_1" }, href: "/posts/hello#intro", anchor: "intro", children: [{ kind: "text", text: "a post" }] },
      { kind: "text", text: " and " },
      { kind: "link", to: { type: "post", id: "doc_2" }, children: [{ kind: "text", text: "an unpublished one" }] }
    ]
  }];
  const html = renderRichText(resolved);
  expect(html).toContain("<a href=\"/posts/hello#intro\">a post</a>");
  // No href: the document isn't published (or the text didn't come from a query). Its text stays, unlinked.
  expect(html).toContain(" and an unpublished one</p>");
  expect(html).not.toContain("#post-doc_2");
  // linkTo still wins where it's given, and keeps the section.
  expect(renderRichText(resolved, { linkTo: ref => `/p/${ref.id}` })).toContain("<a href=\"/p/doc_1#intro\">a post</a>");
  // An answer of null falls back to the resolved href.
  expect(renderRichText(resolved, { linkTo: () => null })).toContain("<a href=\"/posts/hello#intro\">a post</a>");
});

test("round-trips a link's section through the editor", () => {
  const withAnchor: RichTextDoc = [{ kind: "p", children: [{ kind: "link", to: { type: "post", id: "doc_1" }, anchor: "intro", children: [{ kind: "text", text: "a post" }] }] }];
  const tiptap = toTiptap(withAnchor, () => "");
  expect(JSON.stringify(tiptap)).toContain("vibe:post/doc_1#intro");
  expect(fromTiptap(tiptap)).toEqual(withAnchor);
});

test("warns once in development about document links with no href", () => {
  const env = (import.meta as { env: Record<string, unknown> }).env;
  const before = env.DEV;
  const warn = console.warn;
  const messages: string[] = [];
  console.warn = (message: string) => void messages.push(message);
  try {
    env.DEV = "true";
    resetLinkToWarning();
    expect(renderRichText(doc)).toContain(" to a post</p>");
    renderRichText(doc);
    expect(messages.length).toBe(1);
    expect(messages[0]).toContain("no href");

    // With linkTo, and in production, there's nothing to say.
    messages.length = 0;
    resetLinkToWarning();
    renderRichText(doc, { linkTo: ref => `/${ref.id}` });
    env.DEV = "false";
    renderRichText(doc);
    expect(messages).toEqual([]);
  } finally {
    console.warn = warn;
    if(before === undefined) delete env.DEV;
    else env.DEV = before;
    resetLinkToWarning();
  }
});
