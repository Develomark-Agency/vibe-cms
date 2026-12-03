import { EditorContent, useEditor } from "@tiptap/react";
import { Slice } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useRef } from "react";
import { cn } from "../lib/utils.ts";
import { useAdmin } from "./context.tsx";
import { contentToText, InsertVariableButton, textToContent, attrsFor, useMentionMenu, VariableNode } from "./variables/index.tsx";

/**
 * A text field that shows variables as chips: `@` at the start of a word, or the “@ Variable” button,
 * inserts one. The field still stores a string, with each chip as a `{{…}}` token; editors never see
 * the braces. Typed `{{` is kept as text (escaped).
 */
export function VariableTextInput({ id, value, onChange, readOnly, multiline, invalid, label, className, contentClassName, endAdornment }: {
  id: string,
  value: string,
  onChange(value: string): void,
  readOnly: boolean,
  multiline: boolean,
  invalid: boolean,
  label: string,
  className?: string,
  /** Classes for the text itself, not the buttons beside it (a slug's monospace). */
  contentClassName?: string,
  endAdornment?: React.ReactNode
}) {
  const { config } = useAdmin();
  const lastEmitted = useRef(value);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const keyHandler = useRef<(event: KeyboardEvent) => boolean>(() => false);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        bold: false,
        italic: false,
        strike: false,
        code: false,
        underline: false,
        link: false,
        codeBlock: false,
        blockquote: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        listKeymap: false,
        horizontalRule: false,
        dropcursor: false,
        gapcursor: false,
        trailingNode: false
      }),
      VariableNode
    ],
    content: textToContent(value, config),
    editable: !readOnly,
    immediatelyRender: true,
    editorProps: {
      attributes: {
        id,
        role: "textbox",
        "aria-label": label,
        "aria-multiline": String(multiline),
        ...(invalid ? { "aria-invalid": "true" } : {}),
        class: cn("outline-none whitespace-pre-wrap break-words", multiline ? "min-h-20" : "min-h-5")
      },
      handleKeyDown(view, event) {
        if(keyHandler.current(event)) return true;
        if(event.key === "Enter" && !event.isComposing) {
          // One line: Enter does nothing. Several: a line break, never a new paragraph.
          if(multiline) view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.nodes.hardBreak!.create()).scrollIntoView());
          return true;
        }
        return false;
      },
      // Pasted text stays on one line unless the field has several; `{{…}}` in it becomes chips.
      clipboardTextParser: (text, _context, _plain, view) => {
        const flat = multiline ? text.replace(/\r\n?/g, "\n") : text.replace(/\s*[\r\n]+\s*/g, " ");
        const paragraph = view.state.schema.nodeFromJSON(textToContent(flat, config)).firstChild!;
        return new Slice(paragraph.content, 0, 0);
      }
    },
    onUpdate({ editor: e }) {
      const text = contentToText(e.getJSON(), config, multiline);
      if(text === lastEmitted.current) return;
      lastEmitted.current = text;
      onChangeRef.current(text);
    }
  });

  const mention = useMentionMenu(editor, (key, range) => {
    editor?.chain().focus().insertContentAt(range, [{ type: "variable", attrs: attrsFor({ key }) }]).run();
  });
  keyHandler.current = mention.onKeyDown;

  // Outside changes (discarding edits, restoring a version) replace the content.
  useEffect(() => {
    if(!editor || value === lastEmitted.current) return;
    lastEmitted.current = value;
    editor.commands.setContent(textToContent(value, config), { emitUpdate: false });
  }, [value, editor]);

  useEffect(() => {
    editor?.setEditable(!readOnly);
  }, [readOnly, editor]);

  return (
    <div
      className={cn(
        "group/vtext relative flex w-full min-w-0 items-start rounded-[10px] well px-3 py-[7px] text-sm transition-shadow focus-within:ring-3 focus-within:ring-ring/50",
        invalid && "ring-1 ring-destructive",
        readOnly && "opacity-80",
        className
      )}
      onMouseDown={event => {
        // Clicking the padding focuses the text, like an input.
        if(event.target === event.currentTarget) {
          event.preventDefault();
          editor?.commands.focus("end");
        }
      }}
    >
      <EditorContent editor={editor} className={cn("min-w-0 flex-1", contentClassName)} />
      {!readOnly && (
        <InsertVariableButton
          size="xs"
          className="-my-1 -mr-2 ml-1 h-6 shrink-0 px-1.5 opacity-0 transition-opacity group-focus-within/vtext:opacity-100 group-hover/vtext:opacity-100"
          onPick={key => editor?.chain().focus().insertContent([{ type: "variable", attrs: attrsFor({ key }) }]).run()}
        />
      )}
      {endAdornment}
      {mention.menu}
    </div>
  );
}
