import v from "../schema/index.ts";

export const mark = v.enum(["bold", "italic", "underline", "strike", "code"]);

// Typed `{{` in rich text is just text: variables are `var` nodes here.
export const text = v.object({
  kind: v.literal("text"),
  text: v.text({ variables: false }),
  marks: v.optional(v.array(mark))
});

/** One formatter in a variable's chain: `{ name: "currency", args: { currency: "USD", decimals: 0 } }`. */
export const formatStep = v.object({
  name: v.text({ variables: false }),
  args: v.optional(v.record(v.union([v.text({ variables: false }), v.number(), v.boolean()])))
});

/**
 * A site-wide variable inline: `key` is its dot path, `format` its formatters, `fallback` what shows when
 * it's empty. Queries return it as a `text` node with its value, keeping its marks. See `vibe-cms docs variables`.
 */
export const variable = v.object({
  kind: v.literal("var"),
  key: v.text({ variables: false }),
  format: v.optional(v.array(formatStep)),
  fallback: v.optional(v.text({ variables: false })),
  marks: v.optional(v.array(mark))
});

/**
 * A link to another document (`to`, checked by the engine, plus an optional `anchor`: a section ID without the `#`)
 * or to a URL (`href`). Queries fill in `href` for a document link from its collection's `url`, and leave it out
 * when the document isn't published. See `vibe-cms docs links`.
 */
export const link = v.object({
  kind: v.literal("link"),
  to: v.optional(v.ref()),
  anchor: v.optional(v.text({ variables: false })),
  href: v.optional(v.text()),
  children: v.array(v.union([text, variable]))
});

export const inline = v.union([text, variable, link]);

export const paragraph = v.object({ kind: v.literal("p"), children: v.array(inline) });
export const heading = v.object({ kind: v.literal("h"), level: v.number({ integer: true, min: 2, max: 4 }), children: v.array(inline) });
export const quote = v.object({ kind: v.literal("quote"), children: v.array(inline) });
export const list = v.object({ kind: v.literal("list"), ordered: v.boolean(), items: v.array(v.array(inline)) });
export const image = v.object({
  kind: v.literal("image"),
  asset: v.asset({ accept: ["image/*"], fields: { alt: v.optional(v.text()) } })
});

export const block = v.union([paragraph, heading, quote, list, image]);

export type Mark = v.Infer<typeof mark>;
export type TextNode = v.Infer<typeof text>;
export type VariableNode = v.Infer<typeof variable>;
export type LinkNode = v.Infer<typeof link>;
export type InlineNode = v.Infer<typeof inline>;
export type Block = v.Infer<typeof block>;
export type RichTextDoc = Block[];
/** What queries return: image assets resolved to records with a URL. */
export type RichTextOutput = Array<v.InferOutput<typeof block>>;
