import type { JSONContent } from "@tiptap/react";
import { escapeText, formatterRegistry, parseTemplate, serializeUse } from "../../../variables/index.ts";
import { attrsFor, attrsUse } from "./variable-node.tsx";

/** A text field's string as editor content: one paragraph of text, line breaks and chips. */
export function textToContent(text: string, config: Parameters<typeof formatterRegistry>[0]): JSONContent {
  const content: JSONContent[] = [];
  for(const part of parseTemplate(text, formatterRegistry(config))) {
    if(typeof part !== "string") {
      content.push({ type: "variable", attrs: attrsFor(part.use) });
      continue;
    }
    part.split("\n").forEach((line, i) => {
      if(i > 0) content.push({ type: "hardBreak" });
      if(line) content.push({ type: "text", text: line });
    });
  }
  return { type: "doc", content: [{ type: "paragraph", content }] };
}

/** Editor content back into a text field's string, `{{` in typed text escaped. */
export function contentToText(json: JSONContent, config: Parameters<typeof formatterRegistry>[0], multiline: boolean): string {
  const registry = formatterRegistry(config);
  const paragraphs = (json.content ?? []).map(paragraph => (paragraph.content ?? []).map(node => {
    if(node.type === "text") return escapeText(node.text ?? "");
    if(node.type === "hardBreak") return multiline ? "\n" : " ";
    if(node.type === "variable") return serializeUse(attrsUse(node.attrs ?? {}), registry);
    return "";
  }).join(""));
  return paragraphs.join(multiline ? "\n" : " ");
}
