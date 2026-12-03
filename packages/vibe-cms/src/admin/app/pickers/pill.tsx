import type { ReactNode } from "react";
import { Badge } from "../../components/ui/badge.tsx";

export function Pill({ children }: { children: ReactNode }) {
  return <Badge variant="outline" className="font-normal">{children}</Badge>;
}
