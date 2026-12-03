import type { ReactNode } from "react";

export function Quiet({ children }: { children: ReactNode }) {
  return <span className="text-sm text-muted-foreground">{children}</span>;
}

export function Old({ children }: { children: ReactNode }) {
  return <span className="min-w-0 break-words text-muted-foreground line-through decoration-red-500/50">{children}</span>;
}
