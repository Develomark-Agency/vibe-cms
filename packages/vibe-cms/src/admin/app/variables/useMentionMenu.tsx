import type { Editor } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import { MentionPopup } from "./mention-popup.tsx";
import { useVariableMatches } from "./useVariableMatches.ts";
import { VariableOptions } from "./variable-options.tsx";

/** What `@` typed at the start of a word is asking for, and where. */
interface Mention {
  query: string,
  from: number,
  to: number
}

function findMention(editor: Editor): Mention | null {
  const { selection } = editor.state;
  if(!selection.empty) return null;
  const to = selection.from;
  const before = editor.state.doc.textBetween(Math.max(0, to - 60), to, "\n", "￼");
  // At the start of a word only, so `a@b.com` doesn't open it.
  const match = /(?:^|[\s(["'])@([\w.]*)$/.exec(before);
  if(!match) return null;
  return { query: match[1]!, from: to - match[1]!.length - 1, to };
}

/**
 * `@` at the start of a word opens a menu of variables at the caret; typing filters it, arrows and Enter
 * pick, Esc leaves the `@` as typed. Wire `onKeyDown` into the editor's `handleKeyDown`.
 */
export function useMentionMenu(editor: Editor | null, insert: (key: string, range: { from: number, to: number }) => void) {
  const [mention, setMention] = useState<Mention | null>(null);
  const [active, setActive] = useState(0);
  const dismissed = useRef<number | null>(null);
  const items = useVariableMatches(mention?.query ?? "", info => info.kind !== null);
  const state = useRef({ mention, items, active });
  state.current = { mention, items, active };

  useEffect(() => {
    if(!editor) return;
    function update() {
      const found = editor!.isFocused && editor!.isEditable ? findMention(editor!) : null;
      if(!found || dismissed.current === found.from) {
        if(!found) dismissed.current = null;
        setMention(null);
        return;
      }
      setMention(prev => {
        if(prev?.from !== found.from) setActive(0);
        return found;
      });
    }
    function blur() {
      setMention(null);
    }
    editor.on("update", update);
    editor.on("selectionUpdate", update);
    editor.on("blur", blur);
    return () => {
      editor.off("update", update);
      editor.off("selectionUpdate", update);
      editor.off("blur", blur);
    };
  }, [editor]);

  function pick(key: string) {
    const current = state.current.mention;
    if(!current) return;
    setMention(null);
    insert(key, { from: current.from, to: current.to });
  }

  /** For the editor's `handleKeyDown`: true when the menu took the key. */
  function onKeyDown(event: KeyboardEvent): boolean {
    const { mention: open, items: list, active: index } = state.current;
    if(!open) return false;
    if(event.key === "ArrowDown") setActive(Math.min(list.length - 1, index + 1));
    else if(event.key === "ArrowUp") setActive(Math.max(0, index - 1));
    else if(event.key === "Enter" || event.key === "Tab") {
      if(!list[index]) return false;
      pick(list[index]!.key);
    } else if(event.key === "Escape") {
      dismissed.current = open.from;
      setMention(null);
    } else {
      return false;
    }
    return true;
  }

  const menu = mention && editor ? <MentionPopup editor={editor} from={mention.from}><VariableOptions items={items} active={active} onPick={pick} onHover={setActive} /></MentionPopup> : null;
  return { menu, onKeyDown };
}
