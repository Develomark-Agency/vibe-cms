import { toast } from "sonner";
import type { ReactNode } from "react";

/** One step the user can take back. Kept in memory for the session, newest last. */
export interface UndoEntry {
  /** "move", "rename", …: shown as "Undo move". */
  label: string,
  undo(): Promise<void>
}

export const TOASTER = "media";

/** Media toasts sit at the bottom centre, apart from the editor's other notices, and can carry an Undo button. */
export function notify(message: string, options: { type?: "success" | "error" | "info", undo?: () => void, description?: ReactNode } = {}) {
  const action = options.undo ? { label: "Undo", onClick: options.undo } : undefined;
  const show = options.type === "error" ? toast.error : options.type === "info" ? toast.info : options.type === "success" ? toast.success : toast;
  show(message, { toasterId: TOASTER, action, description: options.description, duration: options.undo ? 6000 : 4000 });
}

export function quote(name: string): string {
  return `“${name.length > 40 ? `${name.slice(0, 39)}…` : name}”`;
}
