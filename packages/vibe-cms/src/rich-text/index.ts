import { defineWidget } from "../descriptor.ts";
import v from "../schema/index.ts";
import { block, type RichTextDoc } from "./schema.ts";
import type { ArraySchema, Condition, When } from "../schema/types.ts";

export * from "./schema.ts";
export { renderRichText, toPlainText } from "./render.ts";

export interface RichEditorOptions {
  /** `minimal`: marks and links only. `full` adds headings, lists, quotes and images. */
  toolbar?: "minimal" | "full",
  placeholder?: string
}

export const RichEditor = defineWidget<RichTextDoc, RichEditorOptions>({
  id: "@vibe-cms/rich-text:editor",
  admin: () => import("./editor.admin.tsx")
});

export interface RichTextOptions extends RichEditorOptions {
  label?: string,
  description?: string,
  /** Fewest blocks (paragraphs, headings, …). `min: 1` makes it required. */
  min?: number,
  /** Most blocks. */
  max?: number,
  /** Applies only when sibling fields have these values. See `vibe-cms docs schemas`. */
  when?: Condition
}

/** The rich text preset: a data shape built from primitives, paired with a default widget. */
export function richText<const O extends RichTextOptions = {}>(options: O = {} as O): ArraySchema<typeof block> & When<O> {
  const { label, description, min, max, when, ...widget } = options;
  return v.array(block, {
    label,
    description,
    widget: RichEditor(widget),
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
    ...(when === undefined ? {} : { when })
  }) as ArraySchema<typeof block> & When<O>;
}
