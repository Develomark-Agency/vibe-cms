import Image from "@tiptap/extension-image";
import { EditorContent, useEditor, useEditorState, type Editor, type JSONContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  BoldIcon,
  CodeIcon,
  Heading2Icon,
  Heading3Icon,
  ImageIcon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  QuoteIcon,
  Redo2Icon,
  StrikethroughIcon,
  UnderlineIcon,
  Undo2Icon,
  XIcon
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { defineReactWidget } from "../admin/react.tsx";
import { Button, cn, MediaLibraryDialog, Popover, PopoverContent, PopoverTrigger, Separator, Toggle } from "../admin/ui.ts";
import { LinkSearch, LinkSectionInput, LinkSummary, OpenLinkButton, type LinkPick } from "../admin/app/link-picker.tsx";
import type { RichEditorOptions } from "./index.ts";
import { attrsUse, InsertVariableButton, attrsFor, useMentionMenu, VariableNode as VariableExtension } from "../admin/app/variables/index.tsx";
import { nodeUse } from "../variables/index.ts";
import type { Block, InlineNode, Mark, RichTextDoc, TextNode, VariableNode } from "./schema.ts";

/** Internal links are stored as refs; in the editor they ride on the link mark as `vibe:<type>/<id>`. */
const REF = /^vibe:([\w-]+)\/([\w-]+)(?:#(.+))?$/;

const ImageBlock = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      assetId: { default: null }
    };
  }
});

// --- Conversion ---------------------------------------------------------------------

function inlineToTiptap(nodes: InlineNode[]): JSONContent[] {
  const out: JSONContent[] = [];
  function text(node: TextNode | VariableNode, extra: JSONContent["marks"] = []) {
    const marks = [...(node.marks ?? []).map(type => ({ type })), ...extra];
    if(node.kind === "var") {
      out.push({ type: "variable", attrs: attrsFor(nodeUse(node)), ...(marks.length ? { marks } : {}) });
      return;
    }
    node.text.split("\n").forEach((part, i) => {
      if(i > 0) out.push({ type: "hardBreak" });
      if(part) out.push({ type: "text", text: part, ...(marks.length ? { marks } : {}) });
    });
  }
  for(const node of nodes) {
    if(node.kind === "link") {
      const href = node.to ? `vibe:${node.to.type}/${node.to.id}${node.anchor ? `#${node.anchor}` : ""}` : node.href ?? "";
      for(const child of node.children) text(child, [{ type: "link", attrs: { href } }]);
    } else {
      text(node);
    }
  }
  return out;
}

export function toTiptap(doc: RichTextDoc | undefined, mediaUrl: (id: string) => string): JSONContent {
  // Content written before the field became rich text (a plain string) opens as paragraphs.
  const blocks: RichTextDoc = Array.isArray(doc) ? doc
    : typeof doc === "string" ? (doc as string).split(/\n{2,}/).map(text => ({ kind: "p", children: [{ kind: "text", text }] }))
      : [];
  const content = blocks.map((block): JSONContent => {
    switch(block.kind) {
      case "p": return { type: "paragraph", content: inlineToTiptap(block.children) };
      case "h": return { type: "heading", attrs: { level: block.level }, content: inlineToTiptap(block.children) };
      case "quote": return { type: "blockquote", content: [{ type: "paragraph", content: inlineToTiptap(block.children) }] };
      case "list": return {
        type: block.ordered ? "orderedList" : "bulletList",
        content: block.items.map(item => ({ type: "listItem", content: [{ type: "paragraph", content: inlineToTiptap(item) }] }))
      };
      case "image": return { type: "image", attrs: { assetId: block.asset.asset, alt: block.asset.alt ?? null, src: mediaUrl(block.asset.asset) } };
    }
  });
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

const knownMarks = new Set<Mark>(["bold", "italic", "underline", "strike", "code"]);

function inlineFromTiptap(nodes: JSONContent[] = []): InlineNode[] {
  const out: InlineNode[] = [];
  for(const node of nodes) {
    let text: string;
    if(node.type === "text") text = node.text ?? "";
    else if(node.type === "hardBreak") text = "\n";
    else if(node.type === "variable") text = "";
    else continue;
    const marks = (node.marks ?? []).map(m => m.type as Mark).filter(m => knownMarks.has(m));
    const href = node.marks?.find(m => m.type === "link")?.attrs?.href as string | undefined;
    const leaf: TextNode | VariableNode = node.type === "variable"
      ? { kind: "var", ...attrsUse(node.attrs ?? {}), ...(marks.length ? { marks } : {}) }
      : { kind: "text", text, ...(marks.length ? { marks } : {}) };
    const last = out[out.length - 1];
    if(href) {
      const ref = REF.exec(href);
      const target = ref ? { to: { type: ref[1]!, id: ref[2]! }, ...(ref[3] ? { anchor: ref[3] } : {}) } : { href };
      const sameLink = last?.kind === "link" && (ref ? last.to?.id === ref[2] && (last.anchor ?? "") === (ref[3] ?? "") : !last.to && last.href === href);
      if(sameLink) last.children.push(leaf);
      else out.push({ kind: "link", ...target, children: [leaf] });
    } else if(leaf.kind === "text" && last?.kind === "text" && JSON.stringify(last.marks ?? []) === JSON.stringify(leaf.marks ?? [])) {
      last.text += text;
    } else {
      out.push(leaf);
    }
  }
  return out;
}

function firstParagraph(node: JSONContent): JSONContent[] {
  return (node.content ?? []).flatMap(child => (child.type === "paragraph" ? child.content ?? [] : []));
}

export function fromTiptap(json: JSONContent): RichTextDoc {
  const blocks: Block[] = [];
  for(const node of json.content ?? []) {
    switch(node.type) {
      case "paragraph": blocks.push({ kind: "p", children: inlineFromTiptap(node.content) }); break;
      case "heading": blocks.push({ kind: "h", level: Math.min(4, Math.max(2, Number(node.attrs?.level ?? 2))), children: inlineFromTiptap(node.content) }); break;
      case "blockquote": blocks.push({ kind: "quote", children: inlineFromTiptap(firstParagraph(node)) }); break;
      case "bulletList":
      case "orderedList":
        blocks.push({ kind: "list", ordered: node.type === "orderedList", items: (node.content ?? []).map(item => inlineFromTiptap(firstParagraph(item))) });
        break;
      case "image":
        if(node.attrs?.assetId) {
          blocks.push({ kind: "image", asset: { asset: node.attrs.assetId as string, ...(node.attrs.alt ? { alt: node.attrs.alt as string } : {}) } });
        }
        break;
    }
  }
  // An editor with nothing in it is an empty document.
  if(blocks.length === 1 && blocks[0]!.kind === "p" && blocks[0]!.children.length === 0) return [];
  return blocks;
}

// --- Toolbar ----------------------------------------------------------------------

function Tool({ pressed, onClick, label, children, disabled }: { pressed?: boolean, onClick(): void, label: string, children: ReactNode, disabled?: boolean }) {
  return (
    <Toggle size="sm" pressed={pressed ?? false} onPressedChange={() => onClick()} aria-label={label} title={label} disabled={disabled}>
      {children}
    </Toggle>
  );
}

/** A link mark's href as a link: `vibe:<type>/<id>#<anchor>` is a document, anything else a URL. */
function pickFromHref(href: string | undefined): LinkPick | undefined {
  if(!href) return undefined;
  const ref = REF.exec(href);
  if(ref) return { to: { type: ref[1]!, id: ref[2]! }, ...(ref[3] ? { anchor: ref[3] } : {}) };
  return { href };
}

/** A link as the editor's link mark holds it. */
function hrefFromPick(link: LinkPick): string {
  return "to" in link ? `vibe:${link.to.type}/${link.to.id}${link.anchor ? `#${link.anchor}` : ""}` : link.href;
}

/** The toolbar's link button: the same picker as link fields, over the selected text. */
function LinkTool({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const active = editor.isActive("link");
  const [current, setCurrent] = useState<LinkPick | undefined>(undefined);

  useEffect(() => {
    if(open) setCurrent(pickFromHref(editor.getAttributes("link").href as string | undefined));
  }, [open]);

  function apply(link: LinkPick | undefined) {
    const chain = editor.chain().focus().extendMarkRange("link");
    if(link) chain.setLink({ href: hrefFromPick(link) }).run();
    else chain.unsetLink().run();
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Toggle size="sm" pressed={active} aria-label="Link" title="Link"><LinkIcon /></Toggle>} />
      <PopoverContent className="w-96 gap-0 p-0" align="start">
        {current && (
          <div className="flex flex-col gap-2 border-b p-2">
            <div className="flex items-center gap-1">
              <LinkSummary link={current} className="min-w-0 flex-1 px-1 text-sm" />
              <OpenLinkButton link={current} />
              <Button variant="ghost" size="icon-sm" aria-label="Remove link" title="Remove link" onClick={() => {
                apply(undefined);
                setOpen(false);
              }}><XIcon /></Button>
            </div>
            {"to" in current && (
              <LinkSectionInput
                target={current.to}
                value={current.anchor}
                onChange={anchor => {
                  const next = { to: current.to, ...(anchor ? { anchor } : {}) };
                  setCurrent(next);
                  editor.chain().extendMarkRange("link").setLink({ href: hrefFromPick(next) }).run();
                }}
              />
            )}
          </div>
        )}
        <LinkSearch
          external
          placeholder={current ? "Change the link: search pages, or paste a URL…" : undefined}
          onPick={link => {
            apply(link);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

// --- Widget -----------------------------------------------------------------------

export default defineReactWidget<RichTextDoc, RichEditorOptions>(({ value, onChange, options, field, cms }) => {
  const full = options.toolbar !== "minimal";
  const [libraryOpen, setLibraryOpen] = useState(false);
  const lastEmitted = useRef<string>(JSON.stringify(value ?? []));
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const keyHandler = useRef<(event: KeyboardEvent) => boolean>(() => false);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: full ? { levels: [2, 3, 4] } : false,
        bulletList: full ? {} : false,
        orderedList: full ? {} : false,
        blockquote: full ? {} : false,
        codeBlock: false,
        horizontalRule: false,
        link: { openOnClick: false, autolink: true, protocols: ["vibe"], isAllowedUri: (url, ctx) => url.startsWith("vibe:") || ctx.defaultValidate(url) }
      }),
      ImageBlock.configure({ inline: false }),
      VariableExtension
    ],
    content: toTiptap(value, cms.mediaUrl),
    editable: !field.readOnly,
    immediatelyRender: true,
    editorProps: {
      attributes: {
        class: "prose-vibe min-h-40 px-3 py-2.5 outline-none",
        "aria-label": field.label,
        id: `field-${field.path.join("-")}`
      },
      handleKeyDown: (_view, event) => keyHandler.current(event)
    },
    onUpdate({ editor: e }) {
      const doc = fromTiptap(e.getJSON());
      // An update that changes nothing (the editor normalising what it loaded) isn't an edit.
      if(JSON.stringify(doc) === lastEmitted.current) return;
      lastEmitted.current = JSON.stringify(doc);
      onChangeRef.current(doc);
    }
  });

  // `@` at the start of a word: a menu of variables at the caret.
  const mention = useMentionMenu(editor, (key, range) => {
    editor?.chain().focus().insertContentAt(range, [{ type: "variable", attrs: attrsFor({ key }) }]).run();
  });
  keyHandler.current = mention.onKeyDown;

  // Outside changes (restoring a version, discarding edits) replace the content.
  useEffect(() => {
    if(!editor) return;
    const incoming = JSON.stringify(value ?? []);
    if(incoming === lastEmitted.current) return;
    lastEmitted.current = incoming;
    editor.commands.setContent(toTiptap(value, cms.mediaUrl), { emitUpdate: false });
  }, [value, editor]);

  useEffect(() => {
    editor?.setEditable(!field.readOnly);
  }, [field.readOnly, editor]);

  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      code: e.isActive("code"),
      h2: e.isActive("heading", { level: 2 }),
      h3: e.isActive("heading", { level: 3 }),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      canUndo: e.can().undo(),
      canRedo: e.can().redo()
    })
  });

  if(!editor || !state) return null;
  function chain() {
    return editor!.chain().focus();
  }

  return (
    <div
      className={cn(
        // Radii nest: 4px of well around a 10px toolbar, 2px of toolbar around 8px tools.
        "rounded-[14px] well p-1 transition-shadow focus-within:ring-3 focus-within:ring-ring/50",
        field.errors.length > 0 && "ring-1 ring-destructive"
      )}
    >
      {!field.readOnly && (
        <div className="flex flex-wrap items-center gap-0.5 rounded-[10px] raised p-0.5">
          <Tool label="Bold" pressed={state.bold} onClick={() => chain().toggleBold().run()}><BoldIcon /></Tool>
          <Tool label="Italic" pressed={state.italic} onClick={() => chain().toggleItalic().run()}><ItalicIcon /></Tool>
          <Tool label="Underline" pressed={state.underline} onClick={() => chain().toggleUnderline().run()}><UnderlineIcon /></Tool>
          <Tool label="Strikethrough" pressed={state.strike} onClick={() => chain().toggleStrike().run()}><StrikethroughIcon /></Tool>
          <Tool label="Code" pressed={state.code} onClick={() => chain().toggleCode().run()}><CodeIcon /></Tool>
          <LinkTool editor={editor} />
          {full && (
            <>
              <Separator orientation="vertical" className="mx-1 h-5" />
              <Tool label="Heading" pressed={state.h2} onClick={() => chain().toggleHeading({ level: 2 }).run()}><Heading2Icon /></Tool>
              <Tool label="Subheading" pressed={state.h3} onClick={() => chain().toggleHeading({ level: 3 }).run()}><Heading3Icon /></Tool>
              <Tool label="Bulleted list" pressed={state.bullet} onClick={() => chain().toggleBulletList().run()}><ListIcon /></Tool>
              <Tool label="Numbered list" pressed={state.ordered} onClick={() => chain().toggleOrderedList().run()}><ListOrderedIcon /></Tool>
              <Tool label="Quote" pressed={state.quote} onClick={() => chain().toggleBlockquote().run()}><QuoteIcon /></Tool>
              <Tool label="Image" onClick={() => setLibraryOpen(true)}><ImageIcon /></Tool>
            </>
          )}
          <Separator orientation="vertical" className="mx-1 h-5" />
          <InsertVariableButton onPick={key => chain().insertContent([{ type: "variable", attrs: attrsFor({ key }) }]).run()} />
          <div className="ml-auto flex">
            <Tool label="Undo" disabled={!state.canUndo} onClick={() => chain().undo().run()}><Undo2Icon /></Tool>
            <Tool label="Redo" disabled={!state.canRedo} onClick={() => chain().redo().run()}><Redo2Icon /></Tool>
          </div>
        </div>
      )}
      <EditorContent editor={editor} />
      {mention.menu}
      <MediaLibraryDialog
        open={libraryOpen}
        onOpenChange={setLibraryOpen}
        accept={["image/*"]}
        onSelect={asset => {
          chain().setImage({ src: asset.url, alt: "" }).updateAttributes("image", { assetId: asset.id }).run();
          setLibraryOpen(false);
        }}
      />
      <style>{css}</style>
    </div>
  );
});

const css = `
.prose-vibe { font-size: 0.9375rem; line-height: 1.65; }
.prose-vibe > * + * { margin-top: 0.75em; }
.prose-vibe h2 { font-size: 1.35em; font-weight: 600; line-height: 1.3; margin-top: 1.2em; }
.prose-vibe h3 { font-size: 1.15em; font-weight: 600; margin-top: 1em; }
.prose-vibe h4 { font-weight: 600; }
.prose-vibe ul { list-style: disc; padding-left: 1.4em; }
.prose-vibe ol { list-style: decimal; padding-left: 1.4em; }
.prose-vibe blockquote { border-left: 3px solid var(--border); padding-left: 0.9em; color: var(--muted-foreground); }
.prose-vibe code { font-family: ui-monospace, monospace; font-size: 0.875em; background: var(--muted); border-radius: 4px; padding: 0.1em 0.3em; }
.prose-vibe a { color: var(--primary); text-decoration: underline; text-underline-offset: 2px; }
.prose-vibe a[href^="vibe:"] { text-decoration-style: dashed; }
.prose-vibe img { max-height: 20rem; border-radius: 0.5rem; }
.prose-vibe img.ProseMirror-selectednode { outline: 2px solid var(--ring); }
.prose-vibe p.is-editor-empty:first-child::before { content: attr(data-placeholder); color: var(--muted-foreground); float: left; height: 0; pointer-events: none; }
`;
