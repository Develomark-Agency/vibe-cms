import type { ReactNode } from "react";

export function Centered({ children }: { children: ReactNode }) {
  return <div className="flex min-h-full items-center justify-center p-8">{children}</div>;
}
