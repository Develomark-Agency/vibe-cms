import { useState } from "react";
import { ApiError } from "../client.ts";
import { notify, type UndoEntry } from "./feedback.ts";

/** The session's undoable steps, newest last, and what runs them. `refresh` reloads the library after an undo. */
export function useUndoHistory(refresh: () => void) {
  const [history, setHistory] = useState<UndoEntry[]>([]);

  function record(entry: UndoEntry): () => void {
    setHistory(prev => [...prev.slice(-19), entry]);
    return () => void undo(entry);
  }

  /** Undoes `entry` (the newest step by default) and drops it from the history. */
  async function undo(entry?: UndoEntry) {
    const target = entry ?? history.at(-1);
    if(!target) {
      notify("Nothing to undo", { type: "info" });
      return;
    }
    setHistory(prev => prev.filter(e => e !== target));
    try {
      await target.undo();
      notify(`Undid ${target.label}`);
    } catch (error) {
      notify(error instanceof ApiError ? `Couldn't undo: ${error.message}` : "Couldn't undo", { type: "error" });
    } finally {
      refresh();
    }
  }

  return { history, record, undo };
}
